// Things that move through the air: exhaust, wingtip vapour, dust streaks and birds. All animated on the GPU.
import * as THREE from "three";
import { ATMOSPHERE_GLSL, glColor, glf } from "./atmosphere";
import { LAKE, WINGP, XS, ZONES } from "./config";
import type { Flight } from "./flight";
import { D2R, rng, sstep, TAU } from "./math";

/** Everything that glows or smokes shares these settings: blended over the scene, never written to depth. */
const airborne = (o: THREE.ShaderMaterialParameters): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ transparent: true, depthWrite: false, ...o });

// ---------- exhaust ----------
export interface Exhaust {
  material: THREE.ShaderMaterial;
  /** `power` is 0…1; `length` is in metres. */
  set(power: number, length: number, time: number): void;
}

/** A flame for `exhaustGeometry`: bright core, soft edges and standing shock diamonds. */
export function createExhaust(core: string, edge: string, diamonds: number, detail: THREE.Texture): Exhaust {
  const uniforms = {
    uDetail: { value: detail }, uCore: { value: new THREE.Color(core) }, uEdge: { value: new THREE.Color(edge) },
    uPower: { value: 0 }, uLen: { value: 1 }, uTime: { value: 0 }, uDiamonds: { value: diamonds },
  };
  const material = airborne({
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms,
    vertexShader: /* glsl */ `
      uniform float uLen; varying float vT; varying vec3 vN; varying vec3 vV; varying vec2 vUv;
      void main() {
        vT = uv.y; vUv = uv;
        float swell = (1.0 + 0.25 * sin(min(vT * 5.0, 3.14))) * mix(1.0, 0.12, vT * vT);
        vec4 mv = modelViewMatrix * vec4(position.x * uLen, position.yz * swell, 1.0);
        vN = normalMatrix * vec3(0.0, normal.yz); vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDetail; uniform vec3 uCore, uEdge; uniform float uPower, uTime, uDiamonds;
      varying float vT; varying vec3 vN; varying vec3 vV; varying vec2 vUv;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        float body = facing * facing * (1.0 - vT) * (1.0 - vT);
        float churn = 0.65 + 0.7 * texture2D(uDetail, vec2(vUv.x * 2.0, vT * 0.6 - uTime * 2.7)).r;
        float cell = abs(sin(vT * uDiamonds * 3.1416 + 1.2));
        float shock = pow(cell, 9.0) * pow(facing, 5.0) * exp(-vT * 3.2) * step(0.5, uDiamonds);
        vec3 c = mix(uEdge, uCore, facing * facing * exp(-vT * 2.6));
        gl_FragColor = vec4(c * (body * churn * 2.4 + shock * 4.5) * uPower, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return {
    material,
    set(power, length, time) {
      material.visible = power > 0.01;
      uniforms.uPower.value = power;
      uniforms.uLen.value = length;
      uniforms.uTime.value = time;
    },
  };
}

/** A unit-long open tube along -x for `createExhaust`, `radius` metres wide at the mouth. */
export function exhaustGeometry(radius: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, 1, 28, 14, true);
  g.translate(0, 0.5, 0);
  g.rotateZ(Math.PI / 2);
  // The shader stretches the tube, so give culling room for the longest flame.
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(-3.5, 0, 0), 4.5);
  return g;
}

// ---------- wingtip vapour ----------
/** Local position of a wingtip at a given sweep. `side` is -1 or 1. */
function wingtip(sweep: number, side: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(-2.3, 0, side * 7.15).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -side * sweep * D2R).add(new THREE.Vector3(XS(WINGP.s), WINGP.y, side * WINGP.z));
}

/**
 * Vapour streaming off the wingtips in hard turns. The whole flight's trails are one fixed ribbon, laid down at
 * start-up; the shader shows only the stretch the ship has just flown.
 */
export function buildVapour(flight: Flight): { mesh: THREE.Mesh; update(t: number): void } {
  const STEP = 0.05, FROM = 12, TO = 122, n = Math.floor((TO - FROM) / STEP), LIFE = 1.7;
  const pos: number[] = [], next: number[] = [], info: number[] = [], ids: number[] = [], tip = new THREE.Vector3();
  const states = Array.from({ length: n + 1 }, (_, i) => flight.stateAt(FROM + i * STEP));
  for (const side of [-1, 1]) {
    const base = info.length / 3;
    const tips = states.map(st => wingtip(st.c.sweep, side, tip).applyQuaternion(st.q).add(st.pos).toArray());
    for (let i = 0; i < n; i++) {
      const st = states[i], strength = sstep(0.1, 0.5, 1 - st.up.y);
      for (const edge of [-1, 1]) {
        pos.push(...tips[i]);
        next.push(...tips[i + 1]);
        info.push(st.t, strength, edge);
      }
      const a = base + i * 2;
      if (i < n - 1) ids.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aNext", new THREE.Float32BufferAttribute(next, 3));
  g.setAttribute("aInfo", new THREE.Float32BufferAttribute(info, 3));
  g.setIndex(ids);
  const time = { value: 0 };
  const mesh = new THREE.Mesh(g, airborne({
    side: THREE.DoubleSide, uniforms: { uT: time },
    vertexShader: /* glsl */ `
      attribute vec3 aNext, aInfo; uniform float uT; varying vec2 vA;
      void main() {
        float age = uT - aInfo.x, live = step(0.0, age) * step(age, ${glf(LIFE)});
        vec4 a = modelViewMatrix * vec4(position, 1.0), b = modelViewMatrix * vec4(aNext, 1.0);
        vec3 wide = normalize(cross(normalize(b.xyz - a.xyz), normalize(a.xyz)));
        // Outside its lifetime a segment has no width, so it costs nothing to draw.
        a.xyz += wide * aInfo.z * live * (0.05 + 0.26 * age);
        float fade = 1.0 - age / ${glf(LIFE)};
        vA = vec2(aInfo.z, live * aInfo.y * fade * fade * smoothstep(0.0, 0.06, age));
        gl_Position = projectionMatrix * a;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vA;
      void main() {
        float soft = 1.0 - vA.x * vA.x;
        gl_FragColor = vec4(1.0, 0.95, 0.88, 0.27 * soft * soft * vA.y);
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  return { mesh, update(t) { time.value = t; } };
}

// ---------- airborne dust ----------
/** Grit drifting past the lens, stretched by the camera's own speed. It wraps in a box around the camera. */
export function buildMotes(): { mesh: THREE.LineSegments; update(camera: THREE.Vector3, clock: number): void } {
  const COUNT = 420, BOX = 70, R = rng(15), seeds: number[] = [];
  for (let i = 0; i < COUNT; i++) {
    const s = [R(), R(), R()];
    seeds.push(...s, 0, ...s, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seeds, 4));
  g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(COUNT * 6), 3));
  const uniforms = { uCam: { value: new THREE.Vector3() }, uSmear: { value: new THREE.Vector3() }, uTime: { value: 0 } };
  const mesh = new THREE.LineSegments(g, airborne({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform vec3 uCam, uSmear; uniform float uTime; varying float vA;
      void main() {
        vec3 p = aSeed.xyz * ${glf(BOX)} + uTime * vec3(1.3, -0.25, 0.8) - uCam;
        p = mod(p, ${glf(BOX)}) - ${glf(BOX / 2)};
        vec4 mv = viewMatrix * vec4(uCam + p + uSmear * aSeed.w, 1.0);
        float d = -mv.z;
        vA = smoothstep(1.5, 6.0, d) * (1.0 - smoothstep(16.0, 34.0, d)) * (1.0 - 0.8 * aSeed.w);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        gl_FragColor = vec4(1.0, 0.86, 0.66, 0.42 * vA);
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  const last = new THREE.Vector3(), move = new THREE.Vector3();
  let lastClock = 0;
  return {
    mesh,
    update(camera, clock) {
      const dt = clock - lastClock;
      move.subVectors(camera, last);
      // A big jump is a cut to another camera, not speed.
      const speed = dt > 1e-4 ? move.length() / dt : Infinity;
      uniforms.uSmear.value.copy(move).multiplyScalar(speed < 150 ? 0.022 / dt : 0).addScalar(0.02);
      uniforms.uCam.value.copy(camera);
      uniforms.uTime.value = clock;
      last.copy(camera);
      lastClock = clock;
    },
  };
}

// ---------- birds ----------
/** Two loose flocks circling over the lake and the spires. */
export function buildBirds(): { mesh: THREE.InstancedMesh; update(clock: number): void } {
  const COUNT = 46, R = rng(31), g = new THREE.BufferGeometry();
  // Body and two wings; uv.x is the distance out along the wing, for flapping.
  g.setAttribute("position", new THREE.Float32BufferAttribute([
    0.5, 0, 0, -0.45, 0, 0.07, -0.45, 0, -0.07,
    0.18, 0, 0, -0.12, 0, 0, -0.16, 0, 0.95, 0.18, 0, 0, -0.16, 0, -0.95, -0.12, 0, 0,
  ], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 2));
  const seeds = new Float32Array(COUNT * 4), homes = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    const overLake = i % 2 === 0, home = overLake ? LAKE : ZONES[2];
    seeds.set([R() * TAU, 34 + 46 * R(), 0.75 + 0.5 * R(), R() * TAU], i * 4);
    homes.set([home.x + (overLake ? 130 : 60), 98 + 26 * R(), home.z + (overLake ? 90 : 40), 1], i * 4);
  }
  g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 4));
  g.setAttribute("aHome", new THREE.InstancedBufferAttribute(homes, 4));
  const time = { value: 0 };
  const mesh = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed, aHome; uniform float uTime; varying vec3 vW;
      void main() {
        float a = aSeed.x * 0.35 + uTime * 9.0 / aSeed.y * aSeed.z, r = aSeed.y * (1.0 + 0.2 * sin(a * 2.0 + aSeed.w));
        vec3 c = aHome.xyz + vec3(cos(a) * r, 5.0 * sin(a * 1.7 + aSeed.w), sin(a) * r);
        vec3 fwd = vec3(-sin(a), 0.0, cos(a)), right = vec3(cos(a), 0.0, sin(a));
        float glide = smoothstep(-0.2, 0.5, sin(uTime * 0.7 + aSeed.w)), beat = sin(uTime * 9.0 * aSeed.z + aSeed.w * 5.0);
        vec3 p = position * 1.35;
        p.y += uv.x * (0.25 + 0.6 * beat * glide);
        vW = c + fwd * p.x + right * p.z + vec3(0.0, p.y, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; ${ATMOSPHERE_GLSL}
      void main() {
        gl_FragColor = vec4(applyHaze(${glColor("#2b2522")}, vW - cameraPosition, cameraPosition), 1.0);
        #include <colorspace_fragment>
      }`,
  }), COUNT);
  mesh.frustumCulled = false;
  return { mesh, update(clock) { time.value = clock; } };
}
