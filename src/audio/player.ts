// Live playback: while the soundtrack is on, the audio clock drives the animation.
import { LOOP } from "../config";
import type { Director } from "../director";
import { BAR_STEPS, STEP, STEPS } from "./arrangement";
import { createListener } from "./ship-sound";
import { createSoundtrack, type Soundtrack } from "./soundtrack";

export interface AudioPlayer {
  readonly on: boolean;
  /** Loop time heard right now, compensating for output latency. */
  clock(): number;
  /** Starts (or resumes) playback in sync with the animation's `clock`. */
  enable(clock: number): Promise<void>;
  disable(): void;
  /** Schedules any steps due within the look-ahead window. Call often. */
  pump(): void;
}

type AudioContextCtor = typeof AudioContext;

export function createAudio(director: Director): AudioPlayer {
  let rig: { ctx: AudioContext; st: Soundtrack } | null = null;
  let on = false, anchor = 0, next = 0;
  const latency = (ctx: AudioContext): number => ctx.outputLatency || ctx.baseLatency || 0;

  const getRig = (): { ctx: AudioContext; st: Soundtrack } => {
    if (!rig) {
      const Ctor: AudioContextCtor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext: AudioContextCtor }).webkitAudioContext;
      const ctx = new Ctor();
      const st = createSoundtrack(ctx, director.marks, createListener(director));
      st.master.connect(ctx.destination);
      rig = { ctx, st };
    }
    return rig;
  };

  return {
    get on() { return on; },
    clock() {
      if (!rig) return 0;
      return rig.ctx.currentTime - anchor - latency(rig.ctx);
    },
    async enable(clock) {
      const { ctx, st } = getRig();
      await ctx.resume();
      const now = ctx.currentTime;
      anchor = now - clock - latency(ctx);
      next = Math.ceil((clock + 0.02) / STEP);
      st.setBar(Math.floor(clock % LOOP / (STEP * BAR_STEPS)), now);
      st.master.gain.cancelScheduledValues(now);
      st.master.gain.setTargetAtTime(0.85, now, 0.2);
      on = true;
    },
    disable() {
      if (!rig) return;
      const { ctx, st } = rig;
      on = false;
      const now = ctx.currentTime;
      st.master.gain.cancelScheduledValues(now);
      st.master.gain.setTargetAtTime(0, now, 0.08);
      setTimeout(() => { if (!on) void ctx.suspend(); }, 500);
    },
    pump() {
      if (!on || !rig) return;
      const { ctx, st } = rig;
      // Schedule further ahead when hidden, since timers are throttled in background tabs.
      const tNow = ctx.currentTime - anchor, ahead = document.hidden ? 1.6 : 0.3;
      if (next * STEP < tNow - 0.05) next = Math.ceil(tNow / STEP);
      while (next * STEP < tNow + ahead) {
        st.playStep(next % STEPS, anchor + next * STEP);
        next++;
      }
    },
  };
}
