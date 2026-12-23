// Small numeric helpers, a seeded PRNG and 2D gradient noise. No rendering dependencies.

export const TAU = Math.PI * 2;
export const D2R = Math.PI / 180;

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const clamp01 = (v: number): number => clamp(v, 0, 1);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Cubic smoothstep of x between edges a and b. */
export const sstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Quintic smootherstep of v on [0, 1]. */
export const smoother = (v: number): number => {
  const t = clamp01(v);
  return t * t * t * (t * (t * 6 - 15) + 10);
};

/** Eased 0→1 ramp as x goes from a to b. */
export const phase = (a: number, b: number, x: number): number => smoother((x - a) / (b - a));

/** Polynomial smooth minimum with blend radius k. */
export const smin = (a: number, b: number, k: number): number => {
  const h = clamp01(0.5 + 0.5 * (b - a) / k);
  return b + (a - b) * h - k * h * (1 - h);
};

export type Rng = () => number;

/** Mulberry32: a tiny deterministic PRNG returning values in [0, 1). */
export const rng = (seed: number): Rng => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export type Noise2D = (x: number, y: number) => number;

/**
 * Seeded 2D Perlin-style gradient noise, roughly in [-1, 1].
 * It repeats every `period` units, which must be a power of two up to 256.
 */
export function makeNoise(seed: number, period = 256): Noise2D {
  const R = rng(seed), mask = period - 1;
  const p = new Uint8Array(256), perm = new Uint8Array(512);
  const gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    p[i] = i;
    const a = R() * TAU;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  for (let i = 255; i > 0; i--) {
    const j = (R() * (i + 1)) | 0, t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const p0 = perm[xi & mask], p1 = perm[(xi + 1) & mask], Y0 = yi & mask, Y1 = (yi + 1) & mask;
    const a = perm[p0 + Y0], b = perm[p1 + Y0], c = perm[p0 + Y1], d = perm[p1 + Y1];
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const na = gx[a] * xf + gy[a] * yf, nb = gx[b] * (xf - 1) + gy[b] * yf;
    const nc = gx[c] * xf + gy[c] * (yf - 1), nd = gx[d] * (xf - 1) + gy[d] * (yf - 1);
    const x1 = na + (nb - na) * u, x2 = nc + (nd - nc) * u;
    return (x1 + (x2 - x1) * v) * 1.4;
  };
}

/** Fractal Brownian motion: `o` octaves of `n`, normalised by total amplitude. */
export const fbm = (n: Noise2D, x: number, y: number, o: number): number => {
  let s = 0, a = 0.5, f = 1, w = 0;
  for (let i = 0; i < o; i++) {
    s += a * n(x * f + i * 17.31, y * f - i * 9.13);
    w += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / w;
};
