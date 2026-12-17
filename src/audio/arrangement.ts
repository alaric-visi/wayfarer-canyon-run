// Soundtrack score: minimal techno at 120 BPM; 68 bars = exactly one 136 s loop (LOOP).

export const BPM = 120;
/** Length of one 16th-note step in seconds. */
export const STEP = 60 / BPM / 4;
/** Steps in the whole loop; STEPS * STEP must equal LOOP so music and flight stay locked. */
export const STEPS = 68 * 16;

/** MIDI note number to frequency in Hz. */
export const hz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

export type ChordName = "Am" | "F" | "G";
export interface Chord { pad: number[]; stab: number[]; root: number }

export const CHORDS: Record<ChordName, Chord> = {
  Am: { pad: [45, 52, 55, 59, 60], stab: [57, 60, 64, 67], root: 33 },
  F: { pad: [41, 48, 55, 57, 60], stab: [53, 57, 60, 64], root: 29 },
  G: { pad: [43, 50, 55, 59, 62], stab: [55, 59, 62, 67], root: 31 },
};

/** Steps (0–15) within a bar on which each part plays. */
export const BASS: number[][] = [[2, 3, 6, 7, 10, 11, 14, 15], [2, 6, 7, 10, 13, 14]];
export const STABS: number[][] = [[3, 10], [6, 13], [3, 11], [7]];
export const PERC: number[][] = [[3, 11], [6, 14], [3, 9, 14], [7, 11]];
/** Bell phrases as [step, MIDI note] pairs. */
export const BELLS: [number, number][][] = [
  [[0, 69], [3, 72], [6, 76]],
  [[0, 74], [4, 72]],
  [[0, 69], [3, 72], [10, 79]],
  [[2, 76], [6, 74], [8, 72]],
];

/** Levels and settings for one bar. Zero means the part is silent. */
export interface BarMix {
  chord: ChordName;
  pad: number;
  padCut: number;
  sub: number;
  kick: number;
  /** Kicks play on steps below this (8 drops the second half of the bar). */
  kickTo: number;
  hat: number;
  ohat: number;
  ride: number;
  clap: number;
  roll: number;
  perc: number;
  bass: number;
  /** Bass filter cutoff in Hz. */
  cut: number;
  /** Which bass pattern (index into BASS). */
  alt: number;
  stab: number;
  bell: number;
}

const BASE: BarMix = {
  chord: "Am", pad: 0.3, padCut: 700, sub: 0, kick: 0, kickTo: 16, hat: 0, ohat: 0, ride: 0,
  clap: 0, roll: 0, perc: 0, bass: 0, cut: 400, alt: 0, stab: 0, bell: 0,
};
const mix = (o: Partial<BarMix>): BarMix => ({ ...BASE, ...o });

// The arrangement follows the flight: pad and lift-off riser, the groove kicks in as the ship
// accelerates, a build into the drop at the mesa crest, a breakdown in the spire field, and an
// outro that settles back into the opening pad so the loop is seamless.
export function arrangement(b: number): BarMix {
  if (b < 5) return mix({ pad: 0.22 + 0.05 * b, padCut: 500 + 60 * b, sub: 0.5, hat: b >= 3 ? 0.18 : 0 });
  if (b < 13) return mix({ kick: 1, hat: 0.5, ohat: 0.45, bass: 0.75, cut: 340 + 30 * (b - 5), pad: 0.2 });
  if (b < 21) return mix({ kick: 1, hat: 0.55, ohat: 0.5, clap: 0.6, perc: 0.45, bass: 0.8, cut: 600 + 35 * (b - 13), stab: 0.6, pad: 0.2, padCut: 800 });
  if (b < 25) {
    return mix({
      chord: b < 23 ? "F" : "G", kick: 1, kickTo: b === 24 ? 8 : 16, hat: 0.6, ohat: 0.2, perc: 0.4, bass: 0.7,
      cut: 800 - 110 * (b - 21), stab: 0.7, pad: 0.32, padCut: 900 + 200 * (b - 21), roll: b >= 23 ? (b - 22) * 0.3 : 0,
    });
  }
  if (b < 33) return mix({ kick: 1, hat: 0.6, ohat: 0.55, clap: 0.7, perc: 0.5, bass: 0.85, cut: 900 + 50 * (b - 25), stab: 0.65, bell: 0.5, pad: 0.18, padCut: 900 });
  if (b < 41) {
    return mix({
      kick: 1, hat: 0.6, ohat: 0.5, ride: 0.35, clap: 0.7, perc: 0.55, bass: 0.85, cut: 1250 - 40 * (b - 33),
      alt: 1, stab: 0.5, bell: 0.55, pad: 0.18, padCut: 1000,
    });
  }
  if (b < 45) return mix({ chord: b < 43 ? "F" : "G", hat: 0.15, pad: 0.5, padCut: 1600, sub: 0.25, stab: 0.55, bell: 0.6, roll: b === 44 ? 0.6 : 0 });
  if (b < 57) {
    return mix({
      kick: 1, hat: 0.65, ohat: 0.6, ride: 0.4, clap: 0.75, perc: 0.6, bass: 0.9,
      cut: 1000 + 500 * Math.sin((b - 45) / 12 * Math.PI), alt: (b >> 2) & 1, stab: 0.6, bell: 0.5, pad: 0.2, padCut: 1000,
    });
  }
  if (b < 61) return mix({ kick: 1, hat: 0.5, ohat: 0.4, perc: 0.35, bass: 0.7, cut: 800 - 100 * (b - 57), stab: 0.4, pad: 0.25, padCut: 800 });
  return mix({ pad: 0.3 - 0.01 * (b - 61), padCut: 900 - 50 * (b - 61), sub: 0.45, hat: b < 64 ? 0.14 : 0, stab: b < 63 ? 0.35 : 0 });
}
