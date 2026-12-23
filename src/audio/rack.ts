// The mixing desk: small node helpers, the drum/music/effects buses, reverb, echo and the master chain.
import { rng, type Rng } from "../math";
import { STEP } from "./arrangement";

export interface Rack {
  ctx: BaseAudioContext;
  random: Rng;
  gain(v: number): GainNode;
  filter(type: BiquadFilterType, f: number, q?: number): BiquadFilterNode;
  pan(v: number): StereoPannerNode;
  osc(type: OscillatorType, f: number, detune?: number): OscillatorNode;
  /** Gentle overdrive; higher `drive` adds more warmth and evens out peaks. */
  saturate(drive: number): WaveShaperNode;
  /** Looping noise from a random starting point, playing from `t` for `len` seconds. */
  noise(t: number, len?: number): AudioBufferSourceNode;
  /** `drums` stays steady; `music` dips under each kick; `fx` carries the ship and one-off effects. */
  bus: { drums: GainNode; music: GainNode; fx: GainNode };
  send: { room: GainNode; echo: GainNode };
  /** A bus input that also feeds the reverb and echo by the given amounts. */
  channel(to: AudioNode, room: number, echo: number): GainNode;
  /** Dips the music bus for a kick at time `t`. */
  duck(t: number): void;
  /** Final output, silent until turned up. */
  master: GainNode;
}

/** Connects nodes in a row and returns the last one. */
export function chain<T extends AudioNode>(first: AudioNode, ...rest: [...AudioNode[], T]): T {
  rest.reduce<AudioNode>((from, to) => from.connect(to), first);
  return rest[rest.length - 1] as T;
}

/** Unplugs `nodes` once `source` has finished. Without this, spent notes keep costing time until garbage collection. */
export function unplugAfter(source: AudioScheduledSourceNode, ...nodes: readonly AudioNode[]): void {
  source.onended = () => nodes.forEach(n => n.disconnect());
}

/** Struck-note envelope: up to `peak` over `attack` seconds, then dying away over `decay`. */
export function strike(g: GainNode, t: number, attack: number, peak: number, decay: number): void {
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(1e-4, t + attack + decay);
}

/** Held-note envelope: fade in, hold for `len` seconds from `t`, then fade out. */
export function hold(g: GainNode, t: number, attack: number, level: number, len: number, release: number): void {
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + attack);
  g.gain.setValueAtTime(level, t + Math.max(attack, len));
  g.gain.linearRampToValueAtTime(0, t + Math.max(attack, len) + release);
}

const softCurve = (drive: number): Float32Array<ArrayBuffer> =>
  Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(drive * (i / 512 - 1)) / Math.tanh(drive));

/** A canyon-sized echo tail: a few early slaps off the walls, then a wash that grows darker as it fades. */
function canyonReverb(ctx: BaseAudioContext, R: Rng): AudioBuffer {
  const sr = ctx.sampleRate, ir = ctx.createBuffer(2, sr * 3.2, sr);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0, low = 0; i < d.length; i++) {
      const u = i / d.length;
      low += (R() * 2 - 1 - low) * (0.75 * (1 - u) ** 2 + 0.06);
      d[i] = low * (1 - u) ** 3 * Math.min(1, i / (0.02 * sr));
    }
    for (const [at, level] of [[0.031, 0.5], [0.047, -0.42], [0.083, 0.36], [0.127, -0.26]]) d[Math.floor((at + 0.006 * c) * sr)] += level;
  }
  return ir;
}

export function createRack(ctx: BaseAudioContext): Rack {
  const random = rng(9);
  const gain: Rack["gain"] = v => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const filter: Rack["filter"] = (type, f, q = 0.7) => {
    const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q;
    // Sweeps update every 128 samples: indistinguishable by ear, and far cheaper than every sample.
    n.frequency.automationRate = "k-rate";
    return n;
  };
  const pan: Rack["pan"] = v => { const n = ctx.createStereoPanner(); n.pan.value = v; return n; };
  const osc: Rack["osc"] = (type, f, detune = 0) => {
    const n = ctx.createOscillator(); n.type = type; n.frequency.value = f; n.detune.value = detune; return n;
  };
  const saturate: Rack["saturate"] = drive => { const n = ctx.createWaveShaper(); n.curve = softCurve(drive); return n; };

  const hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), samples = hiss.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
  const noise: Rack["noise"] = (t, len) => {
    const n = ctx.createBufferSource();
    n.buffer = hiss;
    n.loop = true;
    n.start(t, random() * 1.9);
    if (len !== undefined) n.stop(t + len);
    return n;
  };

  // Master: compress gently, then round off whatever still peaks so the output can never clip.
  const comp = ctx.createDynamicsCompressor(), mix = gain(1), master = gain(0);
  comp.threshold.value = -12;
  comp.knee.value = 12;
  comp.ratio.value = 2.5;
  comp.attack.value = 0.006;
  comp.release.value = 0.18;
  chain(mix, filter("highpass", 28), comp, gain(0.66), saturate(1.2), master);

  const drums = gain(0.9), music = gain(1), fx = gain(0.9);
  for (const b of [drums, music, fx]) b.connect(mix);

  const room = gain(1), verb = ctx.createConvolver();
  verb.buffer = canyonReverb(ctx, random);
  chain(room, filter("highpass", 220), verb, gain(0.45), music);

  // The echo bounces left and right on the dotted eighth, losing its top and bottom each time round.
  const echo = gain(1), left = ctx.createDelay(1), right = ctx.createDelay(1), out = gain(0.5);
  left.delayTime.value = right.delayTime.value = STEP * 3;
  chain(echo, left, right, filter("bandpass", 1500, 0.6), gain(0.45), left);
  chain(left, pan(-0.75), out);
  chain(right, pan(0.75), out);
  out.connect(music);
  chain(out, gain(0.5), room);

  return {
    ctx, random, gain, filter, pan, osc, saturate, noise, master,
    bus: { drums, music, fx },
    send: { room, echo },
    channel(to, roomLevel, echoLevel) {
      const input = gain(1);
      input.connect(to);
      if (roomLevel) chain(input, gain(roomLevel), room);
      if (echoLevel) chain(input, gain(echoLevel), echo);
      return input;
    },
    duck(t) {
      music.gain.setValueAtTime(0.38, t);
      music.gain.linearRampToValueAtTime(1, t + 0.24);
    },
  };
}
