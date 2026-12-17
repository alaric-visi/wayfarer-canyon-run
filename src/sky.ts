// Sky dome with sun glow and a banded gas-giant moon, plus image-based lighting from the same sky.
import * as THREE from "three";
import { MOON_DIR, SKY, SUN_DIR } from "./config";

const SKY_VS = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FS = /* glsl */ `
uniform vec3 uZen; uniform vec3 uHor; uniform vec3 uGnd; uniform vec3 uSun; uniform vec3 uMoon; varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHor, uZen, pow(clamp(h, 0.0, 1.0), 0.55));
  col = mix(col, uGnd, smoothstep(0.0, -0.12, h));
  float sd = max(dot(d, uSun), 0.0);
  col += vec3(1.0, 0.72, 0.45) * (pow(sd, 6.0) * 0.22 + pow(sd, 90.0) * 0.55);
  col = mix(col, vec3(1.6, 1.45, 1.2), smoothstep(0.99955, 0.99975, sd));
  vec3 m = normalize(uMoon);
  vec3 rx = normalize(cross(m, vec3(0.0, 1.0, 0.0))), ry = cross(rx, m);
  vec2 q = vec2(dot(d, rx), dot(d, ry)) / 0.085;
  float r2 = dot(q, q);
  if (dot(d, m) > 0.0 && r2 < 1.1) {
    vec3 nrm = normalize(rx * q.x + ry * q.y - m * sqrt(max(0.0, 1.0 - r2)));
    float lit = smoothstep(-0.05, 0.25, dot(nrm, uSun));
    float band = 0.5 + 0.5 * sin(q.y * 9.0 + sin(q.x * 3.0) * 1.2);
    vec3 moon = mix(vec3(0.80, 0.86, 0.88), vec3(0.60, 0.69, 0.75), band) * (0.07 + 0.95 * lit);
    float edge = 1.0 - smoothstep(0.96, 1.0, r2);
    col = mix(col, mix(col, moon + col * 0.25, 0.35 + 0.65 * smoothstep(0.0, 0.35, h)), edge);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/** Adds the sky dome to `scene` and sets `scene.environment` from it. Returns the dome to keep centred on the camera. */
export function buildSky(scene: THREE.Scene, renderer: THREE.WebGLRenderer): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VS,
    fragmentShader: SKY_FS,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uZen: { value: new THREE.Color(SKY.zen) },
      uHor: { value: new THREE.Color(SKY.hor) },
      uGnd: { value: new THREE.Color(SKY.gnd) },
      uSun: { value: new THREE.Vector3(...SUN_DIR).normalize() },
      uMoon: { value: new THREE.Vector3(...MOON_DIR).normalize() },
    },
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(7000, 48, 24), mat);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);

  // Image-based light from the same sky, with a warm rock floor for bounce.
  const env = new THREE.Scene();
  env.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), mat.clone()));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(48, 32), new THREE.MeshBasicMaterial({ color: "#8a5f45", side: THREE.DoubleSide }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -8;
  env.add(floor);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env, 0.03).texture;
  scene.environmentIntensity = 0.8;
  pmrem.dispose();
  return sky;
}
