// The HDR frame and what happens to it on the way to the screen: bloom, sun shafts and the film grade.
import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { SUN_DIR } from "./config";
import { clamp01 } from "./math";

export interface PostOptions { width: number; height: number; samples: number; bloom: boolean }

export interface Post {
  configure(o: PostOptions): void;
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, time: number): void;
  /** Compiles the scene's shaders for the HDR target. */
  warm(scene: THREE.Scene, camera: THREE.Camera): Promise<unknown>;
  /** The main pass's draw statistics from the last frame. */
  readonly stats: { calls: number; triangles: number };
}

const FULLSCREEN_VS = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, o: THREE.ShaderMaterialParameters = {}): FullScreenQuad =>
  new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: FULLSCREEN_VS, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...o }));

const BLOOM_LEVELS = 5;

/** Four bilinear taps cover a 4×4 block. `uKnee` > 0 keeps only what is brighter than white. */
const DOWN_FS = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKnee; varying vec2 vUv;
vec3 tap(vec2 o) {
  vec3 c = min(texture2D(tSrc, vUv + o * uTexel).rgb, vec3(24.0));
  if (uKnee <= 0.0) return c;
  float l = max(c.r, max(c.g, c.b)), over = max(l - uKnee, 0.0);
  // Weighting by brightness stops single hot pixels from flickering.
  return c * (over / max(l, 1e-4)) / (1.0 + 0.12 * over);
}
void main() { gl_FragColor = vec4(0.25 * (tap(vec2(-1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0))), 1.0); }`;

const UP_FS = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 4.0;
  for (int i = 0; i < 4; i++) {
    vec2 d = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(-1.0, 0.0) : i == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    c += texture2D(tSrc, vUv + d * uTexel).rgb * 2.0 + texture2D(tSrc, vUv + (d + d.yx * vec2(1.0, -1.0)) * uTexel).rgb;
  }
  gl_FragColor = vec4(c / 16.0, 1.0);
}`;

