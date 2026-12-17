// The landing pad, its buildings and the dust the lift vents kick up.
import * as THREE from "three";
import { LANDED_H, PAD } from "./config";
import type { Flight, FlightState } from "./flight";
import { rng, sstep } from "./math";

/** Pad markings painted to a canvas: concrete speckle, rings, a chase light track and the pad number. */
function padTexture(): THREE.CanvasTexture {
  const S = 1024, c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d");
  if (!g) throw new Error("2D canvas is unavailable");
  const R = rng(5), cx = S / 2;
  g.fillStyle = "#55585d";
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    const v = (70 + R() * 40) | 0;
    g.fillStyle = `rgba(${v},${v},${v + 4},.35)`;
    g.fillRect(R() * S, R() * S, 2, 2);
  }
  const ring = (r: number, w: number, col: string, dash: number[] = []): void => {
    g.beginPath();
    g.setLineDash(dash);
    g.lineWidth = w;
    g.strokeStyle = col;
    g.arc(cx, cx, r, 0, Math.PI * 2);
    g.stroke();
  };
  g.strokeStyle = "rgba(25,27,31,.55)";
  g.lineWidth = 3;
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 150, cx + Math.sin(a) * 150);
    g.lineTo(cx + Math.cos(a) * 505, cx + Math.sin(a) * 505);
    g.stroke();
  }
  ring(150, 3, "rgba(25,27,31,.55)");
  ring(330, 3, "rgba(25,27,31,.55)");
  ring(480, 16, "#e2a33a", [38, 26]);
  ring(440, 6, "#23a092");
  ring(250, 14, "#e8e4da");
  ring(205, 5, "#e8e4da");
  g.setLineDash([]);
  g.strokeStyle = "#e8e4da";
  g.lineWidth = 10;
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 270, cx + Math.sin(a) * 270);
    g.lineTo(cx + Math.cos(a) * 330, cx + Math.sin(a) * 330);
    g.stroke();
  }
  g.fillStyle = "#e8e4da";
  g.font = "700 110px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("07", cx, cx - 380);
  g.save();
  g.translate(cx, cx + 380);
  g.rotate(Math.PI);
  g.fillText("07", 0, 0);
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const DUST_VS = /* glsl */ `
attribute float aAlpha;
varying float vA;
uniform float uSize;
uniform float uScale;
void main(){
  vA = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize * uScale / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const DUST_FS = /* glsl */ `
