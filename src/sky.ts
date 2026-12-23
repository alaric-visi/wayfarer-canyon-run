// Sky dome with clouds and a ringed gas giant, plus image-based lighting from the same sky.
import * as THREE from "three";
import { ATMOSPHERE_GLSL, glColor, glv3 } from "./atmosphere";
import { MOON_DIR, SKY } from "./config";

export interface Sky {
  dome: THREE.Mesh;
  update(clock: number, camera: THREE.Vector3): void;
}

const moon = new THREE.Vector3(...MOON_DIR).normalize();

const SKY_VS = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FS = /* glsl */ `
uniform sampler2D uDetail;
uniform float uTime;
varying vec3 vDir;
${ATMOSPHERE_GLSL}
const vec3 MOON = ${glv3([moon.x, moon.y, moon.z])};
const float MOON_SIZE = 0.085;

/** The planet's disc and rings. Alpha is coverage. */
vec4 planet(vec3 d, vec3 sky) {
  vec3 rx = normalize(cross(MOON, vec3(0.0, 1.0, 0.0))), ry = cross(rx, MOON);
  vec2 q = vec2(dot(d, rx), dot(d, ry)) / MOON_SIZE;
  if (dot(d, MOON) < 0.0 || dot(q, q) > 7.0) return vec4(0.0);
  // Tilt everything so the bands and rings run at an angle.
  q = mat2(0.92, -0.39, 0.39, 0.92) * q;
  vec3 sunL = vec3(dot(SUN_DIR, rx), dot(SUN_DIR, ry), -dot(SUN_DIR, MOON));
  sunL.xy = mat2(0.92, -0.39, 0.39, 0.92) * sunL.xy;
  float r2 = dot(q, q), aa = fwidth(r2) + 1e-4;
  vec4 col = vec4(0.0);
  float disc = 1.0 - smoothstep(1.0 - aa * 1.5, 1.0, r2);
  if (disc > 0.0) {
    vec3 n = vec3(q, sqrt(max(0.0, 1.0 - r2)));
    float lat = n.y + 0.16 * n.z, lon = atan(n.x, n.z);
    float swirl = texture2D(uDetail, vec2(lon * 0.32 + uTime * 0.0004, lat * 0.9)).r - 0.5;
    float band = texture2D(uDetail, vec2(0.13, lat * 0.62 + swirl * 0.045)).r;
    vec3 c = mix(${glColor("#8fa9b8")}, ${glColor("#eadfcf")}, smoothstep(0.3, 0.7, band));
    c = mix(c, ${glColor("#c08a68")}, 0.55 * smoothstep(0.55, 0.8, texture2D(uDetail, vec2(0.71, lat * 1.3 + swirl * 0.08)).r));
    float light = smoothstep(-0.12, 0.55, dot(n, normalize(sunL)));
    float ringShade = 1.0 - 0.45 * smoothstep(0.03, 0.0, abs(n.y + 0.28 * n.z - 0.05) - 0.05);
    col = vec4(c * (0.03 + 1.25 * light * ringShade) + ${glColor("#a9c6d6")} * 0.35 * pow(1.0 - n.z, 3.0) * light, disc);
  }
  // Rings, seen at a shallow angle; the near half passes in front of the disc.
  vec2 e = vec2(q.x, q.y / 0.2);
  float rr = length(e), grooves = texture2D(uDetail, vec2(rr * 0.21, 0.4)).r;
  float ring = smoothstep(1.32, 1.4, rr) * (1.0 - smoothstep(2.25, 2.4, rr)) * (0.3 + 0.7 * smoothstep(0.35, 0.6, grooves));
  ring *= 1.0 - 0.9 * smoothstep(0.03, 0.0, abs(rr - 1.86) - 0.03);
  ring *= q.y < 0.0 ? 1.0 : 1.0 - disc;
  col = mix(col, vec4(${glColor("#dccdb4")}, 1.0), ring * 0.62);
  // Daylight haze in front of the planet.
  col.rgb += sky * 0.3;
  col.a *= 0.35 + 0.65 * smoothstep(0.0, 0.3, d.y);
  return col;
}

/** Two drifting layers: high streaked ice cloud and lower broken puffs. */
vec3 clouds(vec3 col, vec3 d) {
  if (d.y < 0.015) return col;
  float sd = max(dot(d, SUN_DIR), 0.0), fade = smoothstep(0.015, 0.2, d.y);
  vec2 hi = d.xz / (d.y + 0.18);
  float streak = texture2D(uDetail, hi * vec2(0.05, 0.17) + uTime * vec2(0.0006, 0.0003)).r * 0.6
    + texture2D(uDetail, hi * vec2(0.16, 0.4) + 0.3).r * 0.4;
  float ice = smoothstep(0.5, 0.82, streak) * 0.5;
  vec3 lit = vec3(1.0, 0.93, 0.85) + SUN_GLOW * 1.4 * sd * sd * sd * sd;
  col = mix(col, lit, ice * fade);
  vec2 lo = d.xz / (d.y + 0.1) + uTime * vec2(0.0022, 0.0011);
  float base = texture2D(uDetail, lo * 0.043).r, puff = base * 0.62 + texture2D(uDetail, lo * 0.13).r * 0.26 + texture2D(uDetail, lo * 0.41).r * 0.12;
  float mass = smoothstep(0.545, 0.68, puff);
  // Sampling a little toward the sun tells which side of the puff is lit.
  float toward = texture2D(uDetail, (lo + SUN_DIR.xz * 0.9) * 0.043).r;
  float shade = clamp(0.62 + (base - toward) * 3.2, 0.0, 1.0);
  vec3 body = mix(${glColor("#8d8792")}, vec3(1.08, 0.97, 0.86), shade) + SUN_GLOW * 1.1 * pow(sd, 10.0) * (1.0 - mass * 0.6);
  return mix(col, body, mass * 0.85 * fade);
}

void main() {
  vec3 d = normalize(vDir), col = skyGradient(d);
  vec4 p = planet(d, col);
  col = mix(col, p.rgb, p.a);
  float sd = max(dot(d, SUN_DIR), 0.0);
  col += vec3(1.0, 0.8, 0.55) * pow(sd, 420.0) * 2.0;
  col = mix(col, vec3(14.0, 11.5, 8.0), smoothstep(0.99962, 0.9998, sd));
  col = clouds(col, d);
  col = mix(col, ${glColor(SKY.gnd)}, smoothstep(0.0, -0.14, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/** Lights the scene from the sky, with a warm rock floor for bounce. */
function lightFromSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial): void {
  const env = new THREE.Scene(), pmrem = new THREE.PMREMGenerator(renderer);
  env.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), material));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(48, 32), new THREE.MeshBasicMaterial({ color: "#8a5f45", side: THREE.DoubleSide }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -8;
  env.add(floor);
  scene.environment = pmrem.fromScene(env, 0.03).texture;
  scene.environmentIntensity = 0.85;
  pmrem.dispose();
}

/** Adds the sky to `scene` and sets `scene.environment` from it. */
export function buildSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer, detail: THREE.Texture): Sky {
  const time = { value: 0 };
  const material = new THREE.ShaderMaterial({
    vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false,
    uniforms: { uDetail: { value: detail }, uTime: time },
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(7000, 48, 24), material);
  dome.frustumCulled = false;
  // Drawn after the opaque scenery, so only sky that is actually visible gets shaded.
  dome.renderOrder = 1;
  scene.add(dome);
  lightFromSky(scene, renderer, material);
  return {
    dome,
    update(clock, camera) {
      time.value = clock;
      dome.position.copy(camera);
    },
  };
}
