// Shared sky colour and haze. Every shader that draws the sky, or fades into it, uses this one definition.
import * as THREE from "three";
import { HAZE, SKY, SUN_DIR } from "./config";

/** Formats a number as a GLSL float literal. */
export const glf = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
export const glv3 = (v: readonly [number, number, number]): string => `vec3(${v.map(n => n.toFixed(5)).join(", ")})`;
/** A CSS colour as a linear-light GLSL vec3 literal. */
export const glColor = (hex: string): string => {
  const c = new THREE.Color(hex);
  return glv3([c.r, c.g, c.b]);
};

const sun = new THREE.Vector3(...SUN_DIR).normalize();

export const ATMOSPHERE_GLSL = /* glsl */ `
const vec3 SUN_DIR = ${glv3([sun.x, sun.y, sun.z])};
const vec3 SUN_GLOW = vec3(1.0, 0.62, 0.32);
vec3 skyGradient(vec3 d) {
  float h = max(d.y, 0.0), sd = max(dot(d, SUN_DIR), 0.0);
  vec3 c = mix(${glColor(SKY.hor)}, ${glColor(SKY.mid)}, smoothstep(0.0, 0.3, h));
  c = mix(c, ${glColor(SKY.zen)}, smoothstep(0.08, 0.75, h));
  float s4 = sd * sd; s4 *= s4;
  float s32 = s4 * s4; s32 *= s32 * s32; s32 = min(s32, 1.0);
  return c + SUN_GLOW * (0.22 * s4 + 0.4 * s32);
}
/** Fades a surface at world position wp into the sky behind it; the haze is thickest in the valleys. */
vec3 applyHaze(vec3 col, vec3 toSurface, vec3 cam) {
  float dist = length(toSurface);
  vec3 d = toSurface / max(dist, 1e-3);
  float k = ${glf(HAZE.falloff)} * toSurface.y;
  float column = abs(k) < 1e-3 ? 1.0 : (1.0 - exp(-k)) / k;
  float depth = ${glf(HAZE.density)} * exp(-${glf(HAZE.falloff)} * max(cam.y - ${glf(HAZE.base)}, 0.0)) * column * dist;
  vec3 air = skyGradient(normalize(vec3(d.x, max(d.y, 0.0) * 0.6 + 0.015, d.z)));
  return mix(col, air, 1.0 - exp(-depth));
}`;

/** Makes every built-in material that has fog enabled use `applyHaze`. Call once, before any material compiles. */
export function installHaze(scene: THREE.Scene): void {
  const chunk = THREE.ShaderChunk;
  chunk.fog_pars_vertex = "#ifdef USE_FOG\nvarying vec3 vToSurface;\n#endif";
  // Rotate the view-space offset back to world axes; this works for instanced and plain meshes alike.
  chunk.fog_vertex = "#ifdef USE_FOG\nvToSurface = mvPosition.xyz * mat3(viewMatrix);\n#endif";
  chunk.fog_pars_fragment = `#ifdef USE_FOG\nvarying vec3 vToSurface;\n${ATMOSPHERE_GLSL}\n#endif`;
  chunk.fog_fragment = "#ifdef USE_FOG\ngl_FragColor.rgb = applyHaze(gl_FragColor.rgb, vToSurface, cameraPosition);\n#endif";
  // Only switches USE_FOG on; the colour and density come from the shared haze above.
  scene.fog = new THREE.FogExp2(SKY.hor, HAZE.density);
}

/** The standard lighting step with direct sunlight multiplied by a GLSL factor, for surfaces with baked shadows. */
export const sunlightTimes = (factor: string): string => {
  const line = "getDirectionalLightInfo( directionalLight, directLight );";
  return THREE.ShaderChunk.lights_fragment_begin.replace(line, `${line}\ndirectLight.color *= ${factor};`);
};

/** GLSL for instanced objects that shrink away as they near their draw distance `uFar`, instead of popping. */
export const FAR_FADE_GLSL = /* glsl */ `
uniform float uFar;
float farFade(vec3 root) { return 1.0 - smoothstep(0.72, 1.0, distance(root, cameraPosition) / uFar); }`;
