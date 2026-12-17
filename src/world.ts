// World data: heightmap, flight path, baked light and landmarks. Pure numbers, no rendering.
import * as THREE from "three";
import { ARCH_AT, HOVER, LAKE, LANDED_H, PAD, ROUTE, SUN_DIR, WORLD, ZONES } from "./config";
import { clamp, clamp01, fbm, makeNoise, rng, smin, sstep, type Noise2D } from "./math";

export interface Spire { x: number; z: number; rad: number; hgt: number; y0: number }

export interface Arch {
  /** Distance along the route where the arch spans it. */
  s: number;
  /** Centre of the arch's base circle. */
  c: THREE.Vector3;
  /** Horizontal normal across the route. */
  n: THREE.Vector3;
  R: number;
  tube: number;
}

export type FieldSampler = (x: number, z: number) => number;

export interface WorldData {
  n1: Noise2D;
  n2: Noise2D;
  /** Grid points per side. */
  N: number;
  half: number;
  cell: number;
  curve: THREE.CatmullRomCurve3;
  /** Route length in metres. */
  L: number;
  H: Float32Array;
  lit: Float32Array;
  ao: Float32Array;
  heightAt: FieldSampler;
  pathDistAt: FieldSampler;
  /** Distance along the route nearest each ROUTE key point. */
  keyS: number[];
  arch: Arch;
  spires: Spire[];
}

