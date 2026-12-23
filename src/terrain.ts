// The ground mesh: tiles that are finest where the camera passes and coarse where it never goes.
import * as THREE from "three";
import { WORLD } from "./config";
import { clamp01 } from "./math";
import { bakeAttribute } from "./rock-material";
import type { WorldData } from "./world";

/** Tiles per side of the map. Each spans 28 coarse cells (275 m). */
const TILES = 16, TILE_CELLS = (WORLD.n - 1) / TILES;
/** Subdivision of the coarse 9.8 m grid by distance from the camera path: [within metres, factor]. */
const DETAIL: readonly (readonly [number, number])[] = [[95, 4], [420, 2], [Infinity, 1]];

export interface Tile { x0: number; z0: number; size: number; detail: number }

/** Lays out the tiles, choosing each one's detail from how close the camera ever gets to it. */
export function planTiles(world: WorldData, viewpoints: readonly THREE.Vector3[]): Tile[] {
  const size = TILE_CELLS * world.cell, tiles: Tile[] = [];
  for (let j = 0; j < TILES; j++) for (let i = 0; i < TILES; i++) {
    const x0 = i * size - world.half, z0 = j * size - world.half;
    const outside = (v: number, lo: number): number => Math.max(lo - v, 0, v - lo - size);
    const near = viewpoints.reduce((m, p) => Math.min(m, Math.hypot(outside(p.x, x0), outside(p.z, z0))), Infinity);
    const level = DETAIL.find(([within]) => near <= within);
    tiles.push({ x0, z0, size, detail: level ? level[1] : 1 });
  }
  return tiles;
}

/** The border vertices of an n×n grid, in order around the edge, taking every `stride`th one. */
function rimVertices(n: number, stride = 1): number[] {
  const m = n - 1, side = Array.from({ length: m / stride }, (_, i) => i * stride);
  return [
    ...side,
    ...side.map(j => j * n + m),
    ...side.map(i => m * n + m - i),
    ...side.map(j => (m - j) * n),
  ];
}

const indexCache = new Map<string, THREE.BufferAttribute>();

/**
 * Triangles for an n×n vertex grid followed by its skirt. A larger `stride` skips vertices, so a distant tile is
 * drawn with fewer triangles from the same vertex data. Shared between tiles of the same size.
 */
function tileIndex(n: number, stride: number): THREE.BufferAttribute {
  const key = `${n}/${stride}`;
  let index = indexCache.get(key);
  if (!index) {
    const ids: number[] = [], S = n * n;
    for (let j = 0; j < n - 1; j += stride) for (let i = 0; i < n - 1; i += stride) {
      const a = j * n + i, b = a + stride, c = a + n * stride, d = c + stride;
      ids.push(a, c, b, b, c, d);
    }
    const rim = rimVertices(n, stride);
    rim.forEach((a, q) => {
      const next = (q + 1) % rim.length, b = rim[next];
      ids.push(a, b, S + q * stride, b, S + next * stride, S + q * stride);
    });
    indexCache.set(key, index = new THREE.BufferAttribute(new Uint16Array(ids), 1));
  }
  return index;
}

function tileGeometry(world: WorldData, { x0, z0, size, detail }: Tile): THREE.BufferGeometry {
  const n = TILE_CELLS * detail + 1, step = size / (n - 1), pad = n + 2;
  // One extra row all round gives matching normals along shared edges.
  const h = new Float32Array(pad * pad);
  for (let j = 0; j < pad; j++) for (let i = 0; i < pad; i++) h[j * pad + i] = world.heightAt(x0 + (i - 1) * step, z0 + (j - 1) * step);

  const rim = rimVertices(n), grid = n * n, count = grid + rim.length;
  const pos = new Float32Array(count * 3), nrm = new Int16Array(count * 4);
  // Written element by element: this loop runs a million times, and building small arrays in it is slow.
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    const c = (j + 1) * pad + i + 1, nx = h[c - 1] - h[c + 1], ny = 2 * step, nz = h[c - pad] - h[c + pad];
    const unit = 32767 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    pos[k * 3] = x0 + i * step;
    pos[k * 3 + 1] = h[c];
    pos[k * 3 + 2] = z0 + j * step;
    nrm[k * 4] = nx * unit;
    nrm[k * 4 + 1] = ny * unit;
    nrm[k * 4 + 2] = nz * unit;
  }
  // The skirt hangs down from the rim and hides cracks between tiles of different detail.
  rim.forEach((r, q) => {
    pos.set([pos[r * 3], pos[r * 3 + 1] - 14, pos[r * 3 + 2]], (grid + q) * 3);
    nrm.set(nrm.subarray(r * 4, r * 4 + 4), (grid + q) * 4);
  });

  // Shadow edges are soft, so half resolution is enough for them on the finest tiles.
  const every = detail >= 4 ? 2 : 1, ns = (n - 1) / every + 1, sun = new Float32Array(ns * ns);
  for (let j = 0, q = 0; j < ns; j++) for (let i = 0; i < ns; i++, q++) {
    const k = (j * n + i) * every;
    sun[q] = world.sunAt(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
  }
  const sunAt = (i: number, j: number): number => {
    const i0 = Math.floor(i / every), j0 = Math.floor(j / every), i1 = Math.ceil(i / every), j1 = Math.ceil(j / every);
    return (sun[j0 * ns + i0] + sun[j0 * ns + i1] + sun[j1 * ns + i0] + sun[j1 * ns + i1]) / 4;
  };

  const bake = bakeAttribute(count, i => {
    const k = i < grid ? i : rim[i - grid], gi = k % n, gj = (k - gi) / n, c = (gj + 1) * pad + gi + 1;
    const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
    const hollow = (h[c - 1] + h[c + 1] + h[c - pad] + h[c + pad]) / 4 - y;
    const sheltered = 0.55 * clamp01((world.surroundAt(x, z) - y) / 48) + 0.3 * clamp01(hollow / step * 1.6);
    return { sun: sunAt(gi, gj), sky: 1 - Math.min(0.8, sheltered), stone: 0 };
  });

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 4, true));
  g.setAttribute("aBake", bake);
  g.setIndex(tileIndex(n, 1));
  g.computeBoundingSphere();
  return g;
}

export interface Terrain {
  group: THREE.Group;
  /** Thins out far tiles. `reach` scales the distances (lower on slow machines). */
  update(camera: THREE.Vector3, reach: number): void;
}

/** Beyond these distances (metres) a tile drops to a half and a quarter of its resolution. */
const THIN_AT = [300, 750] as const;

export function buildTerrain(world: WorldData, tiles: readonly Tile[], material: THREE.Material): Terrain {
  const group = new THREE.Group();
  const placed = tiles.map(tile => {
    const mesh = new THREE.Mesh(tileGeometry(world, tile), material);
    mesh.receiveShadow = true;
    group.add(mesh);
    return { mesh, n: TILE_CELLS * tile.detail + 1, detail: tile.detail, stride: 1, sphere: mesh.geometry.boundingSphere ?? new THREE.Sphere() };
  });
  return {
    group,
    update(camera, reach) {
      for (const tile of placed) {
        const dist = camera.distanceTo(tile.sphere.center) - tile.sphere.radius;
        const stride = Math.min(tile.detail, dist > THIN_AT[1] * reach ? 4 : dist > THIN_AT[0] * reach ? 2 : 1);
        if (stride === tile.stride) continue;
        tile.stride = stride;
        tile.mesh.geometry.setIndex(tileIndex(tile.n, stride));
      }
    },
  };
}
