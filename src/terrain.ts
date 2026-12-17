// Terrain, rock spires, the arch and the lake.
import * as THREE from "three";
import { LAKE, WORLD } from "./config";
import { fbm, sstep } from "./math";
import type { WorldData } from "./world";

const C = (h: THREE.ColorRepresentation): THREE.Color => new THREE.Color(h);
const PAL = {
  sand: C("#c99d70"), sand2: C("#b4875c"), top: C("#a06848"), top2: C("#87553b"),
  rockA: C("#d4a77c"), rockB: C("#b06844"), rockC: C("#86442f"), rockD: C("#c58a5c"),
  shore: C("#735442"), bed: C("#3f4f4b"),
};
type Palette = typeof PAL;

/** A tiling normal map from a few summed cosine waves. */
function waterNormals(): THREE.DataTexture {
  const S = 128, d = new Uint8Array(S * S * 4);
  const waves: [number, number, number][] = [[3, 1, 0.5], [-2, 4, 0.35], [5, -3, 0.25], [1, 7, 0.18], [-8, 2, 0.12]];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let hx = 0, hy = 0;
    for (const [kx, ky, a] of waves) {
      const c = Math.cos(2 * Math.PI * (kx * x / S + ky * y / S) + kx * 1.7) * a;
      hx += c * kx;
      hy += c * ky;
    }
    const nx = -hx * 0.06, ny = -hy * 0.06, l = Math.hypot(nx, ny, 1), i = (y * S + x) * 4;
    d[i] = (nx / l * 0.5 + 0.5) * 255;
    d[i + 1] = (ny / l * 0.5 + 0.5) * 255;
    d[i + 2] = (1 / l * 0.5 + 0.5) * 255;
    d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(70, 70);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

const NOISE_GLSL = /* glsl */ `
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y); }`;

const STRATA_GLSL = /* glsl */ `
{
  float vn = 0.5 * vnoise(vWPos.xz * 0.07) + 0.3 * vnoise(vWPos.xz * 0.29 + 7.0) + 0.2 * vnoise(vWPos.xz * 1.1 - 3.0);
  diffuseColor.rgb *= 0.86 + 0.26 * vn;
  float rk = smoothstep(0.16, 0.42, 1.0 - normalize(vWNrm).y);
  float warp = 1.7 * sin(vWPos.x * 0.011 + vWPos.z * 0.006) + 0.8 * sin(vWPos.z * 0.021 - vWPos.x * 0.015) + 1.4 * vnoise(vWPos.xz * 0.02);
  float w = vWPos.y * 0.21 + warp;
  float b = 0.5 + 0.5 * sin(w), b2 = 0.5 + 0.5 * sin(w * 2.73 + 1.7), b3 = 0.5 + 0.5 * sin(w * 6.1 + 0.4 + vn);
  vec3 rc = mix(uRockB, uRockA, 0.75 * smoothstep(0.45, 1.0, b));
  rc = mix(rc, uRockC, 0.5 * smoothstep(0.78, 1.0, b2));
  rc = mix(rc, uRockD, 0.4 * smoothstep(0.2, 0.8, b2 * (1.0 - b)));
  rc *= (0.93 + 0.08 * b3) * (0.88 + 0.24 * vn);
  diffuseColor.rgb = mix(diffuseColor.rgb, rc * vLight, rk);
}`;

// Ground and rock share one material: vertex colour carries ground tint and baked light,
// and cliffs get their layered bands per pixel from world height.
function makeGroundMaterial(pal: Palette): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, {
      uRockA: { value: pal.rockA }, uRockB: { value: pal.rockB }, uRockC: { value: pal.rockC }, uRockD: { value: pal.rockD },
    });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aLight;\nvarying float vLight;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLight = aLight;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uRockA;\nuniform vec3 uRockB;\nuniform vec3 uRockC;\nuniform vec3 uRockD;\nvarying float vLight;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;" + NOISE_GLSL)
      .replace("#include <color_fragment>", "#include <color_fragment>" + STRATA_GLSL);
  };
  return mat;
}

