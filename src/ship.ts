// The ship: an original swing-wing courier with VTOL vents, twin nacelles and retracting gear.
import * as THREE from "three";
import { BELLY, GEAR, HULL, NAC, WINGP, XS, type Vec2Tuple } from "./config";
import { createExhaust, exhaustGeometry } from "./effects";
import type { ShipControls } from "./flight";
import { box, lathe, roundedBox, tube } from "./geometry";
import { clamp01, D2R, TAU } from "./math";
import { MeshKit, std } from "./mesh-kit";
import { paintedTexture, weathered } from "./surface";

export interface Ship {
  root: THREE.Group;
  update(c: ShipControls, time: number): void;
}

const SIDES = [-1, 1] as const;
type Animate = (c: ShipControls, time: number) => void;

function shipMaterials(detail: THREE.Texture) {
  // Painted trim sits on top of the hull it shares a surface with.
  const decal = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const paint = (color: string, roughness: number, o: THREE.MeshStandardMaterialParameters = {}, grime = 0.55) =>
    weathered(std(color, { roughness, ...o }), detail, { scale: 0.21, grime, panels: [1.55, 0.62] });
  const lamp = (color: string): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color });
  return {
    hull: paint("#ebe7de", 0.42),
    hullTop: paint("#ebe7de", 0.42, decal),
    panel: paint("#56616c", 0.5, { metalness: 0.25 }),
    belly: paint("#56616c", 0.55, decal, 0.75),
    teal: paint("#1f9c8e", 0.4, decal, 0.35),
    amber: paint("#e29f36", 0.5, decal, 0.35),
    dark: std("#22272d", { roughness: 0.55, metalness: 0.3 }),
    glass: std("#0c161f", { roughness: 0.04, metalness: 0.75 }),
    steel: weathered(std("#b7bcc2", { roughness: 0.32, metalness: 0.85 }), detail, { scale: 0.6, grime: 0.4 }),
    nozzle: weathered(std("#5a5650", { roughness: 0.4, metalness: 0.85, side: THREE.DoubleSide }), detail, { scale: 0.5, grime: 0.85 }),
    port: lamp("#ff4a3d"), star: lamp("#46ff86"), strobe: lamp("#ffffff"), nozzleGlow: lamp("#a6ecff"), nozzleCore: lamp("#ffffff"), vent: lamp("#ffd49a"),
    landing: lamp("#fff2d8"),
    marking: std("#ffffff", {
      roughness: 0.5, transparent: true, ...decal, polygonOffsetFactor: -4,
      map: paintedTexture(512, 192, g => {
        g.fillStyle = "#22272d";
        g.font = "800 150px system-ui, sans-serif";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText("WF·07", 256, 104);
      }),
    }),
  };
}
type Materials = ReturnType<typeof shipMaterials>;

/** A flat plate from an outline in the x/z plane, with a small bevel. */
function slab(outline: readonly Vec2Tuple[], thick: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z))),
    { depth: thick, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(Math.PI / 2);
  g.translate(0, thick / 2, 0);
  return g;
}
const ALONG_X = [0, 0, Math.PI / 2] as const;

