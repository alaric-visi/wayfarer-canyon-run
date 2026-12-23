// One tiling texture that supplies fine detail to the rock, sand, water, clouds and ship.
import * as THREE from "three";
import { clamp01, makeNoise, rng, sstep } from "./math";

const SIZE = 512;

interface Cells { /** Distance to the nearest joint between blocks. */ edge: number; /** Each block's own tilted face, -1…1. */ face: number }

/** Tileable cellular noise on a `count`×`count` jittered grid, for rock that breaks into angular blocks. */
function makeCells(seed: number, count: number): (u: number, v: number) => Cells {
  const R = rng(seed), pts = Array.from({ length: count * count }, () => ({ x: R(), y: R(), tx: R() * 2 - 1, ty: R() * 2 - 1, h: R() * 2 - 1 }));
  return (u, v) => {
    const x = u * count, y = v * count, xi = Math.floor(x), yi = Math.floor(y);
    let d1 = 9, d2 = 9, face = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const p = pts[((yi + j + count) % count) * count + (xi + i + count) % count];
      const dx = xi + i + p.x - x, dy = yi + j + p.y - y, d = dx * dx + dy * dy;
      if (d < d1) { d2 = d1; d1 = d; face = p.h * 0.5 + dx * p.tx + dy * p.ty; } else if (d < d2) d2 = d;
    }
    return { edge: Math.sqrt(d2) - Math.sqrt(d1), face };
  };
}

interface Relief { mounds: Float32Array; joints: Float32Array; faces: Float32Array }

/** Tileable relief: rough mounds, joints between blocks (0 in the joint) and the blocks' chiselled faces. */
function reliefFields(): Relief {
  const n = SIZE * SIZE, out: Relief = { mounds: new Float32Array(n), joints: new Float32Array(n), faces: new Float32Array(n) };
  const octaves = [8, 16, 32, 64, 128].map((f, i) => ({ f, a: 0.55 ** i, n: makeNoise(41 + i, f) }));
  const total = octaves.reduce((s, o) => s + o.a, 0);
  const large = makeCells(5, 9), small = makeCells(6, 23), warp = makeNoise(73, 16), weathering = makeNoise(74, 8);
  for (let y = 0, k = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, k++) {
    const u = x / SIZE, v = y / SIZE;
    let s = 0;
    for (const o of octaves) s += o.a * o.n(u * o.f, v * o.f);
    out.mounds[k] = clamp01(0.5 + 0.95 * s / total);
    const w = 0.016 * warp(u * 16, v * 16), a = large(u + w + 1, v - w + 1), b = small(u - w + 1, v + w + 1);
    // Joints are deep in some places and worn away in others, so no net pattern shows.
    const deep = sstep(-0.25, 0.4, weathering(u * 8, v * 8));
    out.joints[k] = (1 - 0.75 * deep * (1 - sstep(0, 0.09, a.edge))) * (1 - 0.4 * (1 - deep) * (1 - sstep(0, 0.12, b.edge)));
    out.faces[k] = a.face + 0.4 * b.face;
  }
  return out;
}

/** Channels: R mounds, G joints (0 in the joint), BA surface slope as a tangent-space normal's xy. */
export function createDetailTexture(anisotropy: number): THREE.DataTexture {
  const { mounds, joints, faces } = reliefFields(), px = new Uint8Array(SIZE * SIZE * 4), M = SIZE - 1;
  const height = (x: number, y: number): number => {
    const k = (y & M) * SIZE + (x & M);
    return mounds[k] * 4.6 + joints[k] * 1.5 + faces[k] * 2.6;
  };
  for (let y = 0, k = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, k++) {
    const nx = height(x - 1, y) - height(x + 1, y), ny = height(x, y - 1) - height(x, y + 1), l = Math.hypot(nx, ny, 1);
    px[k * 4] = mounds[k] * 255;
    px[k * 4 + 1] = joints[k] * 255;
    px[k * 4 + 2] = (nx / l * 0.5 + 0.5) * 255;
    px[k * 4 + 3] = (ny / l * 0.5 + 0.5) * 255;
  }
  const t = new THREE.DataTexture(px, SIZE, SIZE);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}
