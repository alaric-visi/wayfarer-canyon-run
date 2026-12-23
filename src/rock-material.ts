// The one material for all bare ground and rock: sand on the flats, layered strata on the cliffs.
import * as THREE from "three";
import { FAR_FADE_GLSL, glColor, glf, sunlightTimes } from "./atmosphere";
import { WORLD } from "./config";

/** Per-vertex light and type, packed into the `aBake` attribute (each 0…1). */
export interface Bake {
  /** Sunlight reaching the point, before surface angle is considered. */
  sun: number;
  /** Openness to the sky. */
  sky: number;
  /** 0 for ground that collects sand, 1 for free-standing rock that is stone all over. */
  stone: number;
}

const VERTEX_DECLARE = /* glsl */ `
attribute vec4 aBake;
varying vec4 vBake;
varying vec3 vWPos;
varying vec3 vWNrm;
varying float vLayerY;
#ifdef USE_INSTANCING
attribute vec3 aInst; // sun, tint, layer offset
${FAR_FADE_GLSL}
#endif`;

const VERTEX_BODY = /* glsl */ `
vBake = aBake;
#ifdef USE_INSTANCING
  vec3 rootPos = instanceMatrix[3].xyz;
  transformed *= farFade(rootPos);
  vWPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
  vWNrm = mat3(instanceMatrix) * objectNormal;
  vBake.x *= aInst.x;
  vBake.w = aInst.y;
  vLayerY = vWPos.y + aInst.z;
#else
  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWNrm = mat3(modelMatrix) * objectNormal;
  vLayerY = vWPos.y;
#endif`;

const FRAGMENT_DECLARE = /* glsl */ `
uniform sampler2D uDetail;
varying vec4 vBake;
varying vec3 vWPos;
varying vec3 vWNrm;
varying float vLayerY;
vec2 slopeOf(vec4 t) { return t.ba * 2.0 - 1.0; }`;

const c = {
  sand: "#cda57b", sandDark: "#a57c58", top: "#a87a5c", topDark: "#7b5442",
  rockA: "#dbb592", rockB: "#aa6a49", rockC: "#74453a", rockD: "#bf8b66",
  shore: "#6a4d3d", bed: "#3c4a45",
};

