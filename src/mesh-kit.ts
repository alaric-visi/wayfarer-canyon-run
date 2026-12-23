// Collects static parts and merges them by material, so added detail does not add draw calls.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Vec3Tuple } from "./config";

export interface Placement {
  at?: Vec3Tuple;
  /** Euler angles in radians. */
  rot?: Vec3Tuple;
  scale?: Vec3Tuple | number;
  /** Whether the part casts a shadow (default true). */
  cast?: boolean;
}

export const std = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.1, ...o });

/** Gives geometries from different builders the same layout, so they can be merged. */
function normalise(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
  const n = g.attributes.position.count;
  if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
  g.clearGroups();
  return g;
}

export class MeshKit {
  readonly #batches = new Map<THREE.Material, { cast: THREE.BufferGeometry[]; plain: THREE.BufferGeometry[] }>();

  /** Adds a part. The geometry is consumed: it is transformed in place and later disposed. */
  add(geo: THREE.BufferGeometry, mat: THREE.Material, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1, cast = true }: Placement = {}): this {
    const s = typeof scale === "number" ? new THREE.Vector3().setScalar(scale) : new THREE.Vector3(...scale);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot));
    normalise(geo).applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), q, s));
    let batch = this.#batches.get(mat);
    if (!batch) this.#batches.set(mat, batch = { cast: [], plain: [] });
    (cast ? batch.cast : batch.plain).push(geo);
    return this;
  }

  /** Merges everything added so far into one mesh per material (two if only some parts cast shadows). */
  build(parent: THREE.Object3D): void {
    for (const [mat, batch] of this.#batches) {
      for (const [parts, casts] of [[batch.cast, true], [batch.plain, false]] as const) {
        if (!parts.length) continue;
        const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
        parts.forEach(p => p.dispose());
        mesh.castShadow = casts;
        mesh.receiveShadow = true;
        parent.add(mesh);
      }
    }
    this.#batches.clear();
  }
}
