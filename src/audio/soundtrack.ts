// The synth rig. Works on any audio context (live or offline); playStep(k, when) schedules
// 16th-note step k of the loop at audio time `when`.
import type { Marks } from "../director";
import { rng } from "../math";
import { arrangement, BASS, BELLS, CHORDS, hz, PERC, STABS, STEP } from "./arrangement";

export interface Soundtrack {
  /** Master gain; connect it to the destination. Starts silent. */
  master: GainNode;
  playStep(k: number, t: number): void;
  setBar(b: number, t: number): void;
}

type Hit = (t: number, v: number) => void;

export function createSoundtrack(ctx: BaseAudioContext, marks: Marks): Soundtrack {
  const R = rng(9), t0 = ctx.currentTime;
  const gain = (v: number): GainNode => { const g = ctx.createGain(); g.gain.value = v; return g; };
  const filt = (type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode => {
    const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n;
  };
  const pan = (v: number): StereoPannerNode => { const n = ctx.createStereoPanner(); n.pan.value = v; return n; };
  const osc = (type: OscillatorType, f: number): OscillatorNode => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; return o;
  };
  const env = (g: GainNode, t: number, a: number, peak: number, d: number): void => {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(1e-4, t + a + d);
  };
  const play = (src: AudioScheduledSourceNode, t: number, len: number): void => { src.start(t); src.stop(t + len); };

  const master = gain(0), comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 10;
  comp.ratio.value = 3.5;
  comp.attack.value = 0.003;
  comp.release.value = 0.2;
  const mix = gain(1);
  mix.connect(filt("highpass", 30, 0.7)).connect(comp).connect(master);
  const drums = gain(0.9); drums.connect(mix);
  // Everything but the drums runs through `duck`, which the kick sidechains.
  const duck = gain(1); duck.connect(mix);

  const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), nd = nb.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = R() * 2 - 1;
  const noise = (t: number, len: number): AudioBufferSourceNode => {
    const s = ctx.createBufferSource(); s.buffer = nb; s.loop = true; s.start(t, R() * 1.9); s.stop(t + len); return s;
  };

  const ir = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] = (R() * 2 - 1) * Math.pow(1 - i / d.length, 3.2) * Math.min(1, i / 200);
  }
  const verb = ctx.createConvolver(); verb.buffer = ir;
  const verbIn = gain(1);
  verbIn.connect(filt("highpass", 250)).connect(verb).connect(gain(0.3)).connect(duck);

  // Ping-pong delay on the dotted eighth.
  const dIn = gain(1), dL = ctx.createDelay(1), dR = ctx.createDelay(1), fb = gain(0.45), dOut = gain(0.55);
  dL.delayTime.value = dR.delayTime.value = STEP * 3;
  dIn.connect(dL); dL.connect(dR); dR.connect(filt("bandpass", 1500, 0.6)).connect(fb).connect(dL);
  dL.connect(pan(-0.7)).connect(dOut); dR.connect(pan(0.7)).connect(dOut);
  dOut.connect(duck); dOut.connect(verbIn);

  // Held pad and sub, retuned bar by bar.
  const padF = filt("lowpass", 600, 0.6), padG = gain(0);
  padF.connect(padG).connect(duck); padG.connect(gain(0.6)).connect(verbIn);
  const lfo = osc("sine", 0.06); lfo.connect(gain(220)).connect(padF.frequency); lfo.start(t0);
  const voices = CHORDS.Am.pad.map(n => [-7, 7].map(d => {
    const o = osc("sawtooth", hz(n)); o.detune.value = d;
    o.connect(gain(0.09)).connect(pan(d / 12)).connect(padF); o.start(t0);
    return o;
  }));
  const sub = osc("sine", hz(33)), subG = gain(0); sub.connect(subG).connect(duck); sub.start(t0);

  function kick(t: number, v: number): void {
    const o = osc("sine", 155), g = gain(0);
    o.frequency.setValueAtTime(155, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.06); o.frequency.exponentialRampToValueAtTime(41, t + 0.35);
    env(g, t, 0.002, v, 0.42); o.connect(g).connect(drums); play(o, t, 0.5);
    const c = gain(0); env(c, t, 0.001, v * 0.25, 0.012); noise(t, 0.03).connect(filt("highpass", 2500)).connect(c).connect(drums);
    duck.gain.setValueAtTime(0.3, t); duck.gain.linearRampToValueAtTime(1, t + 0.26);
  }
  function hat(t: number, v: number, len: number, p: number, f = 7500): void {
    const g = gain(0); env(g, t, 0.001, v, len);
    noise(t, len + 0.03).connect(filt("highpass", f)).connect(g).connect(pan(p)).connect(drums);
  }
  function ride(t: number, v: number): void {
    const g = gain(0); env(g, t, 0.002, v * 0.3, 0.4);
    noise(t, 0.45).connect(filt("bandpass", 9000, 0.9)).connect(g).connect(pan(0.35)).connect(drums);
  }
  function clap(t: number, v: number): void {
    const g = gain(0);
    g.gain.setValueAtTime(0, t);
    for (const k of [0, 0.011, 0.022]) { g.gain.setValueAtTime(v, t + k); g.gain.exponentialRampToValueAtTime(v * 0.2, t + k + 0.009); }
    g.gain.setValueAtTime(v * 0.8, t + 0.033); g.gain.exponentialRampToValueAtTime(1e-4, t + 0.22);
    noise(t, 0.26).connect(filt("bandpass", 1350, 1.1)).connect(g).connect(drums);
    g.connect(gain(0.5)).connect(verbIn);
  }
  function perc(t: number, v: number, f: number, p: number): void {
    const o = osc("triangle", f * 1.6), g = gain(0), pn = pan(p);
    o.frequency.setValueAtTime(f * 1.6, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.015);
    env(g, t, 0.001, v, 0.07); o.connect(g).connect(pn).connect(drums); play(o, t, 0.12);
    pn.connect(gain(0.35)).connect(dIn);
  }
  function bass(t: number, note: number, v: number, cut: number): void {
    const len = STEP * 0.9, o = osc("sawtooth", hz(note)), s = osc("sine", hz(note)), f = filt("lowpass", cut, 7), g = gain(0);
    f.frequency.setValueAtTime(cut * 3.2, t); f.frequency.exponentialRampToValueAtTime(cut, t + 0.09);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v * 0.45, t + 0.004);
    g.gain.setValueAtTime(v * 0.45, t + len * 0.6); g.gain.exponentialRampToValueAtTime(1e-4, t + len);
    o.connect(f).connect(g); s.connect(gain(0.6)).connect(g); g.connect(duck);
    play(o, t, len + 0.02); play(s, t, len + 0.02);
  }
  function stab(t: number, v: number, notes: number[], cut: number): void {
    const f = filt("lowpass", cut, 3), g = gain(0);
    for (const n of notes) for (const d of [-8, 8]) { const o = osc("sawtooth", hz(n)); o.detune.value = d; o.connect(f); play(o, t, 0.4); }
    f.frequency.setValueAtTime(cut * 2.2, t); f.frequency.exponentialRampToValueAtTime(cut * 0.6, t + 0.2);
    env(g, t, 0.003, v * 0.1, 0.28); f.connect(g).connect(duck);
    g.connect(gain(0.9)).connect(dIn); g.connect(gain(0.4)).connect(verbIn);
  }
  // FM bell: a sine carrier modulated at 3.5×, with a decaying index.
  function bell(t: number, note: number, v: number, p: number): void {
    const f = hz(note), c = osc("sine", f), m = osc("sine", f * 3.5), mg = gain(0), g = gain(0), pn = pan(p);
    mg.gain.setValueAtTime(f * 2.2, t); mg.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.6);
    m.connect(mg).connect(c.frequency); env(g, t, 0.002, v * 0.14, 1.1);
    c.connect(g).connect(pn).connect(duck); pn.connect(gain(0.7)).connect(dIn); pn.connect(gain(0.5)).connect(verbIn);
    play(c, t, 1.3); play(m, t, 1.3);
  }
  function riser(t: number, len: number, v: number): void {
    const f = filt("bandpass", 250, 3), g = gain(0);
    f.frequency.setValueAtTime(250, t); f.frequency.exponentialRampToValueAtTime(6000, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + len - 0.05); g.gain.linearRampToValueAtTime(0, t + len + 0.05);
    noise(t, len + 0.1).connect(f).connect(g).connect(mix); g.connect(verbIn);
  }
  function impact(t: number, v: number): void {
    const o = osc("sine", 90), g = gain(0);
    o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(30, t + 1.2);
    env(g, t, 0.005, v, 1.6); o.connect(g).connect(mix); play(o, t, 1.8);
    const n = gain(0); env(n, t, 0.005, v * 0.5, 1); noise(t, 1.2).connect(filt("lowpass", 600)).connect(n).connect(mix); n.connect(verbIn);
  }
  // A fly-past: swept noise plus a doppler-shifted engine tone, peaking as the ship passes the lens.
  function whoosh(t: number, v: number): void {
    const a = t - 1.1, len = 2.1, f = filt("bandpass", 300, 1.4), g = gain(0), p = pan(-0.8);
    f.frequency.setValueAtTime(300, a); f.frequency.exponentialRampToValueAtTime(2400, t); f.frequency.exponentialRampToValueAtTime(350, a + len);
    g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(v * 0.3, t - 0.3); g.gain.linearRampToValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(1e-3, a + len);
    p.pan.setValueAtTime(-0.8, a); p.pan.linearRampToValueAtTime(0.8, a + len);
    noise(a, len).connect(f).connect(g).connect(p).connect(mix); p.connect(gain(0.3)).connect(verbIn);
    const o = osc("sawtooth", 212), og = gain(0);
    o.frequency.setValueAtTime(212, a); o.frequency.setTargetAtTime(151, t - 0.15, 0.25);
    og.gain.setValueAtTime(0, a); og.gain.linearRampToValueAtTime(v * 0.12, t); og.gain.exponentialRampToValueAtTime(1e-3, a + len);
    o.connect(filt("lowpass", 900, 1)).connect(og).connect(p); play(o, a, len);
  }
  // One-shot effects pinned to moments in the flight: [loop time, sound, level].
  const fx: [number, Hit, number][] = [
    ...marks.pass.map((t): [number, Hit, number] => [t, whoosh, 0.9]),
    [marks.touchdown, impact, 0.35],
  ];

  function setBar(b: number, t: number): void {
    const m = arrangement(b), ch = CHORDS[m.chord];
    padG.gain.setTargetAtTime(m.pad, t, 0.9);
    padF.frequency.setTargetAtTime(m.padCut, t, 1.5);
    voices.forEach((pair, i) => pair.forEach(o => o.frequency.setTargetAtTime(hz(ch.pad[i]), t, 0.06)));
    sub.frequency.setTargetAtTime(hz(ch.root), t, 0.05);
    subG.gain.setTargetAtTime(m.sub * 0.12, t, 0.8);
  }

  function playStep(k: number, t: number): void {
    const b = k >> 4, s = k & 15, m = arrangement(b), ch = CHORDS[m.chord], acc = [1, 0.35, 0.7, 0.4][s & 3];
    if (s === 0) {
      setBar(b, t);
      if (b === 2) riser(t, 6, 0.22);
      if (b === 22) riser(t, 6, 0.28);
      if (b === 43) riser(t, 4, 0.26);
      if (b === 25 || b === 45) impact(t, 0.8);
    }
    if (m.kick && (s & 3) === 0 && s < m.kickTo) kick(t, 0.95);
    if (m.hat && !(m.ohat && (s & 3) === 2)) hat(t, m.hat * acc * 0.7, 0.03, ((s & 3) - 1.5) * 0.16);
    if (m.ohat && (s & 3) === 2) hat(t, m.ohat * 0.6, 0.19, 0.15, 6500);
    if (m.ride && (s & 3) === 2) ride(t, m.ride);
    if (m.clap && (s === 4 || s === 12)) clap(t, m.clap);
    // Snare-style roll: every 8th in the back half of the bar, every 16th in fill bars.
    const fill = b === 24 || b === 44;
    if (m.roll && s >= (fill ? 0 : 8) && (fill || (s & 1) === 0)) clap(t, m.roll * (0.35 + 0.65 * s / 15));
    if (m.perc && PERC[b & 3].includes(s)) perc(t, m.perc * 0.35, s & 1 ? 1150 : 1720, s & 1 ? -0.4 : 0.4);
    if (m.bass && BASS[m.alt].includes(s)) {
      const n = ch.root + (s === 15 && (b & 3) === 3 ? 3 : 0) + (m.alt && s === 7 ? 7 : 0) + (m.alt && s === 13 ? -2 : 0);
      bass(t, n, m.bass * ((s & 3) === 2 ? 1 : 0.72), m.cut);
    }
    if (m.stab && STABS[b & 3].includes(s)) stab(t, m.stab, ch.stab, 900 + 0.4 * m.cut);
    if (m.bell && (b & 1) === 0) for (const [st, n] of BELLS[(b >> 1) & 3]) if (st === s) bell(t, n, m.bell, st & 2 ? 0.45 : -0.45);
    const a = k * STEP;
    for (const [ft, fn, v] of fx) if (ft >= a && ft < a + STEP) fn(t + ft - a, v);
  }

  return { master, playStep, setBar };
}
