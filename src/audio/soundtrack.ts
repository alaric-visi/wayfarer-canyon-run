// Plays the score: turns each 16th-note step into hits on the drums, voices and ship. Works live or offline.
import type { Marks } from "../director";
import { ARP, BAR_STEPS, BARS, BASS, BELLS, hz, PERC, rung, STABS, STEP, type Bar } from "./arrangement";
import { createKit } from "./drums";
import { chain, createRack, strike } from "./rack";
import { createShipSound, type Heard } from "./ship-sound";
import { createVoices } from "./voices";

export interface Soundtrack {
  /** Master gain; connect it to the destination. Starts silent. */
  master: GainNode;
  /** Schedules step `k` of the loop at audio time `t`. */
  playStep(k: number, t: number): void;
  /** Moves the held sounds to bar `b`, for joining part-way through. */
  setBar(b: number, t: number): void;
}

/** Steps on which the last bar of a building section hits the toms: [step, playback speed, pan]. */
const TOM_FILL: readonly (readonly [number, number, number])[] = [[8, 1.5, -0.5], [10, 1.5, -0.3], [11, 1.22, 0], [13, 1.22, 0.2], [14, 1, 0.45], [15, 0.84, 0.6]];

export function createSoundtrack(ctx: BaseAudioContext, marks: Marks, hear: (t: number) => Heard): Soundtrack {
  const rack = createRack(ctx), kit = createKit(rack), voices = createVoices(rack), ship = createShipSound(rack);
  const { gain, filter, noise, osc, random, bus, send } = rack;

  /** Noise and a tone climbing together over `len` seconds. */
  function riser(t: number, len: number): void {
    const f = filter("bandpass", 260, 2.5), g = gain(0), o = osc("sawtooth", hz(45)), og = gain(0);
    f.frequency.setValueAtTime(260, t);
    f.frequency.exponentialRampToValueAtTime(6500, t + len);
    o.frequency.setValueAtTime(hz(45), t);
    o.frequency.exponentialRampToValueAtTime(hz(69), t + len);
    for (const [level, peak] of [[g, 0.22], [og, 0.035]] as const) {
      level.gain.setValueAtTime(0, t);
      level.gain.linearRampToValueAtTime(peak, t + len - 0.05);
      level.gain.linearRampToValueAtTime(0, t + len + 0.04);
    }
    chain(noise(t, len + 0.1), f, g, bus.fx);
    chain(o, filter("lowpass", 2600), og, bus.fx);
    chain(og, send.room);
    chain(g, send.room);
    o.start(t);
    o.stop(t + len + 0.1);
  }

  function boom(t: number, level: number): void {
    const o = osc("sine", 92), g = gain(0);
    o.frequency.setValueAtTime(92, t);
    o.frequency.exponentialRampToValueAtTime(31, t + 1.1);
    strike(g, t, 0.005, level, 1.6);
    chain(o, g, bus.fx);
    o.start(t);
    o.stop(t + 1.8);
  }

  function playDrums({ levels: v, index, fill, drop }: Bar, s: number, t: number): void {
    const accent = [1, 0.4, 0.72, 0.45][s & 3], loose = 1 + 0.05 * (random() - 0.5);
    // A fill leaves a hole where the kick was, so the next downbeat lands harder.
    const kicks = (s & 3) === 0 ? !(fill && s >= 8) : s === 14 && (index & 3) === 3 && !fill;
    if (v.kick && kicks) {
      kit.kick(t, v.kick * (s === 14 ? 0.42 : 0.72));
      rack.duck(t);
    }
    if (drop && s === 0) kit.crash(t, 0.34, { room: 0.3 });
    if (v.openHat && (s & 3) === 2) kit.openHat(t, v.openHat * 1.05, { rate: loose });
    else if (v.hat) kit.hat(t, v.hat * accent * 2, { rate: loose, pan: ((s & 3) - 1.5) * 0.18 });
    if (v.shaker) kit.shaker(t, v.shaker * (s & 1 ? 0.9 : 0.5), { rate: loose, pan: -0.35 });
    if (v.ride && (s & 1) === 0) kit.ride(t, v.ride * (s & 2 ? 0.85 : 0.5), { pan: 0.35 });
    if (v.clap && (s & 7) === 4) kit.clap(t, v.clap * 0.42, { room: 0.35 });
    if (v.perc && PERC[index & 3].includes(s)) kit.block(t, v.perc * 0.3, s & 1 ? { pan: -0.4, echo: 0.35 } : { pan: 0.4, rate: 1.5, echo: 0.35 });
    if (!fill) return;
    kit.clap(t, 0.06 + 0.26 * (s / 15) ** 2, { rate: 1.15, room: 0.2 });
    for (const [step, rate, pan] of TOM_FILL) if (step === s) kit.tom(t, 0.42, { rate, pan, room: 0.25 });
  }

  /** The lead's previous note, which the next one slides from. */
  let lastLead = 69;
  function playTunes({ chord, levels: v, index, bassline, theme, counter }: Bar, s: number, t: number): void {
    if (v.bass) for (const [step, up] of BASS[bassline]) if (step === s) voices.bass(t, chord.root + up, v.bass * ((s & 3) === 2 ? 1 : 0.76), v.bassCut);
    if (v.arp) voices.arp(t, rung(chord, ARP[s]), v.arp * (s % 3 === 0 ? 1 : 0.68), v.arpCut, 0.6 * Math.sin(s * 1.9));
    if (v.stab && STABS[index & 3].includes(s)) voices.stab(t, chord.stab, v.stab, 900 + 0.5 * v.bassCut);
    if (v.bell) for (const [step, i] of BELLS[index & 7]) if (step === s) voices.bell(t, rung(chord, i) + 12, v.bell, step & 2 ? 0.5 : -0.5);
    if (v.strings) for (const n of counter) if (n.step === s) voices.strings(t, n.note, n.steps, v.strings);
    if (v.lead) for (const n of theme) if (n.step === s) {
      voices.lead(t, n.note, n.steps, v.lead, lastLead);
      lastLead = n.note;
    }
  }

  /** One-off ship sounds that start during step `k`. */
  function playMarks(k: number, t: number): void {
    const from = k * STEP, during = (at: number): boolean => at >= from && at < from + STEP;
    // A fly-past swells before the ship arrives, so it is scheduled a second (8 steps) early.
    const LEAD_IN = 8 * STEP;
    for (const at of marks.pass) if (during(at - LEAD_IN)) ship.flyPast(t + at - from, 0.75);
    if (during(marks.touchdown)) ship.touchdown(t + marks.touchdown - from, 0.5);
  }

  function setBar(b: number, t: number): void {
    const { chord, levels: v } = BARS[b];
    voices.setPad(t, chord, v.pad, v.padCut, v.sub);
  }

  return {
    master: rack.master,
    setBar,
    playStep(k, t) {
      const b = Math.floor(k / BAR_STEPS), s = k % BAR_STEPS, bar = BARS[b];
      if (s === 0) {
        setBar(b, t);
        if (bar.riser) riser(t, bar.riser * BAR_STEPS * STEP);
        if (bar.drop) boom(t, 0.4);
      }
      playDrums(bar, s, t);
      playTunes(bar, s, t);
      ship.follow(t, hear(k * STEP));
      playMarks(k, t);
    },
  };
}
