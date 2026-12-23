// Small things on the ground: boulders, scrub and the soft shadows that anchor them.
import * as THREE from "three";
import { FAR_FADE_GLSL, glColor, sunlightTimes } from "./atmosphere";
import { PAD, SUN_DIR, WORLD } from "./config";
import { clamp01, fbm, rng, sstep, TAU, type Rng } from "./math";
import { createRockMaterial } from "./rock-material";
import type { Tile } from "./terrain";
import type { WorldData } from "./world";

/** One placed object: position on the ground, size, and the light it stands in. */
interface Item { p: THREE.Vector3; up: THREE.Vector3; size: number; turn: number; sun: number; tint: number }

interface Kind { items: Item[]; geometry: THREE.BufferGeometry; material: THREE.Material; far: number; matrix(i: Item, m: THREE.Matrix4): void }

export interface Scatter {
  group: THREE.Group;
  /** Hides whole tiles that are beyond their draw distance. `reach` scales every distance (lower on slow machines). */
  update(camera: THREE.Vector3, time: number, reach: number): void;
}

function boulderGeometry(seed: number, detail: number, world: WorldData): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, v = new THREE.Vector3(), R = rng(seed);
  // Slice a few flat faces off a lumpy ball.
  const cuts = Array.from({ length: 7 }, () => ({
    n: new THREE.Vector3(R() - 0.5, R() - 0.35, R() - 0.5).normalize(),
    d: 0.62 + 0.25 * R(),
  }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    v.multiplyScalar(1 + 0.35 * fbm(world.n1, v.x * 1.3 + seed, v.y * 1.3 + v.z * 1.7, 2));
    for (const c of cuts) {
      const over = v.dot(c.n) - c.d;
      if (over > 0) v.addScaledVector(c.n, -over * 0.92);
    }
    p.setXYZ(i, v.x, v.y * 0.8, v.z);
  }
  g.deleteAttribute("uv");
  g.computeVertexNormals();
  const bake = new Uint8Array(p.count * 4);
  for (let i = 0; i < p.count; i++) bake.set([255, 255 * (0.4 + 0.6 * clamp01((p.getY(i) + 0.4) / 0.9)), 235, 0], i * 4);
  g.setAttribute("aBake", new THREE.BufferAttribute(bake, 4, true));
  return g;
}