/** Adds the landscape to `scene`. Returns the water normal map so its offset can drift. */
export function buildWorldMeshes(world: WorldData, scene: THREE.Scene): { wtex: THREE.DataTexture } {
  const { N, half, cell, H, lit, ao, n1, n2 } = world;

  // Terrain mesh
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(N * N * 3);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    pos[k * 3] = i * cell - half;
    pos[k * 3 + 1] = H[k];
    pos[k * 3 + 2] = j * cell - half;
  }
  const idx = new Uint32Array((N - 1) * (N - 1) * 6);
  for (let j = 0, q = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
    const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
    idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  const col = new Float32Array(N * N * 3), light = new Float32Array(N * N);
  const ca = new THREE.Color(), cb = new THREE.Color();
  for (let k = 0; k < N * N; k++) {
    const x = pos[k * 3], z = pos[k * 3 + 2], h = H[k];
    ca.copy(PAL.sand).lerp(PAL.sand2, sstep(-0.25, 0.3, fbm(n1, x / 70, z / 70, 2)));
    cb.copy(PAL.top).lerp(PAL.top2, sstep(-0.2, 0.35, fbm(n2, x / 90, z / 90, 2)));
    ca.lerp(cb, sstep(95, 140, h));
    ca.lerp(PAL.shore, 1 - sstep(WORLD.water + 0.3, WORLD.water + 3.5, h));
    ca.lerp(PAL.bed, 1 - sstep(WORLD.water - 6, WORLD.water - 1, h));
    light[k] = (0.5 + 0.5 * lit[k]) * ao[k];
    ca.multiplyScalar(light[k]);
    col[k * 3] = ca.r;
    col[k * 3 + 1] = ca.g;
    col[k * 3 + 2] = ca.b;
  }
  const groundMat = makeGroundMaterial(PAL);

  // Split into 8×8 tiles (sharing the full mesh's normals) so off-screen terrain is culled.
  const TILES = 8, step = (N - 1) / TILES, nr = geo.attributes.normal.array;
  for (let tj = 0; tj < TILES; tj++) for (let ti = 0; ti < TILES; ti++) {
    const i0 = ti * step, j0 = tj * step, n = step + 1;
    const tp = new Float32Array(n * n * 3), tn = new Float32Array(n * n * 3), tc = new Float32Array(n * n * 3), tl = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = (j0 + j) * N + i0 + i, q = j * n + i;
      for (let c = 0; c < 3; c++) {
        tp[q * 3 + c] = pos[k * 3 + c];
        tn[q * 3 + c] = nr[k * 3 + c];
        tc[q * 3 + c] = col[k * 3 + c];
      }
      tl[q] = light[k];
    }
    const ti6 = new Uint16Array((n - 1) * (n - 1) * 6);
    for (let j = 0, q = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      ti6[q++] = a; ti6[q++] = c; ti6[q++] = b; ti6[q++] = b; ti6[q++] = c; ti6[q++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(tp, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(tn, 3));
    g.setAttribute("color", new THREE.BufferAttribute(tc, 3));
    g.setAttribute("aLight", new THREE.BufferAttribute(tl, 1));
    g.setIndex(new THREE.BufferAttribute(ti6, 1));
    g.computeBoundingSphere();
    const tile = new THREE.Mesh(g, groundMat);
    tile.receiveShadow = true;
    scene.add(tile);
  }
  geo.dispose();

  // Free-standing rock: one tint, slightly darker on overhangs.
  const paint = (g: THREE.BufferGeometry): void => {
    const nn = g.attributes.normal, n = nn.count, c = new Float32Array(n * 3), l = new Float32Array(n);
    const tc = new THREE.Color().copy(PAL.top).lerp(PAL.rockA, 0.25);
    for (let i = 0; i < n; i++) {
      l[i] = nn.getY(i) < -0.3 ? 0.72 : 1;
      c[i * 3] = tc.r;
      c[i * 3 + 1] = tc.g;
      c[i * 3 + 2] = tc.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    g.setAttribute("aLight", new THREE.BufferAttribute(l, 1));
  };
  const rockMat = groundMat;

  // Spires
  for (const sp of world.spires) {
    const g = new THREE.CylinderGeometry(sp.rad * 0.72, sp.rad * 1.25, sp.hgt, 20, 18);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ang = Math.atan2(z, x), yy = y + sp.hgt / 2;
      const k = 1 + 0.2 * fbm(n1, Math.cos(ang) * 1.4 + sp.x * 0.013, yy / 24 + Math.sin(ang) * 1.4 + sp.z * 0.013, 3) + 0.025 * Math.sin(yy * 0.3 + sp.x);
      p.setXYZ(i, x * k, y, z * k);
    }
    g.computeVertexNormals();
    paint(g);
    const m = new THREE.Mesh(g, rockMat);
    m.position.set(sp.x, sp.y0 + sp.hgt / 2, sp.z);
    m.receiveShadow = true;
    scene.add(m);
  }

  // Arch
  {
    const A = world.arch, g = new THREE.TorusGeometry(A.R, A.tube, 18, 80, Math.PI);
    const p = g.attributes.position, nn = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), d = 5 * fbm(n2, (x + z) / 22, y / 22, 3) + 2 * Math.sin(y * 0.4);
      p.setXYZ(i, x + nn.getX(i) * d, y + nn.getY(i) * d, z + nn.getZ(i) * d);
    }
    g.computeVertexNormals();
    paint(g);
    const m = new THREE.Mesh(g, rockMat);
    m.position.copy(A.c);
    m.rotation.y = Math.atan2(-A.n.z, A.n.x);
    m.receiveShadow = true;
    scene.add(m);
  }

  // Lake
  const wtex = waterNormals();
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(1500, 1500),
    new THREE.MeshStandardMaterial({ color: "#25505b", roughness: 0.08, metalness: 0, normalMap: wtex, normalScale: new THREE.Vector2(0.3, 0.3) }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(LAKE.x, WORLD.water, LAKE.z);
  water.receiveShadow = true;
  scene.add(water);
  return { wtex };
}
