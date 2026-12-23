// The lake: mirrored scenery, depth colour, shoreline foam, sun glitter and the ship's wake.
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";
import { ATMOSPHERE_GLSL, glColor, glf } from "./atmosphere";
import { LAKE, WORLD } from "./config";
import type { FlightState } from "./flight";
import { clamp01, sstep } from "./math";
import type { WorldData } from "./world";

const SPAN = 1500, DEPTH_TEXELS = 256, MAX_DEPTH = 16;

export interface Lake {
  mesh: THREE.Mesh;
  /** Renders the mirror image if the lake is in view. Call before the main render. */
  reflect(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  update(clock: number, st: FlightState): void;
  setMirror(on: boolean): void;
}

/** Water depth over the lake, for shoreline and depth colour. */
function depthTexture(world: WorldData): THREE.DataTexture {
  const px = new Uint8Array(DEPTH_TEXELS * DEPTH_TEXELS);
  for (let j = 0, k = 0; j < DEPTH_TEXELS; j++) for (let i = 0; i < DEPTH_TEXELS; i++, k++) {
    const x = LAKE.x + ((i + 0.5) / DEPTH_TEXELS - 0.5) * SPAN, z = LAKE.z + ((j + 0.5) / DEPTH_TEXELS - 0.5) * SPAN;
    px[k] = 255 * Math.sqrt(clamp01((WORLD.water - world.heightAt(x, z)) / MAX_DEPTH));
  }
  const t = new THREE.DataTexture(px, DEPTH_TEXELS, DEPTH_TEXELS, THREE.RedFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const SHADER = {
  name: "LakeShader",
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    uDetail: { value: null }, uDepth: { value: null }, uTime: { value: 0 }, uMirror: { value: 1 },
    uShip: { value: new THREE.Vector4() }, uWake: { value: 0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix;
    varying vec4 vMirror;
    varying vec3 vW;
    void main() {
      vMirror = textureMatrix * vec4(position, 1.0);
      vW = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse, uDetail, uDepth;
    uniform float uTime, uMirror, uWake;
    uniform vec4 uShip; // position xz, heading xz
    varying vec4 vMirror;
    varying vec3 vW;
    ${ATMOSPHERE_GLSL}
    vec2 ripple(vec2 uv) { return texture2D(uDetail, uv).ba * 2.0 - 1.0; }
    void main() {
      vec3 toS = vW - cameraPosition;
      float dist = length(toS);
      vec3 V = -toS / dist;
      vec2 p = vW.xz;
      float d = texture2D(uDepth, (p - vec2(${glf(LAKE.x)}, ${glf(LAKE.z)})) / ${glf(SPAN)} + 0.5).r;
      float depth = d * d * ${glf(MAX_DEPTH)};

      // Spray and rings spreading behind the ship.
      vec2 rel = p - uShip.xy;
      float back = -dot(rel, uShip.zw), off = abs(dot(rel, vec2(-uShip.w, uShip.z)));
      float wide = 3.0 + max(back, 0.0) * 0.16;
      float trail = uWake * smoothstep(-6.0, 6.0, back) * exp(-max(back, 0.0) / 85.0);
      float inWake = trail * (1.0 - smoothstep(wide * 0.5, wide, off));
      float edge = trail * smoothstep(wide * 0.55, wide * 0.9, off) * (1.0 - smoothstep(wide * 0.9, wide * 1.4, off));

      vec2 n = ripple(p * 0.047 + uTime * vec2(0.011, 0.007)) * 0.5
        + ripple(p.yx * 0.13 - uTime * vec2(0.017, 0.021)) * 0.6
        + ripple(p * 0.011 + uTime * 0.0021) * 0.45;
      n += inWake * 2.4 * ripple(p * 0.21 + uTime * 0.13);
      float calm = smoothstep(0.0, 1.5, depth);
      vec3 N = normalize(vec3(n.x * 0.11 * calm, 1.0, n.y * 0.11 * calm));
      float facing = max(dot(N, V), 0.0), f = 1.0 - facing, fresnel = 0.02 + 0.98 * f * f * f * f * f;

      vec3 R = reflect(-V, N);
      R.y = abs(R.y);
      vec3 mirror = skyGradient(R);
      if (uMirror > 0.5) {
        // Ripples smear a real reflection up and down much more than sideways.
        vec2 uv = vMirror.xy / vMirror.w + N.xz * vec2(0.12, 0.3) * min(1.0, 26.0 / dist + 0.25);
        mirror = texture2D(tDiffuse, clamp(uv, 0.002, 0.998)).rgb;
      }
      float murk = exp(-depth * 0.42);
      vec3 body = mix(${glColor("#0d3a44")}, ${glColor("#5d8a7c")}, murk);
      body = mix(body, ${glColor("#6a4d3d")}, exp(-depth * 2.6) * 0.75);
      vec3 col = mix(body, mirror, clamp(fresnel * 1.15 + 0.05, 0.0, 1.0));

      // Glitter: tiny facets that catch the sun.
      vec2 g = ripple(p * 0.61 + uTime * vec2(0.05, -0.04)) + ripple(p.yx * 0.83 - uTime * vec2(0.03, 0.06));
      vec3 H = normalize(SUN_DIR + V), F = normalize(vec3(N.x + g.x * 0.16, 1.0, N.z + g.y * 0.16));
      col += vec3(1.0, 0.8, 0.55) * 7.0 * pow(max(dot(F, H), 0.0), 420.0);

      float lace = texture2D(uDetail, p * 0.19 + 0.02 * sin(uTime * 0.5 + p.yx * 0.3)).g;
      float lap = 0.35 + 0.22 * sin(uTime * 0.8 + texture2D(uDetail, p * 0.02).r * 14.0);
      float foam = (1.0 - smoothstep(lap * 0.4, lap, depth)) * step(0.0004, depth) * (1.0 - 0.8 * lace);
      // Streaked along the direction of travel, thickest on the edges of the wake.
      vec2 run = vec2(back * 0.02 + uTime * 0.9, off * 0.11);
      float froth = texture2D(uDetail, run).r * 0.6 + texture2D(uDetail, run * vec2(3.1, 2.3) + 0.4).r * 0.4;
      float spray = 0.75 * smoothstep(0.42, 0.72, froth + 0.16 * trail) * clamp(inWake * 0.35 + edge, 0.0, 1.0);
      col = mix(col, vec3(0.86, 0.80, 0.72), clamp(0.55 * foam + spray, 0.0, 0.9));

      gl_FragColor = vec4(applyHaze(col, toS, cameraPosition), 1.0);
      #include <colorspace_fragment>
    }`,
};

export function buildLake(world: WorldData, detail: THREE.Texture): Lake {
  const mesh = new Reflector(new THREE.PlaneGeometry(SPAN, SPAN), { shader: SHADER, textureWidth: 960, textureHeight: 540, multisample: 2, clipBias: 0.002 });
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(LAKE.x, WORLD.water, LAKE.z);
  mesh.updateMatrixWorld();
  const u = (mesh.material as THREE.ShaderMaterial).uniforms;
  u.uDetail.value = detail;
  u.uDepth.value = depthTexture(world);

  // Reflector renders its mirror from inside the main pass, which makes tile-based GPUs store and reload the
  // whole multisampled frame. Take that step out so it can run before the main pass starts.
  const renderMirror = mesh.onBeforeRender;
  mesh.onBeforeRender = () => {};
  const reach = new THREE.Sphere(new THREE.Vector3(LAKE.x, WORLD.water, LAKE.z), 540), frustum = new THREE.Frustum(), m = new THREE.Matrix4();

  return {
    mesh,
    reflect(renderer, scene, camera) {
      if (u.uMirror.value < 0.5 || camera.position.distanceTo(reach.center) > 900) return;
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      if (frustum.intersectsSphere(reach)) renderMirror.call(mesh, renderer, scene, camera, mesh.geometry, mesh.material as THREE.Material, new THREE.Group());
    },
    update(clock, st) {
      u.uTime.value = clock;
      u.uShip.value.set(st.pos.x, st.pos.z, st.fh.x, st.fh.z);
      u.uWake.value = 1 - sstep(10, 26, st.pos.y - WORLD.water);
    },
    setMirror(on) { u.uMirror.value = on ? 1 : 0; },
  };
}
