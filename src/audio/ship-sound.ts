// What the ship sounds like from where the camera is: engines, lift jets and wind, driven by the flight itself.
import * as THREE from "three";
import type { Director } from "../director";
import { clamp } from "../math";
import { chain, hold, strike, type Rack } from "./rack";

/** The ship as heard from the camera at one moment. */
export interface Heard {
  /** Metres from the camera to the ship. */
  distance: number;
  /** Speed toward the camera in m/s (negative when leaving). */
  closing: number;
  /** -1 (left of frame) … 1 (right). */
  side: number;
  thrust: number;
  hover: number;
  /** Whether the landing gear is moving. */
  gear: boolean;
}

const SPEED_OF_SOUND = 340;

export function createListener(director: Director): (t: number) => Heard {
  const right = new THREE.Vector3(), toShip = new THREE.Vector3(), H = 0.06;
  return t => {
    const now = director.camAt(t), later = director.camAt(t + H), { st } = now;
    toShip.copy(st.pos).sub(now.pos);
    right.copy(now.look).sub(now.pos).cross(THREE.Object3D.DEFAULT_UP).normalize();
    const distance = toShip.length();
    // Across a cut the camera jumps, which is not movement.
    const closing = later.shot === now.shot ? (distance - later.pos.distanceTo(later.st.pos)) / H : 0;
    return {
      distance, closing: clamp(closing, -120, 120), side: clamp(toShip.dot(right) / Math.max(distance, 1), -1, 1),
      thrust: st.c.thrust, hover: st.c.hover, gear: Math.abs(later.st.c.stroke - st.c.stroke) > 0.002,
    };
  };
}

export interface ShipSound {
  /** Steers the continuous sounds toward what is heard at audio time `t`. */
  follow(t: number, h: Heard): void;
  /** Air torn aside as the ship passes the lens at time `t`. */
  flyPast(t: number, level: number): void;
  touchdown(t: number, level: number): void;
}

export function createShipSound(rack: Rack): ShipSound {
  const { ctx, gain, filter, pan, osc, saturate, noise, bus: { fx }, send } = rack, t0 = ctx.currentTime;
  const steer = (p: AudioParam, v: number, t: number): void => void p.setTargetAtTime(v, t, 0.06);

  // Everything the ship makes goes through one distance filter, one level and one position.
  const air = filter("lowpass", 3000, 0.4), nearness = gain(0), place = pan(0);
  chain(air, nearness, place, fx);
  chain(place, gain(0.25), send.room);

  const roarTone = filter("lowpass", 400, 0.6), roar = gain(0);
  const breath = noise(t0);
  chain(breath, roarTone, roar, air);
  const jetTone = filter("bandpass", 620, 0.8), jets = gain(0), rumble = gain(0);
  chain(breath, jetTone, jets, air);
  chain(breath, filter("lowpass", 90, 1.2), rumble, air);

  // The turbine: two rough tones and a thin high whine, all bent by the Doppler effect.
  // At full power they settle on E, B and a high B, which belong to the music's key.
  const turbine = gain(0), blades = ([["sawtooth", 1, 0.5], ["sawtooth", 1.5, 0.35], ["sine", 12, 0.035]] as const).map(([type, ratio, level]) => {
    const o = osc(type, 90 * ratio);
    chain(o, gain(level), turbine);
    o.start(t0);
    return { o, ratio };
  });
  chain(turbine, saturate(1.5), filter("highpass", 120), air);

  const servo = osc("square", 210), servoLevel = gain(0);
  chain(servo, filter("bandpass", 900, 2), servoLevel, air);
  servo.start(t0);
  let gearMoving = false;

  const thud = (t: number, level: number, f: number): void => {
    const o = osc("sine", f), g = gain(0), n = gain(0);
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.4, t + 0.3);
    strike(g, t, 0.003, level, 0.35);
    chain(o, g, fx);
    o.start(t);
    o.stop(t + 0.4);
    strike(n, t, 0.002, level * 0.6, 0.12);
    chain(noise(t, 0.2), filter("lowpass", 1400), n, fx);
    chain(n, gain(0.5), send.room);
  };

  return {
    follow(t, h) {
      const doppler = SPEED_OF_SOUND / (SPEED_OF_SOUND - h.closing), power = Math.max(h.thrust, 0.55 * h.hover);
      steer(nearness.gain, 1 / (1 + (h.distance / 38) ** 1.35), t);
      steer(air.frequency, clamp(9500 / (1 + h.distance / 55), 500, 9000), t);
      steer(place.pan, h.side * 0.8, t);
      steer(roar.gain, 0.4 * h.thrust, t);
      steer(roarTone.frequency, (260 + 900 * h.thrust) * doppler, t);
      steer(jets.gain, 0.85 * h.hover, t);
      steer(jetTone.frequency, 620 * doppler, t);
      steer(rumble.gain, 1.5 * h.hover + 0.7 * h.thrust, t);
      steer(turbine.gain, 0.13 * power, t);
      for (const { o, ratio } of blades) steer(o.frequency, (70 + 95 * power) * ratio * doppler, t);
      steer(servoLevel.gain, h.gear ? 0.35 : 0, t);
      if (gearMoving && !h.gear) thud(t, 0.22, 130);
      gearMoving = h.gear;
    },

    flyPast(t, level) {
      const start = t - 0.9, end = t + 1.1, f = filter("bandpass", 350, 1.2), g = gain(0);
      f.frequency.setValueAtTime(350, start);
      f.frequency.exponentialRampToValueAtTime(2800, t);
      f.frequency.exponentialRampToValueAtTime(380, end);
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(level * 0.25, t - 0.28);
      g.gain.linearRampToValueAtTime(level, t);
      g.gain.exponentialRampToValueAtTime(1e-3, end);
      // Follows the ship across the frame along with the engines.
      chain(noise(start, end - start), f, g, place);
    },

    touchdown(t, level) {
      thud(t, level, 85);
      const hiss = gain(0);
      hold(hiss, t + 0.12, 0.05, level * 0.12, 0.35, 0.7);
      chain(noise(t + 0.12, 1.3), filter("highpass", 3200), hiss, fx);
    },
  };
}