uniform vec3 uCol;
uniform float uOp;
varying float vA;
void main(){
  float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(uCol, a * vA * uOp);
  #include <colorspace_fragment>
}`;

export interface Base {
  /** `pointScale` converts world size to pixels at unit distance for the dust sprites. */
  update(clock: number, st: FlightState, pointScale: number): void;
}

export function buildBase(scene: THREE.Scene, flight: Flight): Base {
  const g = new THREE.Group();
  g.position.set(PAD.x, PAD.ground, PAD.z);
  g.rotation.y = Math.atan2(-flight.f0.z, flight.f0.x);
  scene.add(g);
  const std = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.05, ...o });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], x: number, y: number, z: number): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const deckH = PAD.deck - PAD.ground;

  add(new THREE.CircleGeometry(50, 64), std("#a08e7b", { roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 0, 0.06, 0).rotation.x = -Math.PI / 2;
  const sideMat = std("#6b6e73", { roughness: 0.7 });
  const topMat = new THREE.MeshStandardMaterial({ map: padTexture(), roughness: 0.85, metalness: 0 });
  add(new THREE.CylinderGeometry(PAD.r, PAD.r + 0.8, deckH + 0.2, 72), [sideMat, topMat, sideMat], 0, (deckH + 0.2) / 2 - 0.2, 0);

  // Edge lights, chasing round the deck.
  const LAMPS = 36;
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.2, 0.7), new THREE.MeshBasicMaterial({ color: "#ffffff" }), LAMPS);
  const m4 = new THREE.Matrix4(), amber = new THREE.Color("#ffae3d"), tc = new THREE.Color();
  for (let i = 0; i < LAMPS; i++) {
    const a = i / LAMPS * Math.PI * 2;
    lamps.setMatrixAt(i, m4.makeTranslation(Math.cos(a) * (PAD.r - 0.9), deckH + 0.1, Math.sin(a) * (PAD.r - 0.9)));
    lamps.setColorAt(i, amber);
  }
  g.add(lamps);

  // Hangar (local x runs along the departure line, local z to its right)
  const wall = std("#a49c90"), roofM = std("#7d8288", { roughness: 0.6, metalness: 0.3 });
  add(new THREE.BoxGeometry(32, 9, 18), wall, 0, 4.5, 64);
  const roof = add(new THREE.CylinderGeometry(9, 9, 32, 28, 1, false, 0, Math.PI), roofM, 0, 9, 64);
  roof.rotation.z = Math.PI / 2;
  roof.scale.x = 0.5;
  add(new THREE.BoxGeometry(20, 7.5, 0.3), std("#2c3036"), 0, 3.75, 54.9);
  add(new THREE.BoxGeometry(28, 0.7, 0.2), std("#2a2a2a", { emissive: "#ffcf8f", emissiveIntensity: 0.9 }), 0, 8.1, 54.95);
  // Fuel tanks
  for (let k = 0; k < 3; k++) {
    const t = add(new THREE.CylinderGeometry(2.2, 2.2, 10, 24), std("#dcd6ca", { roughness: 0.5 }), -24 - k * 5.4, 2.3, 62);
    t.rotation.x = Math.PI / 2;
    add(new THREE.CylinderGeometry(2.23, 2.23, 0.7, 24), std("#23a092"), -24 - k * 5.4, 2.3, 62).rotation.x = Math.PI / 2;
  }
  // Comms mast with dish and beacon
  add(new THREE.CylinderGeometry(0.35, 0.6, 32, 10), std("#b7bcc2", { metalness: 0.6, roughness: 0.4 }), 24, 16, 50);
  const dish = add(new THREE.SphereGeometry(2.4, 20, 10, 0, Math.PI * 2, 0, Math.PI / 3), std("#e6e2da", { side: THREE.DoubleSide }), 24, 27, 50);
  dish.rotation.z = 1.1;
  const beaconMat = new THREE.MeshBasicMaterial({ color: "#ff3b2f" });
  add(new THREE.SphereGeometry(0.45, 12, 8), beaconMat, 24, 32.3, 50);
  // Floodlight poles
  for (const [x, z] of [[30, 30], [-30, 30], [30, -30], [-30, -30]]) {
    add(new THREE.CylinderGeometry(0.18, 0.25, 12, 8), std("#8d9298"), x, 6, z);
    add(new THREE.BoxGeometry(1.4, 0.5, 0.9), std("#2b2f35", { emissive: "#fff1d6", emissiveIntensity: 0.6 }), x * 0.97, 12, z * 0.97);
  }

  // Dust kicked up by the lift vents
  const ND = 220, R = rng(3), dpos = new Float32Array(ND * 3), dal = new Float32Array(ND);
  const seeds: [angle: number, speed: number, phase: number, weight: number][] = [];
  for (let i = 0; i < ND; i++) seeds.push([R() * Math.PI * 2, 0.6 + R() * 0.8, R(), 0.5 + R() * 0.5]);
  const dgeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(dpos, 3), alphaAttr = new THREE.BufferAttribute(dal, 1);
  dgeo.setAttribute("position", posAttr);
  dgeo.setAttribute("aAlpha", alphaAttr);
  const dustMat = new THREE.ShaderMaterial({
    vertexShader: DUST_VS,
    fragmentShader: DUST_FS,
    transparent: true,
    depthWrite: false,
    uniforms: { uCol: { value: new THREE.Color("#cfa883") }, uOp: { value: 0 }, uSize: { value: 9 }, uScale: { value: 500 } },
  });
  const dust = new THREE.Points(dgeo, dustMat);
  dust.frustumCulled = false;
  g.add(dust);

  function update(clock: number, st: FlightState, pointScale: number): void {
    for (let i = 0; i < LAMPS; i++) {
      const ph = ((clock * 0.9 - i / LAMPS) % 1 + 1) % 1;
      lamps.setColorAt(i, tc.copy(amber).multiplyScalar(0.18 + 0.82 * Math.max(0, 1 - ph * 7)));
    }
    if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
    beaconMat.color.setRGB(clock % 2 < 0.3 ? 1 : 0.15, 0.05, 0.03);

    const alt = st.pos.y - PAD.deck - LANDED_H;
    const k = st.c.hover * (1 - sstep(4, 26, alt)) * (1 - sstep(10, 30, Math.hypot(st.pos.x - PAD.x, st.pos.z - PAD.z)));
    dust.visible = k > 0.01;
    if (!dust.visible) return;
    dustMat.uniforms.uOp.value = 0.55 * k;
    dustMat.uniforms.uScale.value = pointScale;
    for (let i = 0; i < ND; i++) {
      const [ang, sp, ph, w] = seeds[i], age = (clock * sp * 0.3 + ph) % 1, r = 3 + age * 46;
      dpos[i * 3] = Math.cos(ang) * r;
      dpos[i * 3 + 1] = deckH + 0.6 + age * 5;
      dpos[i * 3 + 2] = Math.sin(ang) * r;
      dal[i] = Math.sin(Math.PI * age) * w;
    }
    posAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  }

  return { update };
}
