// World data: the ground's height function, flight path, baked light and landmarks. No rendering.
import * as THREE from "three";
import { ARCH_AT, HOVER, LAKE, LANDED_H, PAD, ROUTE, SUN_DIR, WORLD, ZONES } from "./config";
import { clamp, clamp01, fbm, lerp, makeNoise, rng, smin, sstep, TAU, type Noise2D } from "./math";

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
  half: number;
  /** Spacing of the coarse grid in metres. */
  cell: number;
  curve: THREE.CatmullRomCurve3;
  /** Route length in metres. */
  L: number;
  /** Exact ground height, valid at any resolution. */
  heightAt: FieldSampler;
  /** Average height of the surrounding ~80 m; ground below it is sheltered from the sky. */
  surroundAt: FieldSampler;
  /** How much of the sun reaches a point: 0 (shadow) … 1. */
  sunAt(x: number, y: number, z: number): number;
  pathDistAt: FieldSampler;
  /** Distance along the route nearest each ROUTE key point. */
  keyS: number[];
  arch: Arch;
  spires: Spire[];
}

const N = WORLD.n, HALF = WORLD.size / 2, CELL = WORLD.size / (N - 1);
/** How far from the flight path the canyon carving reaches, in metres. */
const CARVE_RADIUS = 200;

const n1 = makeNoise(11), n2 = makeNoise(29);
const ridge = (v: number): number => 1 - Math.min(1, Math.abs(v) * 2.2);

/** Evaluates `f` at every coarse grid point. */
function bakeGrid(f: (x: number, z: number, k: number) => number): Float32Array {
  const out = new Float32Array(N * N);
  for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) out[k] = f(i * CELL - HALF, j * CELL - HALF, k);
  return out;
}

const bilinear = (A: Float32Array): FieldSampler => (x, z) => {
  const fx = clamp((x + HALF) / CELL, 0, N - 1.001), fz = clamp((z + HALF) / CELL, 0, N - 1.001);
  const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * N + i;
  return (A[k] * (1 - u) + A[k + 1] * u) * (1 - v) + (A[k + N] * (1 - u) + A[k + N + 1] * u) * v;
};

/** Smooth (Catmull-Rom) lookup of several coarse grids at once. The result array is reused between calls. */
function bicubic(grids: readonly Float32Array[]): (x: number, z: number) => Float64Array {
  const out = new Float64Array(grids.length), wx = new Float64Array(4), wz = new Float64Array(4);
  const weights = (w: Float64Array, t: number): void => {
    w[0] = t * (t * (2 - t) - 1) / 2;
    w[1] = (t * t * (3 * t - 5) + 2) / 2;
    w[2] = t * (t * (4 - 3 * t) + 1) / 2;
    w[3] = t * t * (t - 1) / 2;
  };
  return (x, z) => {
    const fx = clamp((x + HALF) / CELL, 1, N - 2.001), fz = clamp((z + HALF) / CELL, 1, N - 2.001);
    const i = fx | 0, j = fz | 0;
    weights(wx, fx - i);
    weights(wz, fz - j);
    for (let g = 0; g < grids.length; g++) {
      const A = grids[g];
      let s = 0;
      for (let b = 0; b < 4; b++) {
        const k = (j + b - 1) * N + i - 1;
        s += wz[b] * (wx[0] * A[k] + wx[1] * A[k + 1] + wx[2] * A[k + 2] + wx[3] * A[k + 3]);
      }
      out[g] = s;
    }
    return out;
  };
}

// ---------- route ----------
interface Route { curve: THREE.CatmullRomCurve3; L: number; samples: THREE.Vector3[]; nearestS: FieldSampler }

