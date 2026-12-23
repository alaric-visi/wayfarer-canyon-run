// Pad 07: the landing deck, its buildings and vehicles, and the dust the lift vents kick up.
import * as THREE from "three";
import { glf } from "./atmosphere";
import { LANDED_H, PAD, type Vec2Tuple } from "./config";
import type { Flight, FlightState } from "./flight";
import { box, roundedBox, tube } from "./geometry";
import { rng, sstep, TAU } from "./math";
import { MeshKit, std } from "./mesh-kit";
import { paintedTexture, weathered } from "./surface";

export interface Base {
  /** `pointScale` converts world size to pixels at unit distance for the dust sprites. */
  update(clock: number, st: FlightState, pointScale: number): void;
}

const DECK_H = PAD.deck - PAD.ground;

function baseMaterials(detail: THREE.Texture) {
  const worn = (color: string, grime = 0.7, o: THREE.MeshStandardMaterialParameters = {}, panels?: Vec2Tuple, scale = 0.09) =>
    weathered(std(color, { roughness: 0.8, metalness: 0.05, ...o }), detail, { scale, grime, panels });
  const glow = (color: string, power: number): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) });
  return {
    concrete: worn("#a89a88", 0.6, { roughness: 0.95 }, [6, 6], 0.05),
    road: worn("#6f6a64", 0.6, { roughness: 0.95 }, undefined, 0.05),
    wall: worn("#b3aa9c", 0.85, {}, [4, 3]),
    roof: worn("#7d8288", 0.7, { roughness: 0.55, metalness: 0.35 }, [2, 9]),
    deckSide: worn("#6b6e73", 0.8, { roughness: 0.7 }, [3, 5]),
    steel: worn("#a9aeb4", 0.55, { roughness: 0.4, metalness: 0.65 }),
    dark: worn("#2b2f35", 0.4, { roughness: 0.6, metalness: 0.3 }),
    white: worn("#e2dccf", 0.7, { roughness: 0.5 }, [3, 2]),
    teal: worn("#23a092", 0.7, { roughness: 0.55 }, [2.4, 5]),
    amber: worn("#d8952f", 0.75, { roughness: 0.55 }, [2.4, 5]),
    rust: worn("#a4533a", 0.8, { roughness: 0.6 }, [2.4, 5]),
    slate: worn("#4e5a66", 0.7, { roughness: 0.6 }, [2.4, 5]),
    glass: std("#101c26", { roughness: 0.06, metalness: 0.7 }),
    warm: glow("#ffcf8f", 3.2),
    cool: glow("#cfe9ff", 2.4),
    flood: glow("#fff1d6", 2.6),
    window: glow("#ffc27a", 1.3),
    sign: std("#ffffff", {
      transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2,
      map: paintedTexture(256, 256, g => {
        g.fillStyle = "#e9e3d6";
        g.font = "800 190px system-ui, sans-serif";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText("07", 128, 138);
      }),
    }),
  };
}
type Materials = ReturnType<typeof baseMaterials>;

