// Wear and tear for built things: adds grime, panel lines and roughness variation to standard materials.
import * as THREE from "three";

export interface SurfaceOptions {
  /** Detail-texture repeats per metre. */
  scale: number;
  /** How strongly dirt darkens the surface, 0…1. */
  grime: number;
  /** Panel size [length, height] in metres, or none for a plain surface. */
  panels?: readonly [number, number];
}

/** Patches `mat` in place and returns it. Works in the mesh's own space, so markings travel with moving parts. */
export function weathered<M extends THREE.MeshStandardMaterial>(mat: M, detail: THREE.Texture, { scale, grime, panels }: SurfaceOptions): M {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, {
      uDetail: { value: detail },
      uWear: { value: new THREE.Vector4(scale, grime, panels?.[0] ?? 1, panels?.[1] ?? 1) },
    });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vL;\nvarying vec3 vLN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvL = position;\nvLN = normal;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D uDetail;\nuniform vec4 uWear;\nvarying vec3 vL;\nvarying vec3 vLN;")
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
        vec3 lN = abs(vLN);
        vec2 face = lN.y > max(lN.x, lN.z) ? vL.xz : (lN.x > lN.z ? vL.zy : vL.xy);
        vec4 wear = texture2D(uDetail, face * uWear.x), streak = texture2D(uDetail, face * uWear.x * vec2(0.35, 2.6) + 0.37);
        float dirt = smoothstep(0.42, 0.8, wear.r * 0.5 + streak.r * 0.5);
        #ifdef PANELS
          float row = floor(face.y / uWear.w + 64.0), along = face.x / uWear.z + 0.43 * mod(row, 2.0) + 64.0;
          vec2 cell = vec2(floor(along), row), inCell = vec2(fract(along), fract(face.y / uWear.w + 64.0));
          vec2 gap = min(inCell, 1.0 - inCell) * uWear.zw;
          float e = min(gap.x, gap.y), px = max(fwidth(face.x), fwidth(face.y));
          float seam = (1.0 - smoothstep(0.006, 0.012 + px, e)) * clamp(0.02 / (px + 0.004), 0.0, 1.0);
          float tone = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
          diffuseColor.rgb *= (0.9 + 0.13 * tone) * (1.0 - 0.6 * seam);
          dirt = clamp(dirt + 0.35 * (1.0 - smoothstep(0.0, 0.09, e)) * wear.r, 0.0, 1.0);
        #endif
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.52, 0.44, 0.37), dirt * uWear.y);`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(roughness * (0.72 + 0.5 * wear.r) + 0.3 * dirt * uWear.y, 0.04, 1.0);");
  };
  if (panels) mat.defines = { ...mat.defines, PANELS: "" };
  mat.customProgramCacheKey = () => (panels ? "weathered-panels" : "weathered");
  return mat;
}

/** Text or graphics painted on a transparent canvas, for signs and hull markings. */
export function paintedTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) throw new Error("2D canvas is unavailable");
  paint(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