function buildRoute(): Route {
  const pts = ROUTE.map(([x, z, y], i) => new THREE.Vector3(x, i ? y : PAD.deck + LANDED_H + HOVER, z));
  const curve = new THREE.CatmullRomCurve3(pts, true, "centripetal");
  curve.arcLengthDivisions = 4000;
  const L = curve.getLength(), count = Math.ceil(L / 4);
  const samples = Array.from({ length: count }, (_, i) => curve.getPointAt(i / count));
  const nearestS: FieldSampler = (x, z) => {
    let best = 0, bd = Infinity;
    samples.forEach((p, i) => {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return best / count * L;
  };
  return { curve, L, samples, nearestS };
}

/** Distance from every grid point to the flight path (capped at the carve radius), and the path's altitude there. */
function pathFields(samples: readonly THREE.Vector3[]): { dist: Float32Array; pathY: Float32Array } {
  const R = CARVE_RADIUS, dist = new Float32Array(N * N).fill(R * R), pathY = new Float32Array(N * N).fill(80);
  const lo = (v: number): number => Math.max(0, Math.floor((v - R + HALF) / CELL));
  const hi = (v: number): number => Math.min(N - 1, Math.ceil((v + R + HALF) / CELL));
  for (const p of samples) {
    for (let j = lo(p.z); j <= hi(p.z); j++) {
      const dz = j * CELL - HALF - p.z;
      for (let i = lo(p.x); i <= hi(p.x); i++) {
        const dx = i * CELL - HALF - p.x, d2 = dx * dx + dz * dz, k = j * N + i;
        if (d2 < dist[k]) { dist[k] = d2; pathY[k] = p.y; }
      }
    }
  }
  return { dist: dist.map(Math.sqrt), pathY };
}

// ---------- ground height ----------
/** Mesas and basins before terracing. */
function mesaHeight(x: number, z: number): number {
  let open = 0;
  for (const zn of ZONES) {
    open = Math.max(open, 1 - sstep(0.8, 1, Math.hypot(x - zn.x, z - zn.z) / zn.r + 0.2 * fbm(n1, x / 260, z / 260, 3)));
  }
  open *= 1 - 0.92 * sstep(0.3, 0.4, fbm(n2, x / 300, z / 300, 4));
  const m = 1 - open;
  return lerp(WORLD.plains, WORLD.plateau, m)
    + m * (14 * fbm(n1, x / 600 + 5, z / 600 - 2, 3) + 70 * sstep(0.3, 0.52, fbm(n2, x / 380 + 20, z / 380 + 11, 4)));
}

/** What the lake basin and the ring of high country at the map's edge add. */
function basinAndRim(x: number, z: number): number {
  const lake = 1 - sstep(190, 470, Math.hypot(x - LAKE.x, z - LAKE.z) + 70 * fbm(n1, x / 200 + 9, z / 200, 3));
  const basin = lake * (32 * sstep(0.2, 0.45, fbm(n2, x / 130 - 4, z / 130 + 6, 3)) - 34);
  const R = Math.hypot(x, z) + 90 * fbm(n1, x / 300 - 7, z / 300 + 4, 3);
  return basin + sstep(1550, 2120, R) * (230 + 120 * fbm(n2, x / 500 + 3, z / 500 - 8, 4));
}

/** Blends height `h` toward steps: hard layers stand as cliffs, soft ones weather back into slopes. */
const terrace = (h: number, step: number, from: number, to: number, amount: number): number => {
  const k = h / step, fl = Math.floor(k);
  return lerp(h, step * (fl + sstep(from, to, k - fl)), amount);
};

/** The slow undulation of the rock layers, in metres. The rock shader's colour bands use the same formula. */
export const STRATA = { period: TAU / 0.21, ledges: 3 };
const strataWarp = (x: number, z: number): number =>
  (1.7 * Math.sin(x * 0.011 + z * 0.006) + 0.8 * Math.sin(z * 0.021 - x * 0.015)) / 0.21;

/** Ground height as a function, so each part of the mesh can sample it as finely as it needs to. */
function makeHeight(route: Route): { heightAt: FieldSampler; dist: Float32Array } {
  const { dist, pathY } = pathFields(route.samples);
  // Broad shapes are slow to compute and smooth, so they are baked coarsely; edges and detail are added per call.
  const fields = bicubic([bakeGrid(mesaHeight), bakeGrid(basinAndRim), dist, pathY]);
  const ledge = STRATA.period / STRATA.ledges;

  /** Canyon wall profile: a flat floor, then ledged cliffs cut by gullies. */
  const canyon = (x: number, z: number, d: number, pathAlt: number): number => {
    const floor = pathAlt - WORLD.clear - 1.5 * Math.max(0, fbm(n2, x / 90, z / 90, 2));
    const halfWidth = 46 + 16 * fbm(n1, x / 170 + 3, z / 170, 2);
    // Gullies only ever cut into the wall, so the flight corridor never gets narrower.
    const gully = sstep(halfWidth - 4, halfWidth + 26, d)
      * (11 * ridge(n1(x / 41, z / 41 + 7)) + 4.5 * ridge(n2(x / 15 + 3, z / 15)));
    const rise = 0.9 * Math.pow(Math.max(0, d - gully - halfWidth), 1.22), wall = sstep(3, 14, rise);
    const warp = strataWarp(x, z), y = floor + rise;
    const stepped = terrace(y + warp, ledge, 0.42, 0.8, 0.8 * wall) - warp;
    return stepped + wall * 1.6 * fbm(n2, x / 12, z / 12, 2);
  };

  const heightAt: FieldSampler = (x, z) => {
    const [mesa, basin, d, pathAlt] = fields(x, z);
    let h = terrace(mesa, 15, 0.5, 0.85, 0.7) + basin + 2.2 * fbm(n1, x / 40, z / 40, 3);
    if (d < CARVE_RADIUS - 1) h = smin(h, canyon(x, z, d, pathAlt), 9);
    const level = 1 - sstep(PAD.flat, PAD.flat + 46, Math.hypot(x - PAD.x, z - PAD.z));
    return lerp(h, PAD.ground, level);
  };
  return { heightAt, dist };
}

// ---------- landmarks ----------
/** Rock spires in the open valley, kept clear of the route. */
function placeSpires(heightAt: FieldSampler, pathDistAt: FieldSampler): Spire[] {
  const spires: Spire[] = [], R = rng(7), zone = ZONES[2];
  for (let tries = 0; spires.length < 30 && tries < 4000; tries++) {
    const a = R() * TAU, r = Math.sqrt(R()) * zone.r * 0.92;
    const x = zone.x + Math.cos(a) * r, z = zone.z + Math.sin(a) * r;
    const rad = 7 + R() * 9, hgt = 45 + R() * 85, pd = pathDistAt(x, z);
    if (pd < 30 + rad * 1.5 || pd > CARVE_RADIUS - 1 || (pd > 120 && R() < 0.55) || heightAt(x, z) > 75) continue;
    if (spires.some(s => Math.hypot(s.x - x, s.z - z) < s.rad + rad + 18)) continue;
    spires.push({ x, z, rad, hgt, y0: heightAt(x, z) - 6 });
  }
  return spires;
}

/** A natural arch spanning the canyon. */
function placeArch({ curve, L, nearestS }: Route): Arch {
  const s = nearestS(...ARCH_AT), p = curve.getPointAt(s / L), t = curve.getTangentAt(s / L);
  return {
    s,
    c: new THREE.Vector3(p.x, p.y - WORLD.clear - 10, p.z),
    n: new THREE.Vector3(-t.z, 0, t.x).normalize(),
    R: 84,
    tube: 13,
  };
}

// ---------- light ----------
/** Sunlight reaching a point past the terrain, the spires and the arch, with soft edges that widen with distance. */
function makeSun(H: Float32Array, spires: readonly Spire[], arch: Arch): WorldData["sunAt"] {
  const flat = Math.hypot(SUN_DIR[0], SUN_DIR[2]), dx = SUN_DIR[0] / flat, dz = SUN_DIR[2] / flat, rise = SUN_DIR[1] / flat;
  const ground = bilinear(H), top = H.reduce((m, h) => Math.max(m, h), -Infinity);

  const terrainBlock = (x: number, y: number, z: number): number => {
    let block = 0;
    for (let s = 5; s < 560 && block < 1; s *= 1.17) {
      const ray = y + 1 + rise * s;
      if (ray > top) break;
      block = Math.max(block, (ground(x + dx * s, z + dz * s) - ray) / (1.2 + s * 0.055));
    }
    return block;
  };
  const spireBlock = (x: number, y: number, z: number): number => {
    let block = 0;
    if (Math.hypot(x - ZONES[2].x, z - ZONES[2].z) > ZONES[2].r + 330) return 0;
    for (const sp of spires) {
      const ox = sp.x - x, oz = sp.z - z, along = ox * dx + oz * dz;
      if (along < sp.rad * 0.5 || along > 320) continue;
      const up = (y + rise * along - sp.y0) / sp.hgt;
      if (up > 1.05) continue;
      const soft = 0.8 + along * 0.02, radius = sp.rad * lerp(1.25, 0.72, clamp01(up));
      const side = (radius - Math.abs(ox * dz - oz * dx)) / soft + 0.5;
      block = Math.max(block, Math.min(clamp01(side), clamp01((1 - up) * sp.hgt / soft)));
    }
    return block;
  };
  // Where the ray to the sun crosses the arch's plane, is it inside the ring of rock?
  const facing = arch.n.z * dx - arch.n.x * dz;
  const archBlock = (x: number, y: number, z: number): number => {
    const rx = arch.c.x - x, rz = arch.c.z - z, along = (rx * arch.n.z - rz * arch.n.x) / facing;
    if (along < 0 || along > 400) return 0;
    const px = x + dx * along - arch.c.x, pz = z + dz * along - arch.c.z;
    const across = px * arch.n.x + pz * arch.n.z, up = y + rise * along - arch.c.y;
    const soft = 1 + along * 0.02;
    return clamp01((arch.tube - Math.abs(Math.hypot(across, up) - arch.R)) / soft + 0.5) * sstep(-20, 0, up);
  };
  return (x, y, z) => 1 - clamp01(Math.max(terrainBlock(x, y, z), spireBlock(x, y, z), archBlock(x, y, z)));
}

/** 9-tap separable box blur of a coarse grid. */
function blur(src: Float32Array): Float32Array {
  const pass = (from: Float32Array, di: number, dj: number): Float32Array => {
    const out = new Float32Array(N * N);
    for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) {
      let s = 0;
      for (let t = -4; t <= 4; t++) s += from[clamp(j + dj * t, 0, N - 1) * N + clamp(i + di * t, 0, N - 1)];
      out[k] = s / 9;
    }
    return out;
  };
  return pass(pass(src, 1, 0), 0, 1);
}

export function buildWorldData(): WorldData {
  const route = buildRoute(), { heightAt, dist } = makeHeight(route);
  const pathDistAt = bilinear(dist), H = bakeGrid(heightAt);
  const spires = placeSpires(heightAt, pathDistAt), arch = placeArch(route);
  return {
    n1, n2, half: HALF, cell: CELL, curve: route.curve, L: route.L,
    heightAt, pathDistAt, surroundAt: bilinear(blur(H)), sunAt: makeSun(H, spires, arch),
    keyS: ROUTE.map(([x, z]) => route.nearestS(x, z)),
    arch, spires,
  };
}