/** Pad markings: concrete slabs, wear, rings, a chase light track and the pad number. Drawn on a 1024 grid at double size. */
function padTexture(): THREE.CanvasTexture {
  const S = 1024, cx = S / 2;
  return paintedTexture(S * 2, S * 2, g => {
    const R = rng(5);
    g.scale(2, 2);
    g.fillStyle = "#55585d";
    g.fillRect(0, 0, S, S);
    const ring = (r: number, w: number, col: string, dash: number[] = []): void => {
      g.beginPath();
      g.setLineDash(dash);
      g.lineWidth = w;
      g.strokeStyle = col;
      g.arc(cx, cx, r, 0, TAU);
      g.stroke();
    };
    const spoke = (a: number, from: number, to: number): void => {
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * from, cx + Math.sin(a) * from);
      g.lineTo(cx + Math.cos(a) * to, cx + Math.sin(a) * to);
      g.stroke();
    };
    // Slabs poured at different times have slightly different greys.
    const rings = [0, 150, 240, 330, 420, 512];
    for (let r = 1; r < rings.length; r++) for (let k = 0; k < 24; k++) {
      const a = k / 24 * TAU, v = (72 + R() * 26) | 0;
      g.beginPath();
      g.arc(cx, cx, rings[r], a, a + TAU / 24);
      g.arc(cx, cx, rings[r - 1], a + TAU / 24, a, true);
      g.fillStyle = `rgba(${v},${v},${v + 5},.55)`;
      g.fill();
    }
    for (let i = 0; i < 26000; i++) {
      const v = (58 + R() * 66) | 0;
      g.fillStyle = `rgba(${v},${v},${v + 4},.3)`;
      g.fillRect(R() * S, R() * S, 0.6 + R() * 1.6, 0.6 + R() * 1.6);
    }
    const joint = "rgba(22,24,28,.7)";
    g.strokeStyle = joint;
    g.lineWidth = 1.6;
    for (let k = 0; k < 24; k++) spoke(k / 24 * TAU, 150, 508);
    for (const r of rings.slice(1, -1)) ring(r, 1.6, joint);
    ring(480, 16, "#e2a33a", [38, 26]);
    ring(440, 6, "#23a092");
    ring(250, 14, "#e8e4da");
    ring(205, 5, "#e8e4da");
    g.setLineDash([]);
    g.strokeStyle = "#e8e4da";
    g.lineWidth = 10;
    for (let k = 0; k < 4; k++) spoke(k * Math.PI / 2 + Math.PI / 4, 270, 330);
    g.fillStyle = "#e8e4da";
    g.font = "700 110px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const flip of [0, Math.PI]) {
      g.save();
      g.translate(cx, cx);
      g.rotate(flip);
      g.fillText("07", 0, -380);
      g.restore();
    }
    // Scorching where the lift jets land, then scuffs and oil on top of the paint.
    const blot = (x: number, y: number, r: number, alpha: number): void => {
      const s = g.createRadialGradient(x, y, 0, x, y, r);
      s.addColorStop(0, `rgba(14,12,12,${alpha})`);
      s.addColorStop(1, "rgba(14,12,12,0)");
      g.fillStyle = s;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    blot(cx, cx, 215, 0.62);
    for (const [x, y] of [[100, 0], [0, -15], [0, 15], [-105, 0]]) blot(cx + x, cx + y, 62, 0.55);
    for (let i = 0; i < 70; i++) blot(cx + (R() - 0.5) * 900, cx + (R() - 0.5) * 900, 5 + 26 * R() ** 2, 0.3 * R());
    g.lineCap = "round";
    for (let i = 0; i < 46; i++) {
      const a = R() * TAU, r = 90 + R() * 380, len = 0.06 + R() * 0.3;
      g.beginPath();
      g.lineWidth = 1 + R() * 3;
      g.strokeStyle = `rgba(16,16,18,${0.08 + 0.2 * R()})`;
      g.arc(cx + (R() - 0.5) * 60, cx + (R() - 0.5) * 60, r, a, a + len);
      g.stroke();
    }
  });
}

