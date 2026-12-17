// Flight model: where the ship is, how it is oriented and what its systems are doing at time t.
import * as THREE from "three";
import { GEAR, HOVER, LOOP } from "./config";
import { clamp, D2R, phase } from "./math";
import type { WorldData } from "./world";

/** Animated ship systems, all derived from the loop clock. */
export interface ShipControls {
  /** Wing sweep in degrees (16° spread … 55° swept). */
  sweep: number;
  /** Landing-gear extension in metres (0 = stowed). */
  stroke: number;
  /** Engine-nozzle glow, 0…1. */
  glow: number;
  /** Main-engine plume, 0…1. */
  thrust: number;
  /** Belly lift-vent output, 0…1. */
  hover: number;
}

export interface FlightState {
  t: number;
  pos: THREE.Vector3;
  q: THREE.Quaternion;
  /** Forward, up and right-side unit vectors of the ship. */
  f: THREE.Vector3;
  up: THREE.Vector3;
  side: THREE.Vector3;
  /** Horizontal forward and horizontal right. */
  fh: THREE.Vector3;
  sh: THREE.Vector3;
  /** Distance travelled along the route. */
  s: number;
  c: ShipControls;
}

export interface Flight {
  /** Cruise speed in m/s. */
  V: number;
  /** Horizontal heading at the pad. */
  f0: THREE.Vector3;
  posAt(t: number, out?: THREE.Vector3): THREE.Vector3;
  stateAt(t: number): FlightState;
  distAt(t: number): number;
}

export function createFlight(world: WorldData): Flight {
  const V3 = THREE.Vector3, { curve, L } = world;
  const V = L / 108;
  const start = curve.getPointAt(0);
  const t0 = curve.getTangentAt(0), f0 = new V3(t0.x, 0, t0.z).normalize();
  // Easing with zero velocity at u=0 and unit velocity at u=1, integrated so speed matches cruise.
  const F6 = (u: number): number => u * u * u * u * (u * (u - 3) + 2.5);
  const distAt = (t: number): number =>
    t <= 10 ? 0
      : t < 16 ? V * 6 * F6((t - 10) / 6)
        : t < 118 ? V * (t - 13)
          : t < 124 ? L - V * 6 * F6((124 - t) / 6)
            : L;
  const wrap = (t: number): number => ((t % LOOP) + LOOP) % LOOP;
  const posAt = (t: number, out = new V3()): THREE.Vector3 => {
    t = wrap(t);
    if (t <= 10) { out.copy(start); out.y -= HOVER * (1 - phase(4, 10, t)); return out; }
    if (t >= 124) { out.copy(start); out.y -= HOVER * phase(124, 132, t); return out; }
    return curve.getPointAt(clamp(distAt(t) / L, 0, 1), out);
  };
  const WUP = new V3(0, 1, 0), _a = new V3(), _b = new V3(), _c = new V3(), _m = new THREE.Matrix4();
  const MAXB = 72 * D2R;

  function stateAt(time: number): FlightState {
    const t = wrap(time);
    const pos = posAt(t), s = distAt(t);
    const f = t <= 10 || t >= 124 ? f0.clone() : curve.getTangentAt(clamp(s / L, 0, 1));
    if (t > 10 && t < 124) f.lerp(f0, 1 - Math.min(phase(10, 13, t), 1 - phase(121, 124, t))).normalize();
    // Bank into turns from the sideways part of the acceleration.
    const h = 0.9;
    posAt(t + h, _a);
    posAt(t - h, _b);
    const acc = _a.add(_b).addScaledVector(pos, -2).divideScalar(h * h);
    const level = WUP.clone().addScaledVector(f, -f.y).normalize();
    acc.addScaledVector(f, -acc.dot(f)).addScaledVector(level, -acc.dot(level));
    const up = level.clone().multiplyScalar(9.81).addScaledVector(acc, 1.25).normalize();
    if (up.angleTo(level) > MAXB) {
      _c.crossVectors(level, up).normalize();
      up.copy(level).applyAxisAngle(_c, MAXB);
    }
    const side = new V3().crossVectors(f, up).normalize();
    up.crossVectors(side, f).normalize();
    const q = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(f, up, side));
    const fh = new V3(f.x, 0, f.z).normalize(), sh = new V3(-fh.z, 0, fh.x);
    const idle = phase(1.5, 4, t) * (1 - phase(132, 135.5, t));
    const main = phase(8.5, 11, t) * (1 - phase(119, 123, t));
    const c: ShipControls = {
      sweep: 16 + 39 * (phase(13, 19, t) - phase(114, 120, t)),
      stroke: GEAR.stroke * (1 - phase(6.5, 8.5, t) + phase(125, 128, t)),
      glow: Math.max(0.3 * idle, main),
      thrust: main,
      hover: phase(2.5, 4.5, t) * (1 - phase(11, 15, t)) + phase(115, 119, t) * (1 - phase(131.5, 134, t)),
    };
    return { t, pos, q, f, up, side, fh, sh, s, c };
  }

  return { V, f0, posAt, stateAt, distAt };
}