/** Smears bright sky away from the sun; whatever stands in front of it leaves dark gaps between the shafts. */
const SHAFTS_FS = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uSun; varying vec2 vUv;
void main() {
  vec2 step = (uSun - vUv) * (0.85 / 22.0), p = vUv + step * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584))));
  vec3 c = vec3(0.0); float w = 1.0;
  for (int i = 0; i < 22; i++) { c += min(texture2D(tSrc, p).rgb, vec3(3.0)) * w; w *= 0.93; p += step; }
  gl_FragColor = vec4(c / 11.0, 1.0);
}`;

const GRADE_FS = /* glsl */ `
uniform sampler2D tScene, tBloom, tShafts; uniform float uBloom, uShafts, uTime; varying vec2 vUv;
// Khronos PBR Neutral: leaves midtones alone and rolls highlights off without shifting their hue much.
vec3 neutral(vec3 c) {
  float x = min(c.r, min(c.g, c.b)), off = x < 0.08 ? x - 6.25 * x * x : 0.04;
  c -= off;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < 0.76) return c;
  float np = 1.0 - 0.0576 / (peak - 0.52);
  return mix(c * np / peak, vec3(np), 1.0 - 1.0 / (0.15 * (peak - np) + 1.0));
}
void main() {
  vec2 q = vUv - 0.5;
  vec3 c = texture2D(tScene, vUv).rgb;
  c += texture2D(tBloom, vUv).rgb * uBloom + texture2D(tShafts, vUv).rgb * uShafts * vec3(1.0, 0.84, 0.64);
  c = neutral(max(c, 0.0) * (1.06 - 0.62 * dot(q, q)));
  // Grade: a little contrast, cooler shadows, warmer highlights.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.02);
  c *= mix(vec3(0.93, 0.98, 1.09), vec3(1.03, 1.0, 0.96), smoothstep(0.02, 0.42, l));
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.16);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  #include <colorspace_fragment>
  // Fine grain, which also hides banding in the sky.
  float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor.rgb += (n - 0.5) * 0.014;
}`;

export function createPost(renderer: THREE.WebGLRenderer): Post {
  // Packed 11-11-10 float holds HDR in 32 bits a pixel, half the size of the usual 64-bit format.
  const packed = renderer.getContext().getExtension("EXT_color_buffer_float") !== null;
  const target = (depthBuffer: boolean): THREE.WebGLRenderTarget => {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: packed ? THREE.RGBFormat : THREE.RGBAFormat, depthBuffer });
    if (packed) rt.texture.internalFormat = "R11F_G11F_B10F";
    return rt;
  };
  const frame = target(true), levels = Array.from({ length: BLOOM_LEVELS }, () => target(false)), shafts = target(false);
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;

  const uniform = <T>(value: T): THREE.IUniform<T> => ({ value });
  const src = uniform<THREE.Texture | null>(null), texel = uniform(new THREE.Vector2()), knee = uniform(0), sunAt = uniform(new THREE.Vector2());
  const grade = {
    tScene: uniform<THREE.Texture>(frame.texture), tBloom: uniform<THREE.Texture>(black), tShafts: uniform<THREE.Texture>(black),
    uBloom: uniform(0), uShafts: uniform(0), uTime: uniform(0),
  };
  const down = pass(DOWN_FS, { tSrc: src, uTexel: texel, uKnee: knee });
  const up = pass(UP_FS, { tSrc: src, uTexel: texel }, { blending: THREE.AdditiveBlending, transparent: true });
  const smear = pass(SHAFTS_FS, { tSrc: src, uSun: sunAt }), final = pass(GRADE_FS, grade);
  let bloomOn = true;
  const stats = { calls: 0, triangles: 0 };

  const draw = (quad: FullScreenQuad, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget): void => {
    src.value = from.texture;
    texel.value.set(1 / from.width, 1 / from.height);
    renderer.setRenderTarget(to);
    quad.render(renderer);
  };

  /** How visible the sun shafts are: only when looking roughly toward the sun. */
  const sunPoint = new THREE.Vector3(), ahead = new THREE.Vector3(), sun = new THREE.Vector3(...SUN_DIR).normalize();
  const aimShafts = (camera: THREE.PerspectiveCamera): number => {
    if (camera.getWorldDirection(ahead).dot(sun) < 0.15) return 0;
    sunPoint.copy(camera.position).addScaledVector(sun, 1000).project(camera);
    sunAt.value.set(sunPoint.x * 0.5 + 0.5, sunPoint.y * 0.5 + 0.5);
    return clamp01(1.75 - Math.max(Math.abs(sunPoint.x), Math.abs(sunPoint.y)));
  };

  const bloom = (camera: THREE.PerspectiveCamera): void => {
    renderer.autoClear = false;
    knee.value = 0.95;
    draw(down, frame, levels[0]);
    knee.value = 0;
    grade.uShafts.value = 0.34 * aimShafts(camera);
    grade.tShafts.value = grade.uShafts.value > 0 ? shafts.texture : black;
    if (grade.uShafts.value > 0) draw(smear, levels[0], shafts);
    for (let i = 1; i < BLOOM_LEVELS; i++) draw(down, levels[i - 1], levels[i]);
    for (let i = BLOOM_LEVELS - 1; i > 0; i--) draw(up, levels[i], levels[i - 1]);
    renderer.autoClear = true;
  };

  return {
    stats,
    configure({ width, height, samples, bloom: on }) {
      bloomOn = on;
      if (frame.samples !== samples) {
        frame.dispose();
        frame.samples = samples;
      }
      frame.setSize(width, height);
      levels.forEach((l, i) => l.setSize(Math.max(1, width >> (i + 2)), Math.max(1, height >> (i + 2))));
      shafts.setSize(Math.max(1, width >> 3), Math.max(1, height >> 3));
      grade.tBloom.value = on ? levels[0].texture : black;
      grade.tShafts.value = black;
      grade.uBloom.value = on ? 0.3 : 0;
      grade.uShafts.value = 0;
    },
    render(scene, camera, time) {
      renderer.setRenderTarget(frame);
      renderer.render(scene, camera);
      stats.calls = renderer.info.render.calls;
      stats.triangles = renderer.info.render.triangles;
      if (bloomOn) bloom(camera);
      grade.uTime.value = time;
      renderer.setRenderTarget(null);
      final.render(renderer);
    },
    warm(scene, camera) {
      renderer.setRenderTarget(frame);
      const ready = renderer.compileAsync(scene, camera);
      renderer.setRenderTarget(null);
      return ready;
    },
  };
}