/** A clump of tapering, outward-bending blades. `uv.y` runs from root to tip. */
function scrubGeometry(): THREE.BufferGeometry {
  const R = rng(21), pos: number[] = [], nor: number[] = [], uv: number[] = [];
  for (let b = 0; b < 26; b++) {
    const a = b * 2.4 + R(), lean = 0.35 + 0.75 * R(), len = 0.65 + 0.5 * R(), w = 0.05 + 0.05 * R(), r0 = 0.16 * R();
    const cx = Math.cos(a), cz = Math.sin(a);
    const at = (t: number, side: number): number[] => {
      const out = r0 + lean * len * t * t * 0.8, half = w * (1 - t) * side;
      return [cx * out - cz * half, len * t * (1 - 0.25 * lean * t), cz * out + cx * half];
    };
    const [a0, b0, a1, b1, tip] = [at(0, -1), at(0, 1), at(0.55, -1), at(0.55, 1), at(1, 0)];
    pos.push(...a0, ...b0, ...a1, ...b0, ...b1, ...a1, ...a1, ...b1, ...tip);
    uv.push(b / 26, 0, b / 26, 0, b / 26, 0.55, b / 26, 0, b / 26, 0.55, b / 26, 0.55, b / 26, 0.55, b / 26, 0.55, b / 26, 1);
    for (let k = 0; k < 9; k++) nor.push(cx * 0.5, 0.85, cz * 0.5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function scrubMaterial(far: { value: number }, time: { value: number }): THREE.Material {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uFar: far, uTime: time });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec3 aInst;\nuniform float uTime;\nvarying vec4 vScrub;${FAR_FADE_GLSL}`)
      .replace("#include <begin_vertex>", /* glsl */ `#include <begin_vertex>
        vec3 root = instanceMatrix[3].xyz;
        transformed *= farFade(root);
        transformed.xz += 0.09 * uv.y * uv.y * vec2(sin(uTime * 2.1 + root.x * 0.4), cos(uTime * 1.7 + root.z * 0.5));
        vScrub = vec4(aInst.x, aInst.y, uv);`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vScrub;")
      .replace("#include <color_fragment>", /* glsl */ `
        vec3 green = mix(${glColor("#6f7a4a")}, ${glColor("#a99a5c")}, vScrub.y);
        diffuseColor.rgb = mix(green * 0.35, green * (0.85 + 0.5 * fract(vScrub.z * 7.3)), vScrub.w);`)
      .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;")
      .replace("#include <lights_fragment_begin>", sunlightTimes("vScrub.x"));
  };
  return mat;
}

/** A soft dark ellipse stretched away from the sun. */
function shadowMaterial(far: { value: number }): THREE.Material {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    uniforms: { uFar: far },
    vertexShader: /* glsl */ `
      attribute vec3 aInst; varying vec3 vP; ${FAR_FADE_GLSL}
      void main() {
        vec3 root = instanceMatrix[3].xyz;
        vP = vec3(uv * 2.0 - 1.0, aInst.x * farFade(root));
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vP;
      void main() {
        float along = vP.x * 0.5 + 0.5, soft = mix(0.25, 0.75, along);
        float a = 1.0 - smoothstep(1.0 - soft, 1.0, length(vec2(vP.x, vP.y * (1.0 + 0.25 * along))));
        gl_FragColor = vec4(0.012, 0.010, 0.016, a * 0.6 * vP.z);
      }`,
  });
}

/** Decides what grows or has fallen in one tile. */
function populate(world: WorldData, tile: Tile, R: Rng): { rocks: Item[]; crags: Item[]; scrub: Item[] } {
  const rocks: Item[] = [], crags: Item[] = [], scrub: Item[] = [];
  const { heightAt } = world, tries = tile.detail >= 4 ? 2400 : 500;
  for (let i = 0; i < tries; i++) {
    const x = tile.x0 + R() * tile.size, z = tile.z0 + R() * tile.size, pick = R(), roll = R(), turn = R() * TAU, tint = R();
    const pd = world.pathDistAt(x, z);
    if (pd > 175 || Math.hypot(x - PAD.x, z - PAD.z) < PAD.flat + 14) continue;
    const y = heightAt(x, z);
    if (y < WORLD.water + 0.5) continue;
    const up = new THREE.Vector3(heightAt(x - 2, z) - heightAt(x + 2, z), 4, heightAt(x, z - 2) - heightAt(x, z + 2)).normalize();
    if (up.y < 0.8) continue;
    // Rock falls collect at the foot of the walls; scrub gathers in loose patches on open ground.
    const wallFoot = sstep(30, 62, pd) * (1 - sstep(95, 160, pd)), patch = fbm(world.n2, x / 60, z / 60, 2);
    const item = (size: number): Item => ({ p: new THREE.Vector3(x, y, z), up, size, turn, tint, sun: world.sunAt(x, y + 0.5, z) });
    if (pick < 0.42) {
      if (roll < 0.25 + 0.75 * wallFoot) rocks.push(item(0.3 + 1.1 * R() ** 2.5));
    } else if (pick < 0.52) {
      if (roll < 0.05 + 0.6 * wallFoot && pd > 24) crags.push(item(1.3 + 4.2 * R() ** 3));
    } else if (roll < sstep(-0.12, 0.35, patch)) scrub.push(item(0.7 + 1.2 * R() * R()));
  }
  return { rocks, crags, scrub };
}

const UP = new THREE.Vector3(0, 1, 0), quat = new THREE.Quaternion(), spin = new THREE.Quaternion(), size = new THREE.Vector3(), at = new THREE.Vector3();

function standMatrix(i: Item, m: THREE.Matrix4, sink: number, squash = 1): void {
  quat.setFromUnitVectors(UP, i.up).multiply(spin.setFromAxisAngle(UP, i.turn));
  at.copy(i.p).addScaledVector(i.up, -sink * i.size);
  m.compose(at, quat, size.set(i.size, i.size * squash, i.size * (0.75 + 0.5 * i.tint)));
}

/** Lays a shadow quad on the slope, starting under the object and running away from the sun. */
function shadowMatrix(i: Item, m: THREE.Matrix4): void {
  const away = new THREE.Vector3(-SUN_DIR[0], 0, -SUN_DIR[2]);
  away.addScaledVector(i.up, -away.dot(i.up)).normalize();
  const side = new THREE.Vector3().crossVectors(away, i.up), len = i.size * 1.75, wide = i.size * 1.08;
  at.copy(i.p).addScaledVector(away, i.size * 0.95).addScaledVector(i.up, 0.06 + 0.03 * i.size);
  m.makeBasis(away.multiplyScalar(len), side.multiplyScalar(-wide), i.up.clone()).setPosition(at);
}

export function buildScatter(world: WorldData, tiles: readonly Tile[], detail: THREE.Texture): Scatter {
  const group = new THREE.Group(), R = rng(77), time = { value: 0 }, layers: { mesh: THREE.InstancedMesh; centre: THREE.Vector3; radius: number; far: number }[] = [];
  const FAR = { small: 240, crag: 900, scrub: 230 };
  const uniforms = Object.fromEntries(Object.entries(FAR).map(([k, v]) => [k, { value: v }])) as Record<keyof typeof FAR, { value: number }>;
  const small = [boulderGeometry(3, 1, world), boulderGeometry(9, 1, world)], crag = [boulderGeometry(5, 3, world), boulderGeometry(14, 3, world)];
  const smallMat = createRockMaterial(detail, uniforms.small), cragMat = createRockMaterial(detail, uniforms.crag);
  const tuft = scrubGeometry(), tuftMat = scrubMaterial(uniforms.scrub, time);
  const quad = new THREE.PlaneGeometry(2, 2), smallShadeMat = shadowMaterial(uniforms.scrub), cragShadeMat = shadowMaterial(uniforms.crag);
  const m = new THREE.Matrix4();

  const place = (tile: Tile, { items, geometry, material, far, matrix }: Kind): void => {
    if (!items.length) return;
    // Instanced attributes belong to one mesh, so each gets its own shell around the shared vertex data.
    const shell = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(geometry.attributes)) shell.setAttribute(name, a);
    shell.setIndex(geometry.index);
    const inst = new Float32Array(items.length * 3), mesh = new THREE.InstancedMesh(shell, material, items.length);
    items.forEach((it, k) => {
      matrix(it, m);
      mesh.setMatrixAt(k, m);
      inst.set([it.sun, it.tint, it.tint * 60], k * 3);
    });
    shell.setAttribute("aInst", new THREE.InstancedBufferAttribute(inst, 3));
    mesh.computeBoundingSphere();
    mesh.receiveShadow = geometry !== quad;
    group.add(mesh);
    const sphere = mesh.boundingSphere ?? new THREE.Sphere(new THREE.Vector3(tile.x0, 0, tile.z0), tile.size);
    layers.push({ mesh, centre: sphere.center, radius: sphere.radius, far });
  };

  tiles.forEach((tile, t) => {
    if (tile.detail < 2) return;
    const { rocks, crags, scrub } = populate(world, tile, R);
    const inSun = (i: Item): boolean => i.sun > 0.3;
    const smallShade = [...rocks.filter(r => r.size > 0.55), ...scrub.map(s => ({ ...s, size: s.size * 0.6 }))].filter(inSun);
    place(tile, { items: rocks, geometry: small[t % 2], material: smallMat, far: FAR.small, matrix: (i, o) => standMatrix(i, o, 0.25) });
    place(tile, { items: crags, geometry: crag[t % 2], material: cragMat, far: FAR.crag, matrix: (i, o) => standMatrix(i, o, 0.3, 0.8 + 0.5 * i.tint) });
    place(tile, { items: scrub, geometry: tuft, material: tuftMat, far: FAR.scrub, matrix: (i, o) => standMatrix(i, o, 0.04) });
    // A shadow must go when its object goes, or it is left behind as a dark dot.
    place(tile, { items: smallShade, geometry: quad, material: smallShadeMat, far: FAR.scrub, matrix: shadowMatrix });
    place(tile, { items: crags.filter(inSun), geometry: quad, material: cragShadeMat, far: FAR.crag, matrix: shadowMatrix });
  });

  return {
    group,
    update(camera, clock, reach) {
      time.value = clock;
      for (const k of Object.keys(FAR) as (keyof typeof FAR)[]) uniforms[k].value = FAR[k] * reach;
      for (const l of layers) l.mesh.visible = camera.distanceTo(l.centre) - l.radius < l.far * reach;
    },
  };
}