function buildDeck(kit: MeshKit, group: THREE.Group, M: Materials): void {
  kit.add(tube(52, 0.24, 72), M.concrete, { cast: false })
    .add(box(16, 0.2, 24), M.concrete, { at: [0, 0.03, 60], cast: false })
    .add(box(6, 0.2, 40), M.road, { at: [-48, 0.02, 22], rot: [0, 0.5, 0], cast: false })
    .add(tube(PAD.r, DECK_H + 0.18, 72, PAD.r + 0.8), M.deckSide, { at: [0, DECK_H / 2 - 0.1, 0] });
  // A guide line from the hangar to the ramp, and the ramp itself.
  kit.add(box(0.35, 0.02, 16), M.amber, { at: [0, 0.14, 46], cast: false }).add(box(7, 0.25, 6.2), M.deckSide, { at: [0, 0.66, 36.6], rot: [0.225, 0, 0] });
  // Utility boxes, cable runs and steps around the rim.
  for (let k = 0; k < 12; k++) {
    const a = (k + 0.5) / 12 * TAU, x = Math.cos(a), z = Math.sin(a);
    kit.add(roundedBox(1.5, 0.9, 0.9, 1, 0.08), k % 3 ? M.steel : M.amber, { at: [x * (PAD.r + 1.7), 0.5, z * (PAD.r + 1.7)], rot: [0, -a + Math.PI / 2, 0] });
  }
  kit.add(new THREE.TorusGeometry(PAD.r + 1.15, 0.12, 6, 96), M.dark, { at: [0, 0.24, 0], rot: [Math.PI / 2, 0, 0], cast: false })
    .add(new THREE.TorusGeometry(PAD.r - 0.35, 0.09, 6, 96), M.steel, { at: [0, DECK_H + 0.04, 0], rot: [Math.PI / 2, 0, 0], cast: false });
  const top = new THREE.Mesh(new THREE.CircleGeometry(PAD.r, 72), std("#ffffff", { map: padTexture(), roughness: 0.82, metalness: 0 }));
  top.rotation.x = -Math.PI / 2;
  top.position.y = DECK_H;
  top.receiveShadow = true;
  group.add(top);
}

/** An open hangar with ribs, a lit interior and doors slid back. Local x runs along the departure line, z to its right. */
function buildHangar(kit: MeshKit, M: Materials): void {
  const w = 32, d = 18, h = 9, z0 = 55, zc = z0 + d / 2;
  kit.add(box(0.5, h, d), M.wall, { at: [-w / 2, h / 2, zc] }).add(box(0.5, h, d), M.wall, { at: [w / 2, h / 2, zc] })
    .add(box(w, h, 0.5), M.wall, { at: [0, h / 2, z0 + d] })
    .add(box(w, 0.24, d), M.concrete, { at: [0, 0.02, zc], cast: false })
    .add(box(w, 1.5, 0.5), M.wall, { at: [0, h - 0.75, z0] });
  // Low vaulted roof, with end walls to match.
  const vault = (r: number, len: number, open: boolean): THREE.BufferGeometry =>
    new THREE.CylinderGeometry(r, r, len, 28, 1, open, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 0.5, 1);
  kit.add(vault(d / 2 + 0.35, w + 0.9, false), M.roof, { at: [0, h, zc] });
  for (let i = 0; i <= 8; i++) {
    const x = -w / 2 + i * w / 8;
    kit.add(vault(d / 2 + 0.55, 0.32, true), M.steel, { at: [x, h, zc] }).add(box(0.42, h, 0.32), M.steel, { at: [x, h / 2, z0 + d + 0.35] });
  }
  for (const side of [-1, 1]) {
    // Sliding door leaves, their rail lamps and the numbered sign.
    for (const [k, x] of [12.7, 11.2].entries()) kit.add(box(6, 7.4, 0.25), k ? M.slate : M.teal, { at: [side * x, 3.7, z0 - 0.35 - k * 0.32] });
    for (let k = 0; k < 5; k++) kit.add(box(0.25, 2.2, 1.6), M.steel, { at: [side * (w / 2 + 0.3), 2 + (k % 2) * 3.2, zc - 6 + k * 3] });
    kit.add(roundedBox(2.6, 1.5, 2.2, 1, 0.12), M.steel, { at: [side * 9, h + 3.6, zc + 3] }).add(tube(0.55, 1.4, 16), M.dark, { at: [side * 4, h + 4.9, zc] });
    kit.add(new THREE.PlaneGeometry(4.6, 4.6), M.sign, { at: [side * 12.7, 4, z0 - 0.49], rot: [0, Math.PI, 0], cast: false });
  }
  kit.add(box(28, 0.3, 0.2), M.warm, { at: [0, 8.35, z0 - 0.32], cast: false }).add(box(20, 0.35, 0.6), M.steel, { at: [0, 7.6, z0 - 0.5] });
  for (const x of [-9, -3, 3, 9]) kit.add(box(0.35, 0.15, 13), M.cool, { at: [x, 8.6, zc], cast: false });
  // Inside: racks, crates, an engine on a stand.
  const R = rng(12), stock = [M.amber, M.teal, M.rust, M.slate, M.white];
  for (let i = 0; i < 26; i++) {
    const s = 0.8 + R() * 1.3;
    kit.add(box(s * 1.3, s, s), stock[(R() * 5) | 0], { at: [-14 + R() * 28, s / 2 + 0.1 + (R() < 0.3 ? 1.4 : 0), z0 + d - 2 - R() * 3], rot: [0, R() * 0.5, 0], cast: false });
  }
  kit.add(tube(0.85, 5, 28), M.steel, { at: [6, 1.9, zc], rot: [0, 0, Math.PI / 2], cast: false }).add(box(3.2, 1, 1.2), M.amber, { at: [6, 0.6, zc], cast: false });
}

