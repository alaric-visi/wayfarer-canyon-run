// The score as data: chords, tunes, patterns and the ten sections that follow the flight. No sound is made here.
import { LOOP } from "../config";
import { lerp } from "../math";

const BPM = 120;
/** Length of one 16th-note step in seconds. */
export const STEP = 60 / BPM / 4;
export const BAR_STEPS = 16;

/** MIDI note number to frequency in Hz. */
export const hz = (note: number): number => 440 * 2 ** ((note - 69) / 12);

// ---------- harmony ----------
/** `pad` is voiced so that each chord moves only a little to the next; `run` is the arpeggio's ladder of notes. */
export interface Chord { root: number; pad: readonly number[]; stab: readonly number[]; run: readonly number[] }

const CHORDS = {
  Am: { root: 33, pad: [45, 52, 55, 59, 60], stab: [57, 60, 64, 67], run: [57, 60, 64, 67, 72] },
  F: { root: 29, pad: [41, 52, 55, 57, 60], stab: [57, 60, 64, 65], run: [57, 60, 65, 69, 72] },
  C: { root: 36, pad: [43, 52, 55, 60, 62], stab: [55, 60, 64, 67], run: [55, 60, 64, 67, 72] },
  G: { root: 31, pad: [43, 50, 55, 59, 62], stab: [55, 59, 62, 67], run: [55, 59, 62, 67, 71] },
  Dm: { root: 38, pad: [41, 50, 53, 57, 64], stab: [57, 60, 62, 65], run: [57, 62, 65, 69, 74] },
  E: { root: 28, pad: [40, 50, 56, 59, 64], stab: [56, 59, 62, 64], run: [56, 59, 64, 68, 71] },
} as const satisfies Record<string, Chord>;
type ChordName = keyof typeof CHORDS;

// ---------- tunes ----------
export interface Note { step: number; note: number; steps: number }
const tune = (...notes: readonly (readonly [step: number, note: number, steps: number])[]): Note[] =>
  notes.map(([step, note, steps]) => ({ step, note, steps }));

/** The eight-bar theme, over the chords in THEME_CHORDS. */
const THEME_CHORDS: readonly ChordName[] = ["Am", "F", "C", "G", "Am", "F", "Dm", "E"];
const THEME: readonly (readonly Note[])[] = [
  tune([0, 69, 6], [6, 76, 6], [12, 74, 4]),
  tune([0, 72, 8], [8, 69, 4], [12, 72, 4]),
  tune([0, 76, 6], [6, 79, 6], [12, 76, 4]),
  tune([0, 74, 10], [10, 71, 2], [12, 74, 4]),
  tune([0, 76, 6], [6, 81, 6], [12, 79, 4]),
  tune([0, 77, 6], [6, 76, 2], [8, 72, 8]),
  tune([0, 74, 6], [6, 77, 6], [12, 76, 4]),
  tune([0, 76, 8], [8, 71, 4], [12, 68, 4]),
];
/** A slower second line that answers the theme from underneath. */
const COUNTER: readonly (readonly Note[])[] = [
  tune([0, 60, 8], [8, 64, 8]), tune([0, 65, 8], [8, 64, 8]), tune([0, 67, 8], [8, 64, 8]), tune([0, 62, 8], [8, 67, 8]),
  tune([0, 64, 8], [8, 60, 8]), tune([0, 60, 8], [8, 57, 8]), tune([0, 62, 8], [8, 65, 8]), tune([0, 64, 8], [8, 62, 8]),
];

