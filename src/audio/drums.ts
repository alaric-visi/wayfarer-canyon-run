// The drum kit. Each sound is computed once into a buffer, so a hit costs one buffer playback however rich it is.
import { TAU, type Rng } from "../math";
import { chain, unplugAfter, type Rack } from "./rack";

type Sample = (t: number, dt: number) => number;
/** One-pole filters that remember their state between samples. */
const lowpass = (f: number) => { let y = 0; return (x: number, dt: number): number => (y += (x - y) * (1 - Math.exp(-TAU * f * dt))); };
const highpass = (f: number) => { const low = lowpass(f); return (x: number, dt: number): number => x - low(x, dt); };

const decay = (t: number, seconds: number): number => Math.exp(-t / seconds);

function kick(R: Rng): Sample {
  const click = highpass(2500);
  let turn = 0;
  return (t, dt) => {
    turn += dt * (43 + 118 * decay(t, 0.028) + 700 * decay(t, 0.004));
    return Math.tanh(1.3 * Math.sin(TAU * turn)) * decay(t, 0.13) + 0.35 * click(R() * 2 - 1, dt) * decay(t, 0.006);
  };
}

/** Three quick hand-claps and a tail, over the body of a snare. */
function clap(R: Rng): Sample {
  const low = lowpass(3800), high = highpass(900);
  return (t, dt) => {
    const burst = t < 0.033 ? decay(t % 0.011, 0.005) : decay(t - 0.033, 0.07);
    const body = 0.35 * Math.sin(TAU * (182 * t - 1.5 * decay(t, 0.03))) * decay(t, 0.06);
    return 2.1 * high(low(R() * 2 - 1, dt), dt) * burst + body;
  };
}

/** Cymbal metal: clashing square waves mixed with noise, everything below `floor` Hz removed. */
function metal(R: Rng, ring: number, floor: number, noise: number): Sample {
  const a = highpass(floor), b = highpass(floor), tones = [2053, 3044, 3696, 5227, 5400, 8011].map(f => f * (1 + 0.02 * (R() - 0.5)));
  return (t, dt) => {
    const clang = tones.reduce((s, f) => s + ((t * f) % 1 < 0.5 ? 1 : -1), 0) / tones.length;
    return b(a(clang * (1 - noise) + (R() * 2 - 1) * noise, dt), dt) * decay(t, ring);
  };
}

function shaker(R: Rng): Sample {
  const high = highpass(5200);
  return (t, dt) => high(R() * 2 - 1, dt) * Math.min(1, t / 0.022) * decay(t, 0.03);
}

const tom = (): Sample => t => Math.sin(TAU * (112 * t - 1.9 * decay(t, 0.045))) * decay(t, 0.16);
const block = (): Sample => t => Math.asin(Math.sin(TAU * (1150 * t - 2.4 * decay(t, 0.007)))) * 0.64 * decay(t, 0.022);

interface Playing { pan?: number; /** Playback speed: higher is shorter and higher-pitched. */ rate?: number; room?: number; echo?: number }
export type Hit = (t: number, level: number, how?: Playing) => void;
export type Kit = Record<"kick" | "clap" | "hat" | "openHat" | "ride" | "crash" | "shaker" | "tom" | "block", Hit>;

export function createKit(rack: Rack): Kit {
  const { ctx, random, bus, send } = rack;

  /** Renders each channel separately, so noisy sounds with two channels spread across the stereo field. */
  const record = (seconds: number, make: (R: Rng) => Sample, channels = 1): Hit => {
    const sr = ctx.sampleRate, buffer = ctx.createBuffer(channels, Math.ceil(seconds * sr), sr);
    for (let c = 0; c < channels; c++) {
      const d = buffer.getChannelData(c), at = make(random);
      // The last few milliseconds fade to nothing so the end never clicks.
      for (let i = 0; i < d.length; i++) d[i] = at(i / sr, 1 / sr) * Math.min(1, (d.length - i) / (0.008 * sr));
    }
    return (t, level, { pan = 0, rate = 1, room = 0, echo = 0 } = {}) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      const out = chain(source, rack.gain(level), rack.pan(pan));
      out.connect(bus.drums);
      if (room) chain(out, rack.gain(room), send.room);
      if (echo) chain(out, rack.gain(echo), send.echo);
      unplugAfter(source, out);
      source.start(t);
    };
  };

  return {
    kick: record(0.6, kick),
    clap: record(0.4, clap, 2),
    hat: record(0.12, R => metal(R, 0.018, 7000, 0.55)),
    openHat: record(0.5, R => metal(R, 0.09, 6500, 0.55), 2),
    ride: record(0.9, R => metal(R, 0.16, 5600, 0.7)),
    crash: record(2.4, R => metal(R, 0.55, 3200, 0.75), 2),
    shaker: record(0.16, shaker),
    tom: record(0.7, tom),
    block: record(0.15, block),
  };
}