/** A flattened lifting body, pale above and slate below, with its canopy, spine and small fittings. */
function buildFuselage(kit: MeshKit, M: Materials): void {
  const body = [1, HULL.sy, HULL.sz] as const, trim = { scale: body, cast: false };
  const prof: Vec2Tuple[] = [
    [0, 0], [0.15, 0.3], [0.6, 0.62], [1.3, 0.92], [2.3, 1.2], [3.6, 1.42], [5, 1.55], [6.5, 1.6],
    [12, 1.6], [14.5, 1.52], [16.5, 1.32], [18, 1.02], [18.9, 0.78], [19.15, 0.5], [19.15, 0],
  ];
  kit.add(lathe(prof, 72), M.hull, { scale: body })
    .add(lathe(prof.filter(([s]) => s >= 1.3 && s <= 18.9).map(([s, r]): Vec2Tuple => [s, r + 0.012]), 72, 0.5, Math.PI - 1), M.belly, trim)
    .add(lathe([[-0.005, 0], [0.15, 0.31], [0.6, 0.63]], 48), M.dark, trim)
    .add(lathe([[0.66, 0.655], [0.74, 0.7]], 48), M.amber, trim);
  for (const [from, to, mat] of [[7, 7.4, M.teal], [7.52, 7.6, M.amber], [15.6, 15.72, M.teal]] as const) {
    const r = to > 15 ? 1.45 : 1.622;
    kit.add(lathe([[from, r], [to, to > 15 ? 1.435 : r]], 72), mat, trim);
  }
  kit.add(tube(0.018, 1.5, 6), M.steel, { at: [XS(-0.6), 0, 0], rot: ALONG_X })
    .add(new THREE.SphereGeometry(0.26, 18, 12), M.glass, { at: [XS(2.3), -0.98, 0] })
    .add(tube(0.3, 0.12, 18), M.dark, { at: [XS(2.3), -0.86, 0] });

  // Canopy with frame hoops and a sill.
  kit.add(new THREE.SphereGeometry(1, 48, 20, 0, TAU, 0, Math.PI / 2), M.glass, { at: [XS(3.95), 0.74, 0], scale: [2.35, 0.78, 0.92], cast: false });
  for (const [s, k] of [[2.55, 0.8], [3.2, 0.99], [4.7, 0.96]]) {
    kit.add(new THREE.TorusGeometry(1, 0.03, 6, 40, Math.PI), M.dark, { at: [XS(s), 0.74, 0], rot: [0, Math.PI / 2, 0], scale: [0.93 * k, 0.79 * k, 1], cast: false });
  }
  kit.add(new THREE.TorusGeometry(1, 0.028, 6, 64), M.dark, { at: [XS(3.95), 0.755, 0], rot: [Math.PI / 2, 0, 0], scale: [2.37, 0.94, 1], cast: false });

  // Dorsal spine: louvres, conduits, blade antennas.
  kit.add(roundedBox(7.5, 0.7, 1.1, 2, 0.2), M.panel, { at: [XS(10.3), 1.2, 0] });
  for (let i = 0; i < 9; i++) kit.add(box(0.14, 0.03, 0.7), M.dark, { at: [XS(8.6 + i * 0.3), 1.557, 0], cast: false });
  for (const z of [-0.62, 0.62]) kit.add(tube(0.045, 6.4, 8), M.steel, { at: [XS(10.4), 1.3, z], rot: ALONG_X, cast: false });
  kit.add(tube(0.025, 0.9, 8, 0.04), M.steel, { at: [XS(12.6), 1.95, 0] })
    .add(box(0.55, 0.38, 0.03), M.dark, { at: [XS(6.6), 1.44, 0], rot: [0, 0, -0.25] })
    .add(new THREE.SphereGeometry(0.2, 14, 8), M.hull, { at: [XS(13.5), 1.5, 0], scale: [1.6, 0.8, 1] });

  for (const side of SIDES) {
    // Thruster ports, a cheek intake and a service step on each flank.
    for (const s of [2.05, 2.3, 16.6, 16.85]) {
      const r = s < 5 ? 1.12 : 1.3;
      kit.add(tube(0.07, 0.06, 12), M.dark, { at: [XS(s), 0.12, side * r * HULL.sz], rot: [Math.PI / 2, 0, 0], cast: false });
    }
    kit.add(roundedBox(1.5, 0.34, 0.3, 2, 0.12), M.panel, { at: [XS(6.1), -0.28, side * 1.72] })
      .add(box(0.05, 0.22, 0.2), M.dark, { at: [XS(5.34), -0.28, side * 1.73], cast: false })
      .add(box(0.9, 0.05, 0.05), M.steel, { at: [XS(4.1), -0.55, side * 1.5], cast: false });
  }
  // Keel conduits and hatches.
  for (const z of [-0.45, 0.45]) kit.add(tube(0.05, 5.2, 8), M.steel, { at: [XS(9.2), BELLY - 0.02, z], rot: ALONG_X, cast: false });
  kit.add(roundedBox(2.2, 0.12, 0.8, 1, 0.05), M.panel, { at: [XS(12.9), BELLY - 0.02, 0], cast: false });
}