// ---------- patterns ----------
/** Bass figures as [step, semitones above the root]. */
export const BASS: readonly (readonly (readonly [number, number])[])[] = [
  [[2, 0], [3, 0], [6, 0], [7, 0], [10, 0], [11, 0], [14, 0], [15, 0]],
  [[2, 0], [3, 12], [6, 0], [7, 7], [10, 0], [11, 12], [13, 0], [14, 12]],
];
/** Which rung of the chord's ladder the arpeggio plays on each step (5 and up are an octave higher). */
export const ARP: readonly number[] = [0, 2, 4, 1, 3, 5, 2, 4, 6, 3, 1, 4, 2, 5, 3, 7];
export const STABS: readonly (readonly number[])[] = [[3, 10], [6, 13], [3, 11], [7]];
export const PERC: readonly (readonly number[])[] = [[3, 11], [6, 14], [3, 9, 14], [7, 11]];
/** Bell phrases as [step, rung of the chord's ladder]. */
export const BELLS: readonly (readonly (readonly [number, number])[])[] = [
  [[0, 0], [3, 1], [6, 2]], [], [[0, 4], [4, 2]], [], [[0, 1], [3, 3], [10, 4]], [], [[2, 4], [6, 3], [8, 1]], [],
];

/** The note on a rung of a chord's ladder, carrying on upward by octaves past the top. */
export const rung = (chord: Chord, i: number): number => chord.run[i % chord.run.length] + 12 * Math.floor(i / chord.run.length);

// ---------- sections ----------
const SILENT = {
  pad: 0, padCut: 700, sub: 0, strings: 0, lead: 0, arp: 0, arpCut: 900, stab: 0, bell: 0, bass: 0, bassCut: 400,
  kick: 0, hat: 0, openHat: 0, shaker: 0, ride: 0, clap: 0, perc: 0,
};
/** Level of every part (0 = silent), and filter cutoffs in Hz. */
export type Levels = typeof SILENT;

interface Section {
  bars: number;
  /** One chord per bar, repeating. */
  chords: readonly ChordName[];
  /** A fixed level, or [start, end] to move evenly through the section. */
  parts: { readonly [P in keyof Levels]?: number | readonly [number, number] };
  /** Which bass figure to use. */
  bassline?: number;
  /** Open with a crash and a low boom. */
  drop?: boolean;
  /** Spend the last bar on a drum fill, with noise rising through the bars before the end. */
  build?: number;
}