function buildTower(kit: MeshKit, M: Materials): void {
  const x = -40, z = 42;
  kit.add(roundedBox(6.4, 15, 6.4, 1, 0.3), M.wall, { at: [x, 7.5, z] })
    .add(roundedBox(9.5, 4, 8.5, 1, 0.2), M.wall, { at: [x - 1, 2, z + 5] })
    .add(tube(5.6, 0.5, 8), M.steel, { at: [x, 15.2, z] })
    .add(tube(5, 2.9, 8, 4.3), M.glass, { at: [x, 16.9, z] })
    .add(tube(4.4, 0.6, 8, 5.3), M.roof, { at: [x, 18.6, z] })
    .add(tube(0.1, 6, 6), M.steel, { at: [x + 1, 21.8, z] }).add(tube(0.06, 4.4, 6), M.steel, { at: [x - 1.4, 21, z + 1] })
    .add(tube(4.6, 0.14, 8), M.window, { at: [x, 15.62, z], cast: false });
  for (let k = 0; k < 8; k++) {
    const a = (k + 0.5) / 8 * TAU;
    kit.add(box(0.16, 3.1, 0.16), M.dark, { at: [x + Math.sin(a) * 4.75, 16.9, z + Math.cos(a) * 4.75], cast: false });
  }
  kit.add(new THREE.TorusGeometry(5.5, 0.05, 5, 8), M.steel, { at: [x, 16.1, z], rot: [Math.PI / 2, 0, Math.PI / 8], cast: false });
  for (let k = 0; k < 4; k++) for (const face of [0, 1]) {
    kit.add(box(face ? 0.1 : 1.7, 0.7, face ? 1.7 : 0.1), k === 2 && face ? M.glass : M.window, { at: [x + (face ? 3.22 : 0), 3 + k * 3, z - (face ? 0 : 3.22)], cast: false });
  }
}

