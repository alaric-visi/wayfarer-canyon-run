// Fixed design constants: the world, the route, the ship's proportions and the loop length.

export type Vec2Tuple = readonly [number, number];
export type Vec3Tuple = readonly [number, number, number];

// ---------- the world (metres; y is up) ----------
export const WORLD = { size: 4400, n: 449, plains: 58, plateau: 176, water: 50, clear: 18 };
export const PAD = { x: 0, z: 1100, r: 34, ground: 58, deck: 59.4, flat: 84 };

export interface Zone { x: number; z: number; r: number }
export const ZONES: readonly Zone[] = [
  { x: 0, z: 1060, r: 420 },
  { x: 120, z: -980, r: 540 },
  { x: -760, z: -520, r: 450 },
];
export const LAKE = { x: 120, z: -980 };
export const ARCH_AT: Vec2Tuple = [1085, 10];
export const SUN_DIR: Vec3Tuple = [-0.683, 0.454, -0.573];
export const MOON_DIR: Vec3Tuple = [0.596, 0.375, 0.71];
export const SKY = { zen: "#2f6b92", mid: "#93adb4", hor: "#ecc59a", gnd: "#b08565" };
/** Haze: optical density per metre at height `base`, thinning with altitude at rate `falloff`. */
export const HAZE = { density: 0.00042, base: 50, falloff: 0.0042 };

/** The circuit: [x, z, altitude]. It starts and ends hovering over the pad. */
export const ROUTE: readonly Vec3Tuple[] = [
  [0, 1100, 0], [250, 1082, 84], [520, 950, 78], [760, 700, 78], [820, 420, 80], [1050, 180, 80],
  [1100, -150, 84], [950, -450, 78], [1150, -750, 200], [850, -1050, 150], [500, -1150, 70],
  [150, -900, 62], [-250, -1000, 62], [-600, -800, 75], [-850, -500, 78], [-700, -200, 78],
  [-1000, 100, 80], [-1100, 450, 82], [-850, 750, 80], [-500, 900, 84], [-250, 1100, 85],
];

// ---------- the ship: an original swing-wing courier (nose at +x, stations aft from the nose) ----------
/** Converts a station (metres aft of the nose) to local x. */
export const XS = (s: number): number => 10 - s;
export const HULL = { r: 1.6, sy: 0.82, sz: 1.12 };
export const BELLY = -HULL.r * HULL.sy;
export const NAC = { y: -0.46, z: 2.15, r: 0.85 };
export const WINGP = { s: 9.5, y: 0.55, z: 2.6 };

export interface GearLeg { s: number; z: number; y: number }
export const GEAR: { stroke: number; padR: number; legs: readonly GearLeg[] } = {
  stroke: 1.4,
  padR: 0.38,
  legs: [
    { s: 4.6, z: 0, y: -1.24 },
    { s: 15.2, z: -NAC.z, y: BELLY },
    { s: 15.2, z: NAC.z, y: BELLY },
  ],
};
/** Height of the hull centre above the deck with the gear fully extended. */
export const LANDED_H = -BELLY + GEAR.stroke;
export const HOVER = 24;

// ---------- the flight: one 136-second loop ----------
// pad 0–4 s · lift 4–10 · accelerate 10–16 · cruise to 118 · brake to 124 · descend to 132 · settle
export const LOOP = 136;

/** Frame the shots for this aspect; narrower screens widen the lens. */
export const DESIGN_ASPECT = 16 / 9;
