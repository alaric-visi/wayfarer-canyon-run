// The pitched instruments. Each takes a start time, a note and a level, and cleans up after itself.
import { hz, STEP, type Chord } from "./arrangement";
import { chain, hold, strike, unplugAfter, type Rack } from "./rack";

export interface Voices {
  /** Retunes the held pad and sub to a chord and moves them toward new levels. */
  setPad(t: number, chord: Chord, pad: number, cutoff: number, sub: number): void;
  bass(t: number, note: number, level: number, cutoff: number): void;
  arp(t: number, note: number, level: number, cutoff: number, pan: number): void;
  stab(t: number, notes: readonly number[], level: number, cutoff: number): void;
  bell(t: number, note: number, level: number, pan: number): void;
  strings(t: number, note: number, steps: number, level: number): void;
  /** `from` is the note to slide in from. */
  lead(t: number, note: number, steps: number, level: number, from: number): void;
}

export function createVoices(rack: Rack): Voices {
  const { ctx, gain, filter, pan, osc, saturate, channel, bus: { music } } = rack, t0 = ctx.currentTime;

  /** Starts an oscillator that stops by itself. */
  const tone = (type: OscillatorType, note: number, t: number, len: number, detune = 0): OscillatorNode => {
    const o = osc(type, hz(note), detune);
    o.start(t);
    o.stop(t + len);
    return o;
  };
  const drift = (rate: number, depth: number, target: AudioParam): void => {
    const o = osc("sine", rate);
    chain(o, gain(depth)).connect(target);
    o.start(t0);
  };

  // Pad: five notes, each three saws spread left, centre and right, breathing through slowly wandering filters.
  const padCut = filter("lowpass", 600, 0.8), padLevel = gain(0);
  chain(padCut, padLevel, channel(music, 0.55, 0));
  drift(0.061, 260, padCut.frequency);
  drift(0.23, 90, padCut.frequency);
  const padSides = [-1, 0, 1].map(side => {
    const level = gain(0.1);
    chain(level, pan(side * 0.85), padCut);
    return { side, level };
  });
  const padNotes = Array.from({ length: 5 }, () => padSides.map(({ side, level }) => {
    const o = osc("sawtooth", 110, side * 10);
    o.connect(level);
    o.start(t0);
    return o;
  }));
  const sub = osc("sine", 55), subLevel = gain(0);
  chain(sub, subLevel, music);
  sub.start(t0);

  const bassOut = saturate(2.2);
  chain(bassOut, gain(0.21), music);

  const arpOut = channel(music, 0.15, 0.45), stabOut = channel(music, 0.4, 0.8), bellOut = channel(music, 0.6, 0.6);
  const stringsOut = channel(music, 0.6, 0), leadOut = channel(music, 0.4, 0.4);

  const vibrato = osc("sine", 5.3);
  vibrato.start(t0);

  return {
    setPad(t, chord, level, cutoff, subLevelTo) {
      padLevel.gain.setTargetAtTime(level, t, 0.7);
      padCut.frequency.setTargetAtTime(cutoff, t, 1.2);
      padNotes.forEach((saws, i) => saws.forEach(o => o.frequency.setTargetAtTime(hz(chord.pad[i]), t, 0.05)));
      // Keep the sub in the octave that small speakers can still hint at.
      sub.frequency.setTargetAtTime(hz(chord.root), t, 0.04);
      subLevel.gain.setTargetAtTime(subLevelTo * 0.16, t, 0.6);
    },

    bass(t, note, level, cutoff) {
      const len = STEP * 0.92, f = filter("lowpass", cutoff, 6), g = gain(0);
      f.frequency.setValueAtTime(cutoff * 3.4, t);
      f.frequency.exponentialRampToValueAtTime(cutoff, t + 0.09);
      hold(g, t, 0.004, level * 0.55, len * 0.65, len * 0.35);
      tone("sawtooth", note, t, len + 0.02).connect(f);
      tone("square", note, t, len + 0.02, 6).connect(f);
      chain(f, g, bassOut);
      const deep = tone("sine", note, t, len + 0.02);
      chain(deep, gain(0.8), g);
      unplugAfter(deep, g);
    },

    arp(t, note, level, cutoff, side) {
      const f = filter("lowpass", cutoff, 5), g = gain(0), out = pan(side), saw = tone("sawtooth", note, t, 0.24, -5);
      f.frequency.setValueAtTime(cutoff * 2.6, t);
      f.frequency.exponentialRampToValueAtTime(cutoff * 0.7, t + 0.14);
      strike(g, t, 0.003, level * 0.24, 0.2);
      saw.connect(f);
      tone("square", note, t, 0.24, 5).connect(f);
      chain(f, g, out, arpOut);
      unplugAfter(saw, out);
    },

    stab(t, notes, level, cutoff) {
      const f = filter("lowpass", cutoff, 3), g = gain(0);
      for (const side of [-1, 1]) {
        const place = pan(side * 0.6);
        place.connect(f);
        for (const note of notes) {
          const saw = tone("sawtooth", note, t, 0.4, side * 9);
          saw.connect(place);
          unplugAfter(saw, g);
        }
      }
      f.frequency.setValueAtTime(cutoff * 2.4, t);
      f.frequency.exponentialRampToValueAtTime(cutoff * 0.6, t + 0.2);
      strike(g, t, 0.003, level * 0.25, 0.28);
      chain(f, g, stabOut);
    },

    // A sine whose pitch is shaken by a second one 3.5 times higher, less and less as it rings.
    bell(t, note, level, side) {
      const f = hz(note), carrier = tone("sine", note, t, 1.6), shaker = osc("sine", f * 3.5), depth = gain(0), g = gain(0), out = pan(side);
      depth.gain.setValueAtTime(f * 2, t);
      depth.gain.exponentialRampToValueAtTime(f * 0.04, t + 0.6);
      chain(shaker, depth).connect(carrier.frequency);
      shaker.start(t);
      shaker.stop(t + 1.6);
      strike(g, t, 0.002, level * 0.32, 1.4);
      chain(carrier, g, out, bellOut);
      unplugAfter(carrier, out);
    },

    strings(t, note, steps, level) {
      const len = steps * STEP, f = filter("lowpass", 1100, 0.5), g = gain(0);
      f.frequency.setValueAtTime(1100, t);
      f.frequency.linearRampToValueAtTime(2300, t + len * 0.7);
      hold(g, t, 0.22, level * 0.12, len, 0.35);
      for (const side of [-1, 0, 1]) {
        const saw = tone("sawtooth", note, t, len + 0.4, side * 13);
        chain(saw, pan(side * 0.7), f);
        unplugAfter(saw, g);
      }
      chain(f, g, stringsOut);
    },

    lead(t, note, steps, level, from) {
      const len = steps * STEP * 0.94, f = filter("lowpass", 1400, 1.6), g = gain(0), sway = gain(0);
      f.frequency.setValueAtTime(1400, t);
      f.frequency.linearRampToValueAtTime(4200, t + 0.05);
      f.frequency.setTargetAtTime(2400, t + 0.05, 0.22);
      // Vibrato comes in only once a note has been held a while, as a player would do it.
      sway.gain.setValueAtTime(0, t + 0.22);
      sway.gain.linearRampToValueAtTime(11, t + 0.6);
      vibrato.connect(sway);
      hold(g, t, 0.014, level * 0.15, len, 0.16);
      for (const [type, octave, detune, mix] of [["sawtooth", 0, -7, 0.7], ["sawtooth", 0, 7, 0.7], ["square", -12, 0, 0.4]] as const) {
        const o = tone(type, note + octave, t, len + 0.2, detune);
        o.frequency.setValueAtTime(hz(from + octave), t);
        o.frequency.exponentialRampToValueAtTime(hz(note + octave), t + 0.045);
        sway.connect(o.detune);
        chain(o, gain(mix), f);
        if (octave) o.onended = () => { vibrato.disconnect(sway); g.disconnect(); };
      }
      chain(f, g, leadOut);
    },
  };
}