const SECTIONS: readonly Section[] = [
  { // 0 s: engines light and the ship lifts off the pad
    bars: 5, chords: ["Am", "Am", "F", "F", "G"], build: 3,
    parts: { pad: [0.3, 0.5], padCut: [450, 1000], sub: 0.5, strings: [0, 0.4], arp: [0.1, 0.5], arpCut: [350, 1100], hat: [0, 0.3] },
  },
  { // 10 s: away down the canyon
    bars: 8, chords: ["Am", "Am", "F", "F", "C", "C", "G", "G"],
    parts: { pad: 0.24, padCut: 800, kick: 1, hat: 0.5, openHat: 0.4, shaker: [0, 0.4], bass: 0.8, bassCut: [320, 620], arp: [0.35, 0.5], arpCut: [600, 1400], bell: [0, 0.4] },
  },
  { // 26 s: between the walls and under the arch
    bars: 8, chords: THEME_CHORDS,
    parts: { pad: 0.26, padCut: 900, strings: [0.3, 0.6], kick: 1, hat: 0.5, openHat: 0.5, shaker: 0.4, clap: 0.6, perc: 0.45, bass: 0.8, bassCut: [600, 900], stab: 0.55, arp: 0.4, arpCut: [900, 1500], bell: 0.4 },
  },
  { // 42 s: climbing out toward the mesa
    bars: 4, chords: ["F", "G", "Am", "E"], build: 4,
    parts: { pad: [0.34, 0.55], padCut: [900, 2400], strings: [0.5, 0.8], kick: 0.95, hat: 0.55, shaker: 0.5, clap: 0.5, bass: 0.7, bassCut: [800, 350], stab: 0.6, arp: [0.4, 0.75], arpCut: [1200, 3600] },
  },
  { // 50 s: over the crest – the theme arrives
    bars: 8, chords: THEME_CHORDS, drop: true, bassline: 1,
    parts: { pad: 0.3, padCut: 1300, strings: 0.55, lead: 0.8, kick: 1, hat: 0.55, openHat: 0.55, shaker: 0.4, ride: 0.3, clap: 0.7, perc: 0.35, bass: 0.85, bassCut: [900, 1250], arp: 0.35, arpCut: 1600 },
  },
  { // 66 s: low over the lake, everything mirrored and more open
    bars: 8, chords: THEME_CHORDS,
    parts: { pad: 0.34, padCut: 1200, strings: 0.6, kick: 0.95, hat: 0.4, openHat: 0.4, shaker: 0.5, clap: 0.5, perc: 0.5, bass: 0.8, bassCut: [1100, 700], stab: 0.4, arp: 0.55, arpCut: [1100, 1900], bell: 0.65 },
  },
  { // 82 s: the drums fall away among the rock spires
    bars: 4, chords: ["F", "C", "Dm", "E"], build: 4,
    parts: { pad: [0.55, 0.7], padCut: [1300, 2800], sub: 0.35, strings: [0.7, 0.9], hat: [0, 0.3], arp: [0.35, 0.8], arpCut: [900, 3800], bell: 0.7 },
  },
  { // 90 s: the fast run home, theme at full strength
    bars: 12, chords: THEME_CHORDS, drop: true, bassline: 1,
    parts: { pad: 0.32, padCut: 1500, strings: 0.65, lead: 0.9, kick: 1, hat: 0.6, openHat: 0.6, shaker: 0.45, ride: 0.4, clap: 0.75, perc: 0.4, bass: 0.9, bassCut: [1000, 1500], stab: 0.35, arp: 0.42, arpCut: [1500, 2200], bell: 0.35 },
  },
  { // 114 s: braking for the pad
    bars: 4, chords: ["Am", "F", "C", "G"],
    parts: { pad: [0.32, 0.45], padCut: [1200, 800], strings: 0.5, kick: 0.9, hat: [0.5, 0.25], openHat: [0.4, 0], shaker: 0.3, bass: [0.75, 0.5], bassCut: [800, 300], arp: [0.4, 0.3], arpCut: [1500, 800], bell: 0.5 },
  },
  { // 122 s: down through the dust; the chord comes home at the moment of touchdown
    bars: 7, chords: ["F", "F", "Dm", "G", "E", "Am", "Am"],
    parts: { pad: [0.5, 0.3], padCut: [1000, 450], sub: 0.5, strings: [0.5, 0.1], hat: [0.2, 0], arp: [0.3, 0.1], arpCut: [900, 350], bell: [0.5, 0.2] },
  },
];

export interface Bar {
  /** Position within its section, which the repeating patterns count from. */
  index: number;
  chord: Chord;
  levels: Levels;
  theme: readonly Note[];
  counter: readonly Note[];
  bassline: number;
  drop: boolean;
  /** The bar is a drum fill leading into the next section. */
  fill: boolean;
  /** Bars of rising noise that begin here (0 = none). */
  riser: number;
}

function sectionBars({ bars, chords, parts, bassline = 0, drop = false, build = 0 }: Section): Bar[] {
  return Array.from({ length: bars }, (_, i) => {
    const levels = { ...SILENT };
    for (const part of Object.keys(parts) as (keyof Levels)[]) {
      const v = parts[part] ?? 0;
      levels[part] = typeof v === "number" ? v : lerp(v[0], v[1], i / (bars - 1));
    }
    const chord = chords[i % chords.length], onTheme = chords === THEME_CHORDS;
    return {
      index: i, chord: CHORDS[chord], levels, bassline,
      theme: onTheme ? THEME[i % THEME.length] : [],
      // Away from the theme the second line simply holds the chord's third and fifth.
      counter: onTheme ? COUNTER[i % COUNTER.length] : tune([0, CHORDS[chord].run[1], 8], [8, CHORDS[chord].run[2], 8]),
      drop: drop && i === 0,
      fill: build > 0 && i === bars - 1,
      riser: build > 0 && i === bars - build ? build : 0,
    };
  });
}

export const BARS: readonly Bar[] = SECTIONS.flatMap(sectionBars);
export const STEPS = BARS.length * BAR_STEPS;

// The flight takes its time from the music, so a score of any other length would drift out of step with it.
if (STEPS * STEP !== LOOP) throw new Error(`The score lasts ${STEPS * STEP} s but the flight lasts ${LOOP} s`);
