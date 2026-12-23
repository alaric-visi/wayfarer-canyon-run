// Quality tiers: picks a starting point for this machine, then steps down if frames run long.

export interface Tier {
  name: "high" | "medium" | "low" | "minimum";
  /** Upper limits on device pixel ratio and on total pixels. */
  ratio: number;
  pixels: number;
  /** Multisample count for the main frame. */
  samples: number;
  shadow: number;
  bloom: boolean;
  /** Render mirrored scenery in the lake (otherwise it reflects only the sky). */
  mirror: boolean;
  /** Multiplies the draw distance of boulders and scrub. */
  reach: number;
}

const TIERS: readonly Tier[] = [
  { name: "high", ratio: 2, pixels: 3.7e6, samples: 4, shadow: 2048, bloom: true, mirror: true, reach: 1 },
  { name: "medium", ratio: 1.5, pixels: 2.1e6, samples: 4, shadow: 2048, bloom: true, mirror: true, reach: 0.8 },
  { name: "low", ratio: 1, pixels: 1.3e6, samples: 2, shadow: 1024, bloom: true, mirror: false, reach: 0.55 },
  { name: "minimum", ratio: 1, pixels: 0.8e6, samples: 0, shadow: 1024, bloom: false, mirror: false, reach: 0.35 },
];

/** Frames longer than this on average mean the machine is not keeping up. */
const SLOW_FRAME = 0.022;

/** A tier requested in the address, such as `?quality=low`; -1 if none. */
const askedTier = (): number => TIERS.findIndex(t => t.name === new URLSearchParams(location.search).get("quality"));

function guessTier(gl: WebGL2RenderingContext | WebGLRenderingContext): number {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  if (/swiftshader|llvmpipe|software/i.test(gpu)) return 3;
  if (matchMedia("(pointer: coarse)").matches || Math.min(innerWidth, innerHeight) < 700 || /mali|adreno/i.test(gpu)) return 2;
  // Integrated graphics that share system memory start one step down.
  return /intel|radeon\(tm\) graphics|vega/i.test(gpu) ? 1 : 0;
}

export interface Quality {
  readonly tier: Tier;
  /** Feed every frame's duration in seconds; calls `onChange` whenever the tier changes. */
  sample(dt: number): void;
}

export function createQuality(gl: WebGL2RenderingContext | WebGLRenderingContext, onChange: () => void): Quality {
  const asked = askedTier(), lowest = TIERS.length - 1;
  let index = asked >= 0 ? asked : guessTier(gl), settled = asked >= 0 || index === lowest;
  let age = 0, sum = 0, frames = 0, slowWindows = 0;
  /** Where stepping down began, and how long frames took there. */
  let start: { index: number; frame: number } | null = null;

  const moveTo = (i: number): void => {
    index = i;
    age = slowWindows = 0;
    onChange();
  };
  /** Looks at the average frame time over one window of half a second or more. */
  const judge = (frame: number): void => {
    if (index === lowest) {
      settled = true;
      // No faster even here? Then the browser is capping the frame rate (to save power, say), not struggling.
      if (start && frame > start.frame * 0.85) moveTo(start.index);
      return;
    }
    slowWindows = frame > SLOW_FRAME ? slowWindows + 1 : 0;
    // React at once to a machine that is slow from the start; later, ignore a single hiccup.
    if (slowWindows < (age < 6 ? 1 : 3)) return;
    start ??= { index, frame };
    moveTo(index + 1);
  };

  return {
    get tier() { return TIERS[index]; },
    sample(dt) {
      if (settled) return;
      age += dt;
      if (age < 0.6) return; // let start-up or the last change settle
      sum += dt;
      frames++;
      if (sum < 0.5 || frames < 6) return;
      const frame = sum / frames;
      sum = frames = 0;
      judge(frame);
    },
  };
}