// Colour: works out every surface property once; later chunks read rockAmount, bumpN and grit.
const FRAGMENT_COLOR = /* glsl */ `
vec3 gN = normalize(vWNrm), aN = abs(gN);
float rockAmount = max(smoothstep(0.13, 0.36, 1.0 - gN.y), vBake.z * 0.92);
vec4 macro = texture2D(uDetail, vWPos.xz * 0.0037);
vec4 mid = texture2D(uDetail, vWPos.xz * 0.023);
vec4 near = texture2D(uDetail, vWPos.xz * 0.19);
// Colour patches: turned and scaled differently from \`macro\`, and losing the small ones with distance, so no tiling shows.
float patches = texture2D(uDetail, mat2(0.8, 0.6, -0.6, 0.8) * vWPos.xz * 0.0089).r;
float blotch = macro.r * 0.45 + mix(mix(patches, mid.r, 0.45), patches, smoothstep(60.0, 320.0, distance(vWPos, cameraPosition))) * 0.55;
// Cliff faces: project from the side they face. Gradients are taken first so the lookups can sit inside a branch.
float sideX = smoothstep(0.38, 0.62, aN.x / (aN.x + aN.z + 1e-4));
vec2 planeX = vec2(vWPos.z, vLayerY), planeZ = vec2(vWPos.x, vLayerY);
vec4 faceMid = vec4(0.5, 1.0, 0.5, 0.5), faceNear = faceMid;
vec4 gradX = vec4(dFdx(planeX), dFdy(planeX)), gradZ = vec4(dFdx(planeZ), dFdy(planeZ));
if (rockAmount > 0.01) {
  const vec2 MID = vec2(0.034, 0.021), NEAR = vec2(0.17, 0.13);
  if (sideX > 0.01) {
    faceMid = textureGrad(uDetail, planeX * MID, gradX.xy * MID, gradX.zw * MID);
    faceNear = textureGrad(uDetail, planeX * NEAR, gradX.xy * NEAR, gradX.zw * NEAR);
  }
  if (sideX < 0.99) {
    faceMid = mix(textureGrad(uDetail, planeZ * MID, gradZ.xy * MID, gradZ.zw * MID), faceMid, sideX);
    faceNear = mix(textureGrad(uDetail, planeZ * NEAR, gradZ.xy * NEAR, gradZ.zw * NEAR), faceNear, sideX);
  }
}

// Strata: broad colour bands, with fine uneven layers inside them.
float warp = 1.7 * sin(vWPos.x * 0.011 + vWPos.z * 0.006) + 0.8 * sin(vWPos.z * 0.021 - vWPos.x * 0.015);
float w = vLayerY * 0.21 + warp + 0.5 * (faceMid.r - 0.5) + 0.35 * (macro.r - 0.5);
float b = 0.5 + 0.5 * sin(w), b2 = 0.5 + 0.5 * sin(w * 2.73 + 1.7);
vec4 fine = texture2D(uDetail, vec2(w * 0.083, 0.31 + 0.0011 * (vWPos.x + vWPos.z)));
vec3 rock = mix(${glColor(c.rockB)}, ${glColor(c.rockA)}, 0.7 * smoothstep(0.45, 1.0, b));
rock = mix(rock, ${glColor(c.rockC)}, 0.6 * smoothstep(0.72, 1.0, b2));
rock = mix(rock, ${glColor(c.rockD)}, 0.4 * smoothstep(0.2, 0.8, b2 * (1.0 - b)));
rock *= 0.55 + 0.9 * fine.r;
// Vertical staining: noise that ignores height runs down the wall like desert varnish.
float stain = smoothstep(0.5, 0.78, mid.r * 0.6 + near.r * 0.4);
rock = mix(rock, rock * vec3(0.48, 0.42, 0.42), 0.6 * stain * (1.0 - vBake.z));
rock *= (0.6 + 0.4 * faceMid.g) * (0.7 + 0.3 * faceNear.g) * (0.68 + 0.36 * faceNear.r + 0.28 * faceMid.r);

// Sand and gravel on the flats.
float high = smoothstep(95.0, 140.0, vWPos.y);
vec3 sand = mix(${glColor(c.sand)}, ${glColor(c.sandDark)}, smoothstep(0.3, 0.72, blotch));
sand = mix(sand, mix(${glColor(c.top)}, ${glColor(c.topDark)}, smoothstep(0.3, 0.72, blotch)), high);
float grit = smoothstep(0.54, 0.7, near.r) * smoothstep(0.42, 0.62, mid.r);
sand = mix(sand, rock * 0.9, 0.55 * grit);
sand *= 0.8 + 0.4 * near.r;
// Dried, cracked mud around the lake, wet and dark at the waterline.
float shore = 1.0 - smoothstep(${glf(WORLD.water + 0.4)}, ${glf(WORLD.water + 4.5)}, vWPos.y + 3.0 * (mid.r - 0.5));
sand = mix(sand, ${glColor(c.shore)} * (0.5 + 0.5 * near.g) * (0.7 + 0.6 * near.r), shore);
sand = mix(sand, ${glColor(c.bed)}, 1.0 - smoothstep(${glf(WORLD.water - 6)}, ${glf(WORLD.water - 1)}, vWPos.y));
diffuseColor.rgb = mix(sand, rock, rockAmount);
#ifdef USE_INSTANCING
diffuseColor.rgb *= 0.7 + 0.6 * vBake.w;
#endif

vec2 g1 = slopeOf(mid), g2 = slopeOf(near), f1 = slopeOf(faceMid), f2 = slopeOf(faceNear);
vec2 flatBump = g1 * 0.45 + g2 * 0.5, faceBump = f1 * 0.95 + f2 * 0.6;
vec3 bumpN = mix(vec3(flatBump.x, 0.0, flatBump.y),
  mix(vec3(faceBump.x, faceBump.y, 0.0), vec3(0.0, faceBump.y, faceBump.x), sideX) + vec3(0.0, 0.7 * slopeOf(fine).x, 0.0), rockAmount);`;

/** `instanceFar` is the distance at which instanced rocks have shrunk to nothing. */
export function createRockMaterial(detail: THREE.Texture, instanceFar: { value: number } = { value: 1 }): THREE.MeshLambertMaterial {
  // Matte rock never shows a reflection, so it skips the physically based model and its environment lookups.
  const mat = new THREE.MeshLambertMaterial();
  mat.onBeforeCompile = sh => {
    sh.uniforms.uDetail = { value: detail };
    sh.uniforms.uFar = instanceFar;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>${VERTEX_DECLARE}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>${VERTEX_BODY}`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>${FRAGMENT_DECLARE}`)
      .replace("#include <color_fragment>", FRAGMENT_COLOR)
      .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(normalize(gN + bumpN), 0.0)).xyz);")
      .replace("#include <lights_fragment_begin>", sunlightTimes("vBake.x"))
      .replace("#include <aomap_fragment>", /* glsl */ `
        vec3 worldN = normalize(gN + bumpN);
        float openSky = vBake.y * mix(1.0, 0.6 + 0.4 * faceMid.g, rockAmount), up = 0.5 + 0.5 * worldN.y;
        // Fill light: blue from the sky above, warm from the ground and the sunlit walls around.
        vec3 fill = mix(vec3(0.34, 0.215, 0.135), vec3(0.36, 0.43, 0.52), up * openSky) * (0.3 + 0.7 * openSky);
        fill += vec3(0.2, 0.13, 0.075) * max(dot(worldN, normalize(vec3(-0.68, 0.1, -0.57))), 0.0) * openSky;
        reflectedLight.indirectDiffuse = diffuseColor.rgb * fill;`);
  };
  mat.customProgramCacheKey = () => "rock";
  return mat;
}

/** Builds an `aBake` attribute by evaluating `f` for each vertex. */
export function bakeAttribute(count: number, f: (i: number) => Bake): THREE.BufferAttribute {
  const a = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const { sun, sky, stone } = f(i);
    a[i * 4] = sun * 255;
    a[i * 4 + 1] = sky * 255;
    a[i * 4 + 2] = stone * 255;
  }
  return new THREE.BufferAttribute(a, 4, true);
}