/** Fixed wing gloves, plus outer panels on pivots that sweep between 16° and 55°. */
function buildWings(kit: MeshKit, root: THREE.Group, M: Materials): Animate {
  const glove: Vec2Tuple[] = [[5, 1.05], [8.2, 2.35], [9.6, 3.25], [13.2, 3.25], [14.4, 1.4], [10, 0.9]];
  const outline: Vec2Tuple[] = [[0.6, -0.5], [0.6, 0], [-1.3, 7], [-2.3, 7.18], [-2.95, 7], [-3.6, 0], [-3.6, -0.5]];
  const pivots = SIDES.map(side => {
    kit.add(slab(glove.map(([s, z]): Vec2Tuple => [XS(s), side * z]), 0.5), M.hull, { at: [0, WINGP.y, 0] })
      .add(tube(0.34, 0.6, 24), M.panel, { at: [XS(WINGP.s) - 0.4, WINGP.y, side * (WINGP.z - 0.1)] })
      .add(tube(0.12, 0.64, 12), M.steel, { at: [XS(WINGP.s) - 0.4, WINGP.y, side * (WINGP.z - 0.1)], cast: false });

    const wing = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, side * z))), { depth: 1, bevelEnabled: false, curveSegments: 2 });
    wing.rotateX(Math.PI / 2);
    // Taper from 0.22 m thick at the root to 0.11 m at the tip.
    const pos = wing.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, (pos.getY(i) + 0.5) * (0.22 - 0.11 * clamp01(Math.abs(pos.getZ(i)) / 7)));
    wing.computeVertexNormals();
    const own = new MeshKit().add(wing, M.hull)
      .add(box(2, 0.012, 0.42), M.teal, { at: [-2.03, 0.071, side * 5.85], cast: false })
      .add(box(1.2, 0.012, 0.16), M.amber, { at: [-1.6, 0.095, side * 3.2], cast: false })
      .add(box(1.5, 0.09, 0.09), M.panel, { at: [-2.3, 0, side * 7.14] })
      .add(new THREE.SphereGeometry(0.09, 10, 8), side < 0 ? M.port : M.star, { at: [-1.55, 0, side * 7.2], cast: false });
    // Flap gaps on both faces, and the actuator fairings beneath.
    for (const [z0, z1] of [[0.9, 3.0], [3.2, 5.4]]) {
      const mid = (z0 + z1) / 2, x = -2.92 + 0.093 * mid, len = z1 - z0;
      for (const y of SIDES) own.add(box(0.03, 0.006, len), M.dark, { at: [x + 0.12, y * (0.112 - 0.0079 * mid), side * mid], rot: [y * side * 0.008, side * 0.093, 0], cast: false });
      own.add(roundedBox(1.1, 0.14, 0.12, 1, 0.05), M.panel, { at: [x + 0.1, -0.13, side * mid] });
    }
    const pivot = new THREE.Group();
    pivot.position.set(XS(WINGP.s), WINGP.y, side * WINGP.z);
    own.build(pivot);
    root.add(pivot);
    return { pivot, side };
  });
  return c => pivots.forEach(({ pivot, side }) => { pivot.rotation.y = -side * c.sweep * D2R; });
}