/** Shipping containers, tanks, pipes, blast walls and parked vehicles. */
function buildYard(kit: MeshKit, M: Materials): void {
  const colours = [M.teal, M.amber, M.rust, M.slate, M.white];
  const stacks: [x: number, z: number, level: number, colour: number, turn: number][] = [
    [40, 34, 0, 0, 0.1], [40.3, 37, 0, 2, 0.1], [40, 34.3, 1, 3, 0.16], [47.5, 35, 0, 1, 0.1], [47.6, 38, 0, 4, 0.12],
    [56, 22, 0, 3, 1.4], [59, 22.5, 0, 0, 1.4], [56.3, 22, 1, 1, 1.36], [40.3, 40.1, 0, 4, 0.1], [47.6, 38, 1, 2, 0.05],
  ];
  for (const [x, z, level, colour, turn] of stacks) {
    kit.add(box(6.4, 2.6, 2.5), colours[colour], { at: [x, 1.35 + level * 2.65, z], rot: [0, turn, 0] });
    for (const end of [-1, 1]) kit.add(box(0.12, 2.64, 2.56), M.steel, { at: [x + Math.cos(turn) * end * 3.2, 1.35 + level * 2.65, z - Math.sin(turn) * end * 3.2], rot: [0, turn, 0], cast: false });
  }
  // Fuel tanks on cradles, joined by pipework.
  for (let k = 0; k < 3; k++) {
    const x = -24 - k * 5.4;
    kit.add(new THREE.CapsuleGeometry(2.2, 8, 8, 28), M.white, { at: [x, 2.9, 62], rot: [Math.PI / 2, 0, 0] });
    for (const z of [58.6, 65.4]) kit.add(tube(2.26, 0.5, 28), M.teal, { at: [x, 2.9, z], rot: [Math.PI / 2, 0, 0], cast: false }).add(box(3.6, 1.6, 0.6), M.steel, { at: [x, 0.8, z] });
    kit.add(tube(0.16, 2.2, 10), M.steel, { at: [x, 1.4, 56.6] }).add(new THREE.TorusGeometry(0.4, 0.06, 6, 16), M.rust, { at: [x, 2.1, 56.3], cast: false });
  }
  kit.add(tube(0.18, 16, 10), M.steel, { at: [-29.4, 0.5, 56.6], rot: [0, 0, Math.PI / 2] }).add(tube(0.18, 19, 10), M.steel, { at: [-24, 0.4, 47], rot: [Math.PI / 2, 0, 0.12] });
  // Blast deflectors behind the ship.
  for (let k = -3; k <= 3; k++) {
    const a = Math.PI + k * 0.17, x = Math.cos(a) * 47, z = Math.sin(a) * 47;
    kit.add(box(0.4, 4.4, 7.6), M.concrete, { at: [x, 1.9, z], rot: [0, -a, -0.32] }).add(box(2, 0.3, 0.3), M.steel, { at: [x - 1, 1.2, z], rot: [0, -a, 0.7] });
    kit.add(box(0.44, 0.5, 7.6), M.amber, { at: [x - 0.72, 3.9, z], rot: [0, -a, -0.32], cast: false });
  }
  const buggy = (x: number, z: number, turn: number, body: THREE.Material, tank: boolean): void => {
    const at = (lx: number, y: number, lz: number): [number, number, number] => [x + lx * Math.cos(turn) + lz * Math.sin(turn), y, z - lx * Math.sin(turn) + lz * Math.cos(turn)];
    const rot = [0, turn, 0] as const, long = tank ? 6.6 : 3.8;
    kit.add(roundedBox(long, 0.7, 2, 1, 0.12), body, { at: at(0, 0.95, 0), rot }).add(roundedBox(1.5, 1.1, 1.8, 1, 0.2), M.glass, { at: at(long / 2 - 0.9, 1.75, 0), rot })
      .add(box(0.1, 0.18, 1.5), M.flood, { at: at(long / 2 + 0.02, 1, 0), rot, cast: false });
    if (tank) kit.add(new THREE.CapsuleGeometry(0.95, 2.8, 6, 20), M.white, { at: at(-1, 2.1, 0), rot: [0, turn, Math.PI / 2] });
    for (const wx of tank ? [-2.4, -1.2, 2.2] : [-1.2, 1.2]) for (const wz of [-1, 1]) kit.add(tube(0.48, 0.36, 18), M.dark, { at: at(wx, 0.5, wz), rot: [Math.PI / 2, 0, -turn] });
  };
  buggy(-15, 45, 0.5, M.amber, false);
  buggy(15.5, 43, 2.6, M.teal, true);
  buggy(-46, 28, 1.1, M.white, false);
  // Drums and pallets.
  const R = rng(19);
  for (let i = 0; i < 24; i++) kit.add(tube(0.42, 1.15, 14), colours[(R() * 4) | 0], { at: [27 + R() * 5, 0.68, 40 + R() * 4], rot: [0, R() * 3, 0] });
}

