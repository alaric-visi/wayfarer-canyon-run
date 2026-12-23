// Geometry helpers shared by the ship and the base.
import * as THREE from "three";
import { XS, type Vec2Tuple } from "./config";

/** A body of revolution along local x from [station, radius] pairs (stations run aft from the nose). */
export function lathe(
  pts: readonly Vec2Tuple[],
  seg = 64,
  phiStart = 0,
  phiLength = Math.PI * 2,
): THREE.LatheGeometry {
  const profile = pts.map(([s, r]) => new THREE.Vector2(Math.max(1e-4, r), XS(s))).reverse();
  const g = new THREE.LatheGeometry(profile, seg, phiStart, phiLength);
  g.rotateZ(-Math.PI / 2);
  return g;
}

/** A box with rounded edges and corners, built by pushing a subdivided cube's vertices out. */
export function roundedBox(w: number, h: number, d: number, segments = 2, radius = 0.1): THREE.BufferGeometry {
  const seg = segments * 2 + 1;
  radius = Math.min(w / 2, h / 2, d / 2, radius);
  const g = new THREE.BoxGeometry(1, 1, 1, seg, seg, seg).toNonIndexed();
  const pos = g.attributes.position.array, nor = g.attributes.normal.array;
  const half = new THREE.Vector3(w, h, d).divideScalar(2).subScalar(radius);
  const p = new THREE.Vector3(), n = new THREE.Vector3(), m = 0.5 / seg;
  for (let i = 0; i < pos.length; i += 3) {
    p.fromArray(pos, i);
    n.copy(p);
    n.x -= Math.sign(n.x) * m;
    n.y -= Math.sign(n.y) * m;
    n.z -= Math.sign(n.z) * m;
    n.normalize();
    pos[i] = half.x * Math.sign(p.x) + n.x * radius;
    pos[i + 1] = half.y * Math.sign(p.y) + n.y * radius;
    pos[i + 2] = half.z * Math.sign(p.z) + n.z * radius;
    nor[i] = n.x;
    nor[i + 1] = n.y;
    nor[i + 2] = n.z;
  }
  g.deleteAttribute("uv");
  return g;
}

export const box = (w: number, h: number, d: number): THREE.BoxGeometry => new THREE.BoxGeometry(w, h, d);
/** An upright cylinder, or a cone when the bottom radius `r2` differs from the top. */
export const tube = (r: number, len: number, seg = 12, r2 = r): THREE.CylinderGeometry => new THREE.CylinderGeometry(r, r2, len, seg);
