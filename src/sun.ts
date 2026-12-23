// Sunlight, sky fill, and the one real-time shadow map. Terrain shadows are baked, so the map only follows the ship.
import * as THREE from "three";
import { PAD, SUN_DIR } from "./config";

export interface Sun {
  setResolution(texels: number): void;
  /** Aims the shadow map at whatever matters in shot, snapped to whole texels so shadow edges don't crawl. */
  follow(ship: THREE.Vector3, camera: THREE.Vector3): void;
}

/** Half-width of the shadowed area in metres: tight around the ship in flight, wide enough for the whole base at the pad. */
const IN_FLIGHT = 16, AT_PAD = 92;
/** Cameras this close to the pad can see the base, so it needs shadows. */
const BASE_IN_VIEW = 170;

export function createSun(scene: THREE.Scene): Sun {
  const dir = new THREE.Vector3(...SUN_DIR).normalize();
  const light = new THREE.DirectionalLight("#ffdcb4", 3.5), { shadow } = light;
  light.castShadow = true;
  Object.assign(shadow.camera, { near: 1, far: 420 });
  scene.add(light, light.target, new THREE.HemisphereLight("#a8c6dc", "#8d5e42", 0.35));

  const across = new THREE.Vector3().crossVectors(THREE.Object3D.DEFAULT_UP, dir).normalize();
  const upish = new THREE.Vector3().crossVectors(dir, across), centre = new THREE.Vector3(), pad = new THREE.Vector3(PAD.x, PAD.deck, PAD.z);
  let extent = 0;
  const setExtent = (e: number): void => {
    if (e === extent) return;
    extent = e;
    Object.assign(shadow.camera, { left: -e, right: e, top: e, bottom: -e });
    shadow.camera.updateProjectionMatrix();
    const texel = 2 * e / shadow.mapSize.x;
    shadow.bias = -3e-4;
    shadow.normalBias = Math.max(0.035, texel * 0.7);
  };

  return {
    setResolution(texels) {
      if (shadow.mapSize.x === texels) return;
      shadow.mapSize.set(texels, texels);
      shadow.map?.dispose();
      shadow.map = null;
      extent = 0; // recompute the texel-dependent bias
    },
    follow(ship, camera) {
      const atPad = camera.distanceTo(pad) < BASE_IN_VIEW;
      setExtent(atPad ? AT_PAD : IN_FLIGHT);
      // At the pad, lean toward the ship so its shadow stays covered as it leaves and arrives.
      if (atPad) centre.subVectors(ship, pad).setY(0).clampLength(0, 45).add(pad);
      else centre.copy(ship);
      const texel = 2 * extent / shadow.mapSize.x, snap = (axis: THREE.Vector3): number => Math.round(centre.dot(axis) / texel) * texel;
      light.target.position.copy(across).multiplyScalar(snap(across)).addScaledVector(upish, snap(upish)).addScaledVector(dir, centre.dot(dir));
      light.position.copy(light.target.position).addScaledVector(dir, 200);
      light.target.updateMatrixWorld();
    },
  };
}
