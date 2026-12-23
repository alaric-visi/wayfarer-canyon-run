// Free-standing rock: the spires in the open valley and the natural arch.
import * as THREE from "three";
import { clamp01, fbm, sstep, TAU } from "./math";
import { bakeAttribute } from "./rock-material";
import type { Arch, Spire, WorldData } from "./world";

/** Finishes a displaced rock geometry: normals, baked light and mesh. Positions are already in world space. */
function rockMesh(world: WorldData, g: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  g.deleteAttribute("uv");
  g.computeVertexNormals();
  const p = g.attributes.position, n = g.attributes.normal;
  g.setAttribute("aBake", bakeAttribute(p.count, i => {
    const above = p.getY(i) - world.heightAt(p.getX(i), p.getZ(i));
    return { sun: 1, sky: (0.45 + 0.55 * clamp01(above / 22)) * (n.getY(i) < 0 ? 1 + 0.45 * n.getY(i) : 1), stone: 1 };
  }));
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  return mesh;
}

/** Copies the first column of a wrapped grid over its duplicate last column, so the seam shades smoothly. */
function weldSeam(g: THREE.BufferGeometry, rows: number, cols: number): void {
  const n = g.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let r = 0; r < rows; r++) {
    const i = r * cols, j = i + cols - 1;
    a.fromBufferAttribute(n, i).add(b.fromBufferAttribute(n, j)).normalize();
    n.setXYZ(i, a.x, a.y, a.z);
    n.setXYZ(j, a.x, a.y, a.z);
  }
}

function spireGeometry({ n1, n2 }: WorldData, sp: Spire): THREE.BufferGeometry {
  const around = 40, up = 46;
  const g = new THREE.CylinderGeometry(sp.rad * 0.72, sp.rad * 1.25, sp.hgt, around, up, true), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), ang = Math.atan2(z, x), y = p.getY(i) + sp.hgt / 2, top = y / sp.hgt;
    const cx = Math.cos(ang) * 1.4 + sp.x * 0.013, cz = Math.sin(ang) * 1.4 + sp.z * 0.013;
    const layer = Math.sin(y * 0.62 + 2.2 * n1(sp.x, y * 0.05));
    let k = 1 + 0.24 * fbm(n1, cx, y / 24 + cz, 4) + 0.05 * sstep(-0.3, 0.3, layer);
    k -= 0.09 * (1 - Math.min(1, Math.abs(n2(cx * 2.1, cz * 2.1 + y * 0.012)) * 4)); // vertical joints
    k *= 1 + 0.35 * (1 - sstep(0, 0.13, top)); // apron of fallen rock
    const cap = sstep(0.93, 1, top);
    p.setXYZ(i, sp.x + x * k * (1 - cap * 0.97), sp.y0 + y - (1 - cap) * 0.02 * sp.hgt, sp.z + z * k * (1 - cap * 0.97));
  }
  return g;
}

/** A half ring whose legs flare and run on down into the ground on both sides. */
function archGeometry({ n1, n2 }: WorldData, arch: Arch): THREE.BufferGeometry {
  const along = 150, around = 30, leg = 46, total = Math.PI * arch.R + 2 * leg;
  const g = new THREE.PlaneGeometry(1, 1, around, along), p = g.attributes.position;
  const out = new THREE.Vector3(), depth = new THREE.Vector3(-arch.n.z, 0, arch.n.x), v = new THREE.Vector3();
  for (let r = 0, i = 0; r <= along; r++) for (let c = 0; c <= around; c++, i++) {
    const s = r / along * total - leg, a = Math.min(Math.PI, Math.max(0, s / arch.R));
    const past = s < 0 ? -s : Math.max(0, s - Math.PI * arch.R);
    out.copy(arch.n).multiplyScalar(Math.cos(a)).setY(Math.sin(a));
    const phi = c / around * TAU, co = Math.cos(phi), si = Math.sin(phi);
    const foot = 1 - Math.sin(a), nx = co * 1.1 + a * 5, ny = si * 1.1;
    let rad = arch.tube * (0.78 + 0.75 * foot * foot);
    rad += 6.5 * fbm(n2, nx, ny + a * 1.7, 4) + 1.3 * Math.sin((arch.c.y + out.y * arch.R) * 0.55 + 2 * n1(nx, ny));
    v.copy(arch.c).addScaledVector(out, arch.R + co * rad).addScaledVector(depth, si * rad * 1.15);
    p.setXYZ(i, v.x, v.y - past, v.z);
  }
  return g;
}

export function buildLandmarks(world: WorldData, material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  for (const sp of world.spires) {
    const mesh = rockMesh(world, spireGeometry(world, sp), material);
    weldSeam(mesh.geometry, 47, 41);
    group.add(mesh);
  }
  const arch = rockMesh(world, archGeometry(world, world.arch), material);
  weldSeam(arch.geometry, 151, 31);
  group.add(arch);
  return group;
}