export function buildWorldData(): WorldData {
  const n1 = makeNoise(11), n2 = makeNoise(29);
  const { size, n: N, plains, plateau, clear } = WORLD;
  const half = size / 2, cell = size / (N - 1);

  const pts = ROUTE.map(([x, z, y], i) => new THREE.Vector3(x, i ? y : PAD.deck + LANDED_H + HOVER, z));
  const curve = new THREE.CatmullRomCurve3(pts, true, "centripetal");
  curve.arcLengthDivisions = 4000;
  const L = curve.getLength();
  const NS = Math.ceil(L / 4), samples: THREE.Vector3[] = [];
  for (let i = 0; i < NS; i++) samples.push(curve.getPointAt(i / NS));
  const nearestS = (x: number, z: number): number => {
    let b = 0, bd = Infinity;
    samples.forEach((p, i) => {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) { bd = d; b = i; }
    });
    return b / NS * L;
  };

  const baseHeight = (x: number, z: number): number => {
    let open = 0;
    for (const zn of ZONES) {
      open = Math.max(open, 1 - sstep(0.8, 1, Math.hypot(x - zn.x, z - zn.z) / zn.r + 0.2 * fbm(n1, x / 260, z / 260, 3)));
    }
    open *= 1 - 0.92 * sstep(0.3, 0.4, fbm(n2, x / 300, z / 300, 4));
    const m = 1 - open;
    let h = plains + (plateau - plains) * m;
    h += m * (14 * fbm(n1, x / 600 + 5, z / 600 - 2, 3) + 70 * sstep(0.3, 0.52, fbm(n2, x / 380 + 20, z / 380 + 11, 4)));
    // Terrace into 15 m steps.
    const k = h / 15, fl = Math.floor(k);
    h = 0.3 * h + 0.7 * 15 * (fl + sstep(0.5, 0.85, k - fl));
    const lake = 1 - sstep(190, 470, Math.hypot(x - LAKE.x, z - LAKE.z) + 70 * fbm(n1, x / 200 + 9, z / 200, 3));
    h += lake * (32 * sstep(0.2, 0.45, fbm(n2, x / 130 - 4, z / 130 + 6, 3)) - 34);
    h += 2.2 * fbm(n1, x / 40, z / 40, 3);
    // Ring of high country around the edge of the map.
    const R = Math.hypot(x, z) + 90 * fbm(n1, x / 300 - 7, z / 300 + 4, 3);
    return h + sstep(1550, 2120, R) * (230 + 120 * fbm(n2, x / 500 + 3, z / 500 - 8, 4));
  };

  // Distance from every grid point to the flight path, and the path's altitude there.
  const RAD = 200, dist = new Float32Array(N * N).fill(1e9), pathY = new Float32Array(N * N);
  for (const p of samples) {
    const i0 = Math.max(0, Math.floor((p.x - RAD + half) / cell)), i1 = Math.min(N - 1, Math.ceil((p.x + RAD + half) / cell));
    const j0 = Math.max(0, Math.floor((p.z - RAD + half) / cell)), j1 = Math.min(N - 1, Math.ceil((p.z + RAD + half) / cell));
    for (let j = j0; j <= j1; j++) {
      const dz = j * cell - half - p.z;
      for (let i = i0; i <= i1; i++) {
        const dx = i * cell - half - p.x, d2 = dx * dx + dz * dz, k = j * N + i;
        if (d2 < dist[k]) { dist[k] = d2; pathY[k] = p.y; }
      }
    }
  }
  for (let k = 0; k < dist.length; k++) dist[k] = Math.sqrt(dist[k]);

  // Heights: mesas and basins, with a canyon carved along the route and the pad levelled.
  const H = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i * cell - half, z = j * cell - half, k = j * N + i;
    let h = baseHeight(x, z);
    const d = dist[k];
    if (d < RAD) {
      const floor = pathY[k] - clear - 1.5 * Math.max(0, fbm(n2, x / 90, z / 90, 2));
      const hw = 46 + 16 * fbm(n1, x / 170 + 3, z / 170, 2);
      h = smin(h, floor + 0.9 * Math.pow(Math.max(0, d - hw), 1.22), 9);
    }
    const pm = 1 - sstep(64, 110, Math.hypot(x - PAD.x, z - PAD.z));
    H[k] = h + (PAD.ground - h) * pm;
  }
  const sampler = (A: Float32Array): FieldSampler => (x, z) => {
    const fx = clamp((x + half) / cell, 0, N - 1.001), fz = clamp((z + half) / cell, 0, N - 1.001);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * N + i;
    return (A[k] * (1 - u) + A[k + 1] * u) * (1 - v) + (A[k + N] * (1 - u) + A[k + N + 1] * u) * v;
  };
  const heightAt = sampler(H), pathDistAt = sampler(dist);

  // Baked sunlight: march toward the sun across the heightmap for soft terrain shadows.
  const sh = Math.hypot(SUN_DIR[0], SUN_DIR[2]);
  const stx = SUN_DIR[0] / sh * cell, stz = SUN_DIR[2] / sh * cell, rise = SUN_DIR[1] / sh * cell;
  let maxH = -Infinity;
  for (let k = 0; k < H.length; k++) if (H[k] > maxH) maxH = H[k];
  const lit = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = i * cell - half, z = j * cell - half, h0 = H[k] + 1;
    let occ = 0;
    for (let s = 1; s <= 56; s++) {
      const ry = h0 + rise * s;
      if (ry > maxH) break;
      const o = (heightAt(x + stx * s, z + stz * s) - ry) / (1.5 + s * 0.8);
      if (o > occ) { occ = o; if (occ >= 1) break; }
    }
    lit[k] = 1 - clamp01(occ);
  }

  // Cheap ambient occlusion: how far below its neighbourhood each point sits.
  const blurPass = (src: Float32Array, dst: Float32Array, dx: number, dy: number): void => {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let s = 0;
      for (let t = -4; t <= 4; t++) s += src[clamp(j + dy * t, 0, N - 1) * N + clamp(i + dx * t, 0, N - 1)];
      dst[j * N + i] = s / 9;
    }
  };
  const tmp = new Float32Array(N * N), B = new Float32Array(N * N), ao = new Float32Array(N * N);
  blurPass(H, tmp, 1, 0);
  blurPass(tmp, B, 0, 1);
  for (let k = 0; k < H.length; k++) ao[k] = 1 - 0.38 * clamp01((B[k] - H[k]) / 50);

  // Rock spires in the open valley, kept clear of the route.
  const spires: Spire[] = [], R = rng(7), zs = ZONES[2];
  for (let tries = 0; spires.length < 30 && tries < 4000; tries++) {
    const a = R() * Math.PI * 2, r = Math.sqrt(R()) * zs.r * 0.92;
    const x = zs.x + Math.cos(a) * r, z = zs.z + Math.sin(a) * r;
    const rad = 7 + R() * 9, hgt = 45 + R() * 85, pd = pathDistAt(x, z);
    if (pd < 30 + rad * 1.5 || pd > 300 || (pd > 120 && R() < 0.55) || heightAt(x, z) > 75) continue;
    if (spires.some(s => Math.hypot(s.x - x, s.z - z) < s.rad + rad + 18)) continue;
    spires.push({ x, z, rad, hgt, y0: heightAt(x, z) - 6 });
  }

  // A natural arch spanning the canyon.
  const sArch = nearestS(...ARCH_AT);
  const ap = curve.getPointAt(sArch / L), at = curve.getTangentAt(sArch / L);
  const arch: Arch = {
    s: sArch,
    c: new THREE.Vector3(ap.x, ap.y - clear - 10, ap.z),
    n: new THREE.Vector3(-at.z, 0, at.x).normalize(),
    R: 84,
    tube: 13,
  };

  return {
    n1, n2, N, half, cell, curve, L, H, lit, ao, heightAt, pathDistAt,
    keyS: ROUTE.map(([x, z]) => nearestS(x, z)),
    arch,
    spires,
  };
}