/** Mast, floodlights and a wind sock. Returns the parts that move. */
function buildMasts(kit: MeshKit, group: THREE.Group, M: Materials): { dish: THREE.Group; sock: THREE.Group; beacon: THREE.MeshBasicMaterial } {
  kit.add(tube(0.35, 32, 10, 0.6), M.steel, { at: [24, 16, 50] });
  for (let k = 0; k < 7; k++) kit.add(box(1.8 - k * 0.15, 0.08, 0.08), M.steel, { at: [24, 4 + k * 4, 50], rot: [0, k, 0], cast: false });
  for (const a of [0, 1, 2]) kit.add(tube(0.03, 34.5, 4), M.dark, { at: [24 + Math.cos(a * 2.1) * 6, 15, 50 + Math.sin(a * 2.1) * 6], rot: [Math.sin(a * 2.1) * -0.38, 0, Math.cos(a * 2.1) * 0.38], cast: false });
  const beacon = new THREE.MeshBasicMaterial({ color: "#ff3b2f" });
  kit.add(new THREE.SphereGeometry(0.45, 12, 8), beacon, { at: [24, 32.3, 50], cast: false });

  const dish = new THREE.Group(), dishKit = new MeshKit();
  dishKit.add(new THREE.SphereGeometry(2.4, 24, 10, 0, TAU, 0, Math.PI / 3), std("#e6e2da", { side: THREE.DoubleSide, roughness: 0.6 }), { rot: [0, 0, 1.1] })
    .add(tube(0.05, 2.2, 6), M.steel, { at: [1, 0.5, 0], rot: [0, 0, 1.1] }).build(dish);
  dish.position.set(24, 27, 50);
  group.add(dish);

  for (const [x, z] of [[30, 30], [-30, 30], [30, -30], [-30, -30]]) {
    const turn = Math.atan2(x, z);
    kit.add(tube(0.18, 12, 10, 0.25), M.steel, { at: [x, 6, z] }).add(tube(0.6, 0.8, 12), M.concrete, { at: [x, 0.4, z] }).add(box(3, 0.16, 0.16), M.steel, { at: [x, 12, z], rot: [0, turn, 0] });
    for (const off of [-1.05, 0, 1.05]) {
      const at = [x + Math.cos(turn) * off - Math.sin(turn) * 0.3, 11.9, z - Math.sin(turn) * off - Math.cos(turn) * 0.3] as const;
      kit.add(box(0.8, 0.5, 0.4), M.dark, { at, rot: [0.5, turn, 0] }).add(box(0.66, 0.38, 0.05), M.flood, { at: [at[0] - Math.sin(turn) * 0.2, 11.78, at[2] - Math.cos(turn) * 0.2], rot: [0.5, turn, 0], cast: false });
    }
  }

  const sock = new THREE.Group(), cloth = new MeshKit();
  kit.add(tube(0.08, 7, 8), M.steel, { at: [-22, 3.5, -44] });
  for (let k = 0; k < 5; k++) cloth.add(new THREE.CylinderGeometry(0.42 - k * 0.055, 0.42 - (k + 1) * 0.055, 0.7, 14, 1, true), k % 2 ? M.white : M.rust, { at: [0.45 + k * 0.68, -k * k * 0.03, 0], rot: [0, 0, Math.PI / 2 - k * 0.06] });
  cloth.build(sock);
  sock.position.set(-22, 6.8, -44);
  group.add(sock);
  return { dish, sock, beacon };
}

/** Amber lamps chasing round the deck. */
function buildEdgeLights(group: THREE.Group): (clock: number) => void {
  const LAMPS = 36, amber = new THREE.Color("#ffae3d"), tint = new THREE.Color(), m = new THREE.Matrix4();
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.2, 0.7), new THREE.MeshBasicMaterial({ color: "#ffffff" }), LAMPS);
  for (let i = 0; i < LAMPS; i++) {
    const a = i / LAMPS * TAU;
    lamps.setMatrixAt(i, m.makeTranslation(Math.cos(a) * (PAD.r - 0.9), DECK_H + 0.1, Math.sin(a) * (PAD.r - 0.9)));
    lamps.setColorAt(i, amber);
  }
  group.add(lamps);
  return clock => {
    for (let i = 0; i < LAMPS; i++) {
      const ph = ((clock * 0.9 - i / LAMPS) % 1 + 1) % 1;
      lamps.setColorAt(i, tint.copy(amber).multiplyScalar(0.25 + 5 * Math.max(0, 1 - ph * 7)));
    }
    if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
  };
}