/** Twin engines on pylons, with spinning fans, exhaust petals and canted fins. */
function buildNacelles(kit: MeshKit, root: THREE.Group, M: Materials, detail: THREE.Texture): Animate {
  const prof: Vec2Tuple[] = [[11.75, 0.5], [11.95, 0.72], [12.35, 0.83], [13, 0.85], [18.4, 0.85], [19.2, 0.79], [19.5, 0.74]];
  const flame = createExhaust("#e4f7ff", "#2f7dff", 7, detail), flameGeo = exhaustGeometry(0.6), fans: THREE.Group[] = [];
  for (const side of SIDES) {
    const y = NAC.y, z = side * NAC.z, on = { at: [0, y, z] as const, cast: false };
    kit.add(lathe(prof, 48), M.panel, { at: [0, y, z] })
      .add(lathe(prof.slice(1, -1).map(([s, r]): Vec2Tuple => [s, r + 0.012]), 48, Math.PI + 0.5, Math.PI - 1), M.hullTop, on)
      .add(new THREE.TorusGeometry(0.6, 0.1, 12, 40), M.steel, { at: [XS(11.82), y, z], rot: [0, Math.PI / 2, 0], cast: false })
      .add(lathe([[12.3, 0.62], [11.85, 0.6]], 32), M.dark, on)
      .add(new THREE.CircleGeometry(0.62, 32), M.dark, { at: [XS(12.45), y, z], rot: [0, Math.PI / 2, 0], cast: false })
      .add(lathe([[19.4, 0.72], [19.6, 0.79], [20.05, 0.82], [20.05, 0.62], [19.75, 0.55]], 40), M.nozzle, { at: [0, y, z] })
      .add(new THREE.CircleGeometry(0.56, 32), M.nozzleGlow, { at: [XS(19.8), y, z], rot: [0, -Math.PI / 2, 0], cast: false })
      .add(new THREE.RingGeometry(0.17, 0.4, 32), M.nozzleCore, { at: [XS(19.82), y, z], rot: [0, -Math.PI / 2, 0], cast: false })
      .add(new THREE.ConeGeometry(0.17, 0.5, 20), M.nozzle, { at: [XS(20.05), y, z], rot: [0, 0, Math.PI / 2], cast: false });
    // Flame-holder spokes in front of the glow.
    for (let k = 0; k < 8; k++) kit.add(box(0.03, 0.42, 0.035), M.nozzle, { at: [XS(19.86), y + Math.cos(k / 8 * TAU) * 0.34, z + Math.sin(k / 8 * TAU) * 0.34], rot: [k / 8 * TAU, 0, 0], cast: false });
    for (const s of [13.4, 13.52, 17.6]) kit.add(lathe([[s, 0.868], [s + 0.05, 0.868]], 48), M.dark, on);
    for (let k = 0; k < 18; k++) {
      const a = k / 18 * TAU;
      kit.add(box(0.62, 0.035, 0.24), M.nozzle, { at: [XS(20.15), y + Math.cos(a) * 0.79, z + Math.sin(a) * 0.79], rot: [a, 0, 0.06] });
    }
    for (let k = 0; k < 6; k++) kit.add(box(0.34, 0.05, 0.05), M.dark, { at: [XS(14.4 + k * 0.42), y - 0.1, z + side * 0.86], cast: false });

    const fan = new THREE.Group(), blades = new MeshKit().add(new THREE.ConeGeometry(0.17, 0.42, 20), M.steel, { at: [0.12, 0, 0], rot: [0, 0, -Math.PI / 2], cast: false });
    for (let k = 0; k < 16; k++) {
      const a = k / 16 * TAU;
      blades.add(box(0.03, 0.44, 0.13), M.steel, { at: [0, Math.cos(a) * 0.36, Math.sin(a) * 0.36], rot: [a, 0.7, 0], cast: false });
    }
    blades.build(fan);
    fan.position.set(XS(12.2), y, z);
    root.add(fan);
    fans.push(fan);

    const plume = new THREE.Mesh(flameGeo, flame.material);
    plume.position.set(XS(20.2), y, z);
    root.add(plume);

    // Pylon, then the fin.
    kit.add(roundedBox(5.2, 0.45, 1, 1, 0.08), M.panel, { at: [XS(15.4), y + 0.05, side * 1.62] })
      .add(tube(0.06, 4.6, 8), M.steel, { at: [XS(15.3), y + 0.33, side * 1.5], rot: ALONG_X, cast: false });
    const fin = new MeshKit(), plate = (shape: readonly Vec2Tuple[], thick: number): THREE.BufferGeometry => {
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(shape.map(([s, h]) => new THREE.Vector2(XS(s), h))), { depth: thick, bevelEnabled: false });
      return g.translate(0, 0, -thick / 2);
    };
    fin.add(plate([[15.7, 0], [18.7, 0], [19.55, 2.1], [18.45, 2.1]], 0.14), M.hull)
      .add(plate([[17.98, 1.75], [19.42, 1.75], [19.57, 2.115], [18.44, 2.115]], 0.16), M.teal, { cast: false })
      .add(plate([[18.62, 0.35], [18.66, 0.35], [19.17, 1.6], [19.13, 1.6]], 0.15), M.dark, { cast: false })
      .add(new THREE.SphereGeometry(0.08, 10, 8), M.strobe, { at: [XS(19.2), 2.16, 0], cast: false });
    for (const face of SIDES) fin.add(new THREE.PlaneGeometry(1.5, 0.56), M.marking, { at: [XS(17.75), 0.62, face * 0.078], rot: [0, face < 0 ? Math.PI : 0, 0], cast: false });
    const finRoot = new THREE.Group();
    finRoot.position.set(0, y + NAC.r - 0.12, z);
    finRoot.rotation.x = side * 0.32;
    fin.build(finRoot);
    root.add(finRoot);
  }
  const cold = new THREE.Color("#20262d"), rim = new THREE.Color("#3f8dff").multiplyScalar(2.2), core = new THREE.Color("#bfe9ff").multiplyScalar(4);
  return (c, time) => {
    M.nozzleGlow.color.copy(cold).lerp(rim, c.glow * c.glow);
    M.nozzleCore.color.copy(cold).lerp(core, c.glow * c.glow);
    flame.set(c.thrust * (0.94 + 0.06 * Math.sin(time * 47)), 0.4 + 6.2 * c.thrust, time);
    for (const f of fans) f.rotation.x = time * 21;
  };
}

