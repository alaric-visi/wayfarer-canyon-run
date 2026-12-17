// Camera director: 18 setups across the loop, each a function of the flight state.
import * as THREE from "three";
import { LOOP, PAD, WORLD } from "./config";
import type { Flight, FlightState } from "./flight";
import { D2R } from "./math";
import type { WorldData } from "./world";

/** Per-kind parameters for a camera setup. */
interface ShotOptions {
  /** Circle the pad at 2°/s, starting at azimuth `az` (degrees) at time `ref`. */
  orbit: { az: number; ref: number };
  /** A locked-off camera at `p`, panning to follow. */
  fixed: { p: THREE.Vector3; fov: number };
  /** Ride the route `back` metres behind the ship, looking `ahead` metres past it. */
  chase: { back: number; up: number; ahead: number; fov: number };
  /** Sit on the route `ahead` metres in front, looking back at the ship. */
  front: { ahead: number; up: number; fov: number };
  /** High aerial, offset behind and to the side. */
  high: { back: number; side: number; alt: number; lead: number; fov: number };
  /** Tracking alongside at `dist` metres. */
  side: { dist: number; up: number; lag: number; fov: number };
  /** Over-the-shoulder, locked to the ship's frame. */
  shoulder: Record<string, never>;
}
type ShotKind = keyof ShotOptions;

export interface CameraSetup {
  pos: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  up?: THREE.Vector3;
  /** Rides with the ship, so it skips the terrain clamp. */
  ride?: boolean;
}

export interface CameraFrame extends CameraSetup {
  st: FlightState;
  /** Index of the active shot. */
  shot: number;
}

export interface Shot {
  start: number;
  kind: ShotKind;
  frame: (st: FlightState, t: number) => CameraSetup;
}

/** Moments the soundtrack hits: fly-pasts, the mesa crest and the touchdown. */
export interface Marks {
  pass: number[];
  crest: number;
  touchdown: number;
}

export interface Director {
  camAt(t: number): CameraFrame;
  shots: Shot[];
  marks: Marks;
}