/** Dust rolling outward from under the lift vents, moved entirely by the vertex shader. */
function buildDust(group: THREE.Group, detail: THREE.Texture): Base["update"] {
  const COUNT = 420, R = rng(3), seeds = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) seeds.set([R() * TAU, 0.6 + R() * 0.8, R(), 0.5 + R() * 0.5], i * 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
  geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
  const uniforms = { uDetail: { value: detail }, uOp: { value: 0 }, uScale: { value: 500 }, uTime: { value: 0 } };
  const dust = new THREE.Points(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uScale, uTime; varying vec4 vP;
      void main() {
        float age = fract(uTime * aSeed.y * 0.3 + aSeed.z), a = aSeed.x + 0.25 * sin(age * 4.0 + aSeed.x * 9.0), r = 3.0 + age * 46.0;
        vec4 mv = modelViewMatrix * vec4(cos(a) * r, ${glf(DECK_H + 0.5)} + age * age * 8.0 * aSeed.w, sin(a) * r, 1.0);
        vP = vec4(sin(3.1416 * age) * aSeed.w, aSeed.xz, age);
        gl_PointSize = min((4.0 + 10.0 * age) * uScale / -mv.z, 420.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uDetail; uniform float uOp; varying vec4 vP;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float puff = texture2D(uDetail, q * 0.32 + vP.yz * 3.7 + vP.w * 0.12).r;
        float a = smoothstep(0.5, 0.05, length(q)) * smoothstep(0.28, 0.72, puff) * vP.x * uOp;
        gl_FragColor = vec4(mix(vec3(0.42, 0.27, 0.17), vec3(0.86, 0.62, 0.42), puff - q.y * 0.6), a);
        #include <colorspace_fragment>
      }`,
  }));
  dust.frustumCulled = false;
  group.add(dust);
  return (clock, st, pointScale) => {
    const alt = st.pos.y - PAD.deck - LANDED_H;
    const k = st.c.hover * (1 - sstep(4, 26, alt)) * (1 - sstep(10, 30, Math.hypot(st.pos.x - PAD.x, st.pos.z - PAD.z)));
    dust.visible = k > 0.01;
    uniforms.uOp.value = 0.5 * k;
    uniforms.uScale.value = pointScale;
    uniforms.uTime.value = clock;
  };
}

export function buildBase(scene: THREE.Scene, flight: Flight, detail: THREE.Texture): Base {
  const group = new THREE.Group(), kit = new MeshKit(), M = baseMaterials(detail);
  group.position.set(PAD.x, PAD.ground, PAD.z);
  group.rotation.y = Math.atan2(-flight.f0.z, flight.f0.x);
  scene.add(group);

  buildDeck(kit, group, M);
  buildHangar(kit, M);
  buildTower(kit, M);
  buildYard(kit, M);
  const { dish, sock, beacon } = buildMasts(kit, group, M);
  kit.build(group);
  const chaseLights = buildEdgeLights(group), dust = buildDust(group, detail);

  return {
    update(clock, st, pointScale) {
      chaseLights(clock);
      dust(clock, st, pointScale);
      beacon.color.setRGB(clock % 2 < 0.3 ? 9 : 0.15, 0.05, 0.03);
      dish.rotation.y = clock * 0.35;
      sock.rotation.y = 0.9 + 0.18 * Math.sin(clock * 0.9) + 0.07 * Math.sin(clock * 2.7);
      sock.rotation.z = -0.12 + 0.05 * Math.sin(clock * 3.1);
    },
  };
}
