// The ship: an original swing-wing courier with VTOL vents, twin nacelles and retracting gear.
import * as THREE from "three";
import { BELLY, GEAR, HULL, NAC, WINGP, XS, type Vec2Tuple } from "./config";
import type { ShipControls } from "./flight";
import { lathe, roundedBox } from "./geometry";
import { clamp01, D2R } from "./math";

export interface Ship {
  root: THREE.Group;
  update(c: ShipControls, time: number): void;
}

type BasicMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

export function buildShip(): Ship {
  const std = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.1, ...o });
  const DS = THREE.DoubleSide;
  // Painted trim sits on top of the hull it shares a surface with.
  const decal = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const M = {
    hull: std("#ebe7de", { roughness: 0.42 }),
    hullTop: std("#ebe7de", { roughness: 0.42, ...decal }),
    panel: std("#56616c", { roughness: 0.55 }),
    belly: std("#56616c", { roughness: 0.55, ...decal }),
    teal: std("#23a092", { roughness: 0.4, ...decal }),
    amber: std("#e29f36", { roughness: 0.5, ...decal }),
    dark: std("#272c33", { roughness: 0.55 }),
    glass: std("#0f1a24", { roughness: 0.05, metalness: 0.6 }),
    steel: std("#b7bcc2", { roughness: 0.32, metalness: 0.8 }),
    nozzle: std("#4b5058", { roughness: 0.38, metalness: 0.75, side: DS }),
    glow: new THREE.MeshBasicMaterial({ color: "#a6ecff" }),
    plume: new THREE.MeshBasicMaterial({ color: "#5cb8ff", transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: DS }),
    vent: new THREE.MeshBasicMaterial({ color: "#ffd49a" }),
    jet: new THREE.MeshBasicMaterial({ color: "#ffbf70", transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: DS }),
    port: new THREE.MeshBasicMaterial({ color: "#ff4a3d" }),
    star: new THREE.MeshBasicMaterial({ color: "#46ff86" }),
    strobe: new THREE.MeshBasicMaterial({ color: "#ffffff" }),
  };
  const root = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = root, cast = true): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Fuselage: a flattened lifting body, pale above and slate below.
  const prof: Vec2Tuple[] = [
    [0, 0], [0.15, 0.3], [0.6, 0.62], [1.3, 0.92], [2.3, 1.2], [3.6, 1.42], [5, 1.55], [6.5, 1.6],
    [12, 1.6], [14.5, 1.52], [16.5, 1.32], [18, 1.02], [18.9, 0.78], [19.15, 0.5], [19.15, 0],
  ];
  const body = new THREE.Group();
  body.scale.set(1, HULL.sy, HULL.sz);
  root.add(body);
  add(lathe(prof, 72), M.hull, body);
  add(lathe(prof.filter(([s]) => s >= 1.3 && s <= 18.9).map(([s, r]): Vec2Tuple => [s, r + 0.012]), 72, 0.5, Math.PI - 1), M.belly, body, false);
  add(lathe([[-0.005, 0], [0.15, 0.31], [0.6, 0.63]], 48), M.dark, body, false);
  add(lathe([[7, 1.622], [7.4, 1.622]], 72), M.teal, body, false);
  add(lathe([[7.52, 1.622], [7.6, 1.622]], 72), M.amber, body, false);

  // Canopy with two frame hoops.
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2), M.glass);
  canopy.scale.set(2.35, 0.78, 0.92);
  canopy.position.set(XS(3.95), 0.74, 0);
  root.add(canopy);
  for (const [s, k] of [[3.2, 0.99], [4.7, 0.96]]) {
    const hoop = add(new THREE.TorusGeometry(1, 0.03, 6, 40, Math.PI), M.dark, root, false);
    hoop.rotation.y = Math.PI / 2;
    hoop.scale.set(1, 0.79 * k, 0.93 * k);
    hoop.position.set(XS(s), 0.74, 0);
  }

  // Dorsal spine with vents and an antenna.
  add(roundedBox(7.5, 0.7, 1.1, 2, 0.2), M.panel).position.set(XS(10.3), 1.2, 0);
  for (const s of [9, 10, 11]) add(new THREE.BoxGeometry(0.5, 0.02, 0.7), M.dark, root, false).position.set(XS(s), 1.556, 0);
  add(new THREE.CylinderGeometry(0.025, 0.04, 0.9, 8), M.steel).position.set(XS(12.6), 1.95, 0);

  // Fixed wing gloves.
  const slab = (pts: Vec2Tuple[], t: number, y: number, mat: THREE.Material): THREE.Mesh => {
    const g = new THREE.ExtrudeGeometry(
      new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))),
      { depth: t, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 1, curveSegments: 4 },
    );
    g.rotateX(Math.PI / 2);
    g.translate(0, y + t / 2, 0);
    return add(g, mat);
  };
  const glove: Vec2Tuple[] = [[5, 1.05], [8.2, 2.35], [9.6, 3.25], [13.2, 3.25], [14.4, 1.4], [10, 0.9]];
  for (const side of [-1, 1]) slab(glove.map(([s, z]): Vec2Tuple => [XS(s), side * z]), 0.5, WINGP.y, M.hull);

  // Swing wings on pivots; sweep animates between 16° and 55°.
  const wings: { pivot: THREE.Group; side: number }[] = [];
  const outline: Vec2Tuple[] = [[0.6, -0.5], [0.6, 0], [-1.3, 7], [-2.3, 7.18], [-2.95, 7], [-3.6, 0], [-3.6, -0.5]];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(XS(WINGP.s), WINGP.y, side * WINGP.z);
    root.add(pivot);
    const g = new THREE.ExtrudeGeometry(
      new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, side * z))),
      { depth: 1, bevelEnabled: false, curveSegments: 2 },
    );
    g.rotateX(Math.PI / 2);
    // Taper the slab from 0.22 m thick at the root to 0.11 m at the tip.
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setY(i, (pos.getY(i) + 0.5) * (0.22 - 0.11 * clamp01(Math.abs(pos.getZ(i)) / 7)));
    g.computeVertexNormals();
    add(g, M.hull, pivot);
    add(new THREE.BoxGeometry(2, 0.012, 0.42), M.teal, pivot, false).position.set(-2.03, 0.071, side * 5.85);
    add(new THREE.BoxGeometry(1.2, 0.012, 0.16), M.amber, pivot, false).position.set(-1.6, 0.095, side * 3.2);
    add(new THREE.SphereGeometry(0.09, 10, 8), side < 0 ? M.port : M.star, pivot, false).position.set(-2.2, 0, side * 7.2);
    wings.push({ pivot, side });
  }

  // Twin engine nacelles on pylons, with canted fins.
  const nacProf: Vec2Tuple[] = [[11.75, 0.5], [11.95, 0.72], [12.35, 0.83], [13, 0.85], [18.4, 0.85], [19.2, 0.79], [19.5, 0.74]];
  const glows: BasicMesh[] = [], plumes: BasicMesh[] = [];
  for (const side of [-1, 1]) {
    const n = new THREE.Group();
    n.position.set(0, NAC.y, side * NAC.z);
    root.add(n);
    add(lathe(nacProf, 48), M.panel, n);
    add(lathe(nacProf.slice(1, -1).map(([s, r]): Vec2Tuple => [s, r + 0.012]), 48, Math.PI + 0.5, Math.PI - 1), M.hullTop, n, false);
    const ring = add(new THREE.TorusGeometry(0.6, 0.1, 10, 40), M.steel, n, false);
    ring.rotation.y = Math.PI / 2;
    ring.position.x = XS(11.82);
    const intake = add(new THREE.CircleGeometry(0.58, 32), M.dark, n, false);
    intake.rotation.y = Math.PI / 2;
    intake.position.x = XS(11.95);
    add(lathe([[19.4, 0.72], [19.6, 0.79], [20.35, 0.84], [20.35, 0.62], [19.75, 0.55]], 40), M.nozzle, n);
    const disc: BasicMesh = new THREE.Mesh(new THREE.CircleGeometry(0.56, 32), M.glow.clone());
    disc.rotation.y = -Math.PI / 2;
    disc.position.x = XS(19.8);
    n.add(disc);
    glows.push(disc);
    const plume: BasicMesh = new THREE.Mesh(new THREE.ConeGeometry(0.56, 1, 32, 1, true), M.plume.clone());
    plume.rotation.z = Math.PI / 2;
    n.add(plume);
    plumes.push(plume);
    add(new THREE.BoxGeometry(5.2, 0.45, 1), M.panel).position.set(XS(15.4), NAC.y + 0.05, side * 1.62);

    const fin = new THREE.Group();
    fin.position.set(0, NAC.y + NAC.r - 0.12, side * NAC.z);
    fin.rotation.x = side * 0.32;
    root.add(fin);
    const finShape: Vec2Tuple[] = [[15.7, 0], [18.7, 0], [19.55, 2.1], [18.45, 2.1]];
    const fg = new THREE.ExtrudeGeometry(new THREE.Shape(finShape.map(([s, h]) => new THREE.Vector2(XS(s), h))), { depth: 0.14, bevelEnabled: false });
    fg.translate(0, 0, -0.07);
    add(fg, M.hull, fin);
    const tipShape: Vec2Tuple[] = [[17.98, 1.75], [19.42, 1.75], [19.57, 2.115], [18.44, 2.115]];
    const tg = new THREE.ExtrudeGeometry(new THREE.Shape(tipShape.map(([s, h]) => new THREE.Vector2(XS(s), h))), { depth: 0.16, bevelEnabled: false });
    tg.translate(0, 0, -0.08);
    add(tg, M.teal, fin, false);
    add(new THREE.SphereGeometry(0.08, 10, 8), M.strobe, fin, false).position.set(XS(19.2), 2.16, 0);
  }

  // Belly lift vents for vertical take-off and landing.
  const vents: { d: BasicMesh; j: BasicMesh; y: number }[] = [];
  for (const [s, z, y] of [[3.4, 0, -1.15], [10.2, -1, -1.1], [10.2, 1, -1.1], [17, 0, -1.04]]) {
    const d: BasicMesh = new THREE.Mesh(new THREE.CircleGeometry(0.3, 24), M.vent.clone());
    d.rotation.x = Math.PI / 2;
    d.position.set(XS(s), y - 0.01, z);
    root.add(d);
    const j: BasicMesh = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1, 24, 1, true), M.jet.clone());
    j.rotation.x = Math.PI;
    j.position.set(XS(s), y, z);
    root.add(j);
    vents.push({ d, j, y });
  }

  // Landing gear: struts, telescoping pistons, bay doors.
  const legs = GEAR.legs.map(({ s, z, y }) => {
    const base = new THREE.Group();
    base.position.set(XS(s), y, z);
    root.add(base);
    add(new THREE.BoxGeometry(1, 0.02, 0.9), M.dark, base, false).position.y = -0.006;
    add(new THREE.CylinderGeometry(0.19, 0.19, 1.1, 18), M.steel, base).position.y = 0.58;
    const piston = new THREE.Group();
    base.add(piston);
    add(new THREE.CylinderGeometry(0.12, 0.12, 1.6, 16), M.steel, piston).position.y = 0.85;
    add(new THREE.CylinderGeometry(GEAR.padR, GEAR.padR * 1.1, 0.1, 28), M.dark, piston).position.y = 0.05;
    const doors = [-1, 1].map(sd => {
      const hinge = new THREE.Group();
      hinge.position.set(0, -0.012, sd * 0.45);
      base.add(hinge);
      add(new THREE.BoxGeometry(0.96, 0.035, 0.44), M.panel, hinge).position.set(0, -0.018, -sd * 0.22);
      return { hinge, sd };
    });
    // Legs mounted higher than the belly extend further so all pads meet the ground together.
    return { piston, doors, extra: (y - BELLY) / GEAR.stroke };
  });

  const cold = new THREE.Color("#2f343b"), hot = new THREE.Color("#a6ecff");
  const ventCold = new THREE.Color("#3a3430"), ventHot = new THREE.Color("#ffd49a");

  function update(c: ShipControls, time: number): void {
    for (const w of wings) w.pivot.rotation.y = -w.side * c.sweep * D2R;
    const open = Math.min(1, c.stroke / 0.25);
    for (const leg of legs) {
      leg.piston.position.y = -c.stroke * (1 + leg.extra);
      for (const d of leg.doors) d.hinge.rotation.x = -d.sd * Math.PI / 2 * open;
    }
    for (const g of glows) g.material.color.copy(cold).lerp(hot, c.glow);
    const len = 0.3 + 4.2 * c.thrust;
    for (const p of plumes) {
      p.scale.set(1, len, 1);
      p.position.x = XS(20.35) - len / 2;
      p.visible = c.thrust > 0.01;
      p.material.opacity = 0.26 * c.thrust;
    }
    for (const v of vents) {
      v.d.material.color.copy(ventCold).lerp(ventHot, c.hover);
      const jl = 0.2 + 3.2 * c.hover;
      v.j.scale.set(1, jl, 1);
      v.j.position.y = v.y - jl / 2;
      v.j.visible = c.hover > 0.01;
      v.j.material.opacity = 0.4 * c.hover;
    }
    // Double-flash anti-collision strobe.
    const flash = time % 1.4 < 0.07 || (time + 1.15) % 1.4 < 0.07;
    M.strobe.color.setScalar(flash ? 1 : 0.08);
  }

  return { root, update };
}