export function createDirector(world: WorldData, flight: Flight): Director {
  const V3 = THREE.Vector3, { curve, L, heightAt, keyS, arch } = world, { V, f0, stateAt, posAt } = flight;
  const tOf = (s: number): number => 13 + s / V;
  const tK = (i: number): number => tOf(keyS[i]);
  const tArch = tOf(arch.s);
  const u = (s: number): number => ((s / L) % 1 + 1) % 1;
  const pathAt = (s: number): THREE.Vector3 => curve.getPointAt(u(s));
  const sideAt = (s: number): THREE.Vector3 => {
    const t = curve.getTangentAt(u(s));
    return new V3(-t.z, 0, t.x).normalize();
  };
  const onGround = (p: THREE.Vector3, lift: number): THREE.Vector3 => {
    p.y = heightAt(p.x, p.z) + lift;
    return p;
  };
  const s0 = new V3(-f0.z, 0, f0.x);

  const lowSpot = onGround(pathAt(130).addScaledVector(sideAt(130), 30), 2.2);
  const archSpot = pathAt(arch.s + 170).addScaledVector(sideAt(arch.s + 170), 8).add(new V3(0, -2, 0));
  const popSpot = onGround(pathAt(keyS[8]).addScaledVector(sideAt(keyS[8]), 75), 4);
  const waterSpot = pathAt(keyS[11]).addScaledVector(sideAt(keyS[11]), 16);
  waterSpot.y = Math.max(WORLD.water + 1.2, heightAt(waterSpot.x, waterSpot.z) + 2);
  const tFly = tK(17) + 6, flySpot = posAt(tFly).addScaledVector(stateAt(tFly).sh, 24).add(new V3(0, -4, 0));
  const approachSpot = new V3(PAD.x, PAD.ground + 9, PAD.z).addScaledVector(s0, -80).addScaledVector(f0, -25);

  const kinds: { [K in ShotKind]: (st: FlightState, t: number, o: ShotOptions[K]) => CameraSetup } = {
    orbit: (st, t, o) => {
      const az = (o.az + 2 * (t - o.ref)) * D2R;
      return {
        pos: new V3(PAD.x + Math.sin(az) * 95, PAD.deck + 15, PAD.z + Math.cos(az) * 95),
        look: st.pos.clone().setY(st.pos.y - 0.5),
        fov: 34,
      };
    },
    fixed: (st, _t, o) => ({ pos: o.p.clone(), look: st.pos.clone(), fov: o.fov }),
    chase: (st, _t, o) => ({
      pos: pathAt(st.s - o.back).setY(pathAt(st.s - o.back).y + o.up),
      look: st.pos.clone().addScaledVector(st.f, o.ahead).setY(st.pos.y + st.f.y * o.ahead + o.up * 0.3),
      fov: o.fov,
    }),
    front: (st, _t, o) => {
      const p = pathAt(st.s + o.ahead);
      p.y += o.up;
      return { pos: p, look: st.pos.clone(), fov: o.fov };
    },
    high: (st, _t, o) => ({
      pos: st.pos.clone().addScaledVector(st.fh, -o.back).addScaledVector(st.sh, o.side).setY(st.pos.y + o.alt),
      look: st.pos.clone().addScaledVector(st.fh, o.lead),
      fov: o.fov,
    }),
    side: (st, _t, o) => ({
      pos: st.pos.clone().addScaledVector(st.sh, o.dist).addScaledVector(st.fh, -o.lag).setY(st.pos.y + o.up),
      look: st.pos.clone().addScaledVector(st.fh, 6),
      fov: o.fov,
    }),
    shoulder: st => ({
      pos: new V3(-16, 4.4, 0).applyQuaternion(st.q).add(st.pos),
      look: new V3(60, 0.5, 0).applyQuaternion(st.q).add(st.pos),
      up: new V3(0, 1, 0).lerp(st.up, 0.65).normalize(),
      fov: 56,
      ride: true,
    }),
  };

  const shot = <K extends ShotKind>(start: number, kind: K, o: ShotOptions[K]): Shot => ({
    start,
    kind,
    frame: (st, t) => kinds[kind](st, t, o),
  });

  const shots: Shot[] = [
    shot(0, "orbit", { az: 205, ref: 0 }),
    shot(9, "fixed", { p: lowSpot, fov: 40 }),
    shot(15, "chase", { back: 38, up: 8, ahead: 30, fov: 50 }),
    shot(tK(2) + 2, "front", { ahead: 48, up: 4, fov: 46 }),
    shot(tK(3) + 2, "high", { back: 55, side: 25, alt: 150, lead: 25, fov: 40 }),
    shot(tArch - 4, "fixed", { p: archSpot, fov: 50 }),
    shot(tArch + 2.1, "chase", { back: 30, up: 6, ahead: 30, fov: 55 }),
    shot(tK(7) + 3.2, "fixed", { p: popSpot, fov: 40 }),
    shot(tK(8) + 2.2, "chase", { back: 60, up: 20, ahead: 40, fov: 48 }),
    shot(tK(10), "fixed", { p: waterSpot, fov: 44 }),
    shot(tK(11) + 1.2, "side", { dist: 42, up: 2, lag: 6, fov: 40 }),
    shot(tK(12) + 1.5, "high", { back: 90, side: 60, alt: 140, lead: 40, fov: 42 }),
    shot(tK(14) + 1, "chase", { back: 32, up: 4, ahead: 30, fov: 56 }),
    shot(tK(15) + 3, "shoulder", {}),
    shot(tK(17) + 2, "fixed", { p: flySpot, fov: 42 }),
    shot(tK(17) + 8.5, "front", { ahead: 55, up: 8, fov: 46 }),
    shot(tK(19) + 1, "fixed", { p: approachSpot, fov: 36 }),
    shot(126, "orbit", { az: 205, ref: LOOP }),
  ];

  function camAt(t: number): CameraFrame {
    let i = 0;
    while (i < shots.length - 1 && shots[i + 1].start <= t) i++;
    const st = stateAt(t), c = shots[i].frame(st, t);
    if (!c.ride) c.pos.y = Math.max(c.pos.y, heightAt(c.pos.x, c.pos.z) + 2.5);
    return { ...c, st, shot: i };
  }

  // The moment the ship passes the low camera just after take-off.
  let tLow = 10;
  while (flight.distAt(tLow) < 130 && tLow < 16) tLow += 0.01;
  const marks: Marks = { pass: [tLow, tArch, tK(11), tFly], crest: tK(8), touchdown: 131.9 };

  return { camAt, shots, marks };
}