/** Belly lift vents for vertical take-off and landing. */
function buildVents(root: THREE.Group, M: Materials, detail: THREE.Texture): Animate {
  const jet = createExhaust("#fff0cf", "#ff8a33", 4, detail), geo = exhaustGeometry(0.32), kit = new MeshKit();
  for (const [s, z, y] of [[3.4, 0, -1.15], [10.2, -1, -1.1], [10.2, 1, -1.1], [17, 0, -1.04]]) {
    kit.add(new THREE.CircleGeometry(0.3, 24), M.vent, { at: [XS(s), y - 0.05, z], rot: [Math.PI / 2, 0, 0], cast: false })
      .add(new THREE.TorusGeometry(0.33, 0.045, 8, 28), M.nozzle, { at: [XS(s), y - 0.05, z], rot: [Math.PI / 2, 0, 0], cast: false });
    const m = new THREE.Mesh(geo, jet.material);
    m.rotation.z = Math.PI / 2;
    m.position.set(XS(s), y - 0.05, z);
    root.add(m);
  }
  kit.build(root);
  const cold = new THREE.Color("#3a3430"), hot = new THREE.Color("#ffd49a").multiplyScalar(4);
  return (c, time) => {
    M.vent.color.copy(cold).lerp(hot, c.hover);
    jet.set(c.hover * (0.9 + 0.1 * Math.sin(time * 61)), 0.3 + 4.4 * c.hover, time);
  };
}

/** Struts with telescoping pistons, scissor links and bay doors. */
function buildGear(root: THREE.Group, M: Materials): Animate {
  const legs = GEAR.legs.map(({ s, z, y }) => {
    const base = new THREE.Group(), piston = new THREE.Group();
    base.position.set(XS(s), y, z);
    base.add(piston);
    root.add(base);
    new MeshKit().add(box(1, 0.02, 0.9), M.dark, { at: [0, -0.006, 0], cast: false })
      .add(tube(0.19, 1.1, 18), M.steel, { at: [0, 0.58, 0] }).build(base);
    new MeshKit().add(tube(0.12, 1.6, 16), M.steel, { at: [0, 0.85, 0] })
      .add(tube(0.15, 0.1, 16), M.dark, { at: [0, 0.42, 0] })
      .add(tube(GEAR.padR, 0.1, 28, GEAR.padR * 1.1), M.dark, { at: [0, 0.05, 0] })
      .add(tube(0.03, 0.95, 8), M.steel, { at: [0.2, 0.62, 0], rot: [0, 0, 0.14] })
      .add(box(0.3, 0.06, 0.16), M.panel, { at: [0.12, 0.32, 0], rot: [0, 0, 0.5] })
      .add(new THREE.SphereGeometry(0.08, 10, 8), M.landing, { at: [0.2, 0.86, 0], cast: false }).build(piston);
    const doors = SIDES.map(sd => {
      const hinge = new THREE.Group();
      hinge.position.set(0, -0.012, sd * 0.45);
      new MeshKit().add(box(0.96, 0.035, 0.44), M.panel, { at: [0, -0.018, -sd * 0.22] }).build(hinge);
      base.add(hinge);
      return { hinge, sd };
    });
    // Legs mounted higher than the belly extend further so all pads meet the ground together.
    return { piston, doors, extra: (y - BELLY) / GEAR.stroke };
  });
  return c => {
    const open = Math.min(1, c.stroke / 0.25);
    M.landing.color.setRGB(1, 0.93, 0.8).multiplyScalar(0.1 + 7 * clamp01(c.stroke / GEAR.stroke));
    for (const leg of legs) {
      leg.piston.position.y = -c.stroke * (1 + leg.extra);
      for (const d of leg.doors) d.hinge.rotation.x = -d.sd * Math.PI / 2 * open;
    }
  };
}

export function buildShip(detail: THREE.Texture): Ship {
  const root = new THREE.Group(), kit = new MeshKit(), M = shipMaterials(detail);
  buildFuselage(kit, M);
  const systems = [buildWings(kit, root, M), buildNacelles(kit, root, M, detail), buildVents(root, M, detail), buildGear(root, M)];
  kit.build(root);
  for (const lamp of [M.port, M.star]) lamp.color.multiplyScalar(4);
  return {
    root,
    update(c, time) {
      for (const animate of systems) animate(c, time);
      // Double-flash anti-collision strobe.
      const flash = time % 1.4 < 0.07 || (time + 1.15) % 1.4 < 0.07;
      M.strobe.color.setScalar(flash ? 9 : 0.08);
    },
  };
}
