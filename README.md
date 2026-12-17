# Wayfarer Canyon Run

**Wayfarer Canyon Run is a non-interactive procedural 3D animated scene** built with Three.js, GLSL, and the Web Audio API. There is no gameplay, steering, or user interaction beyond toggling the synchronized generative soundtrack (`M` key or the corner button).

A swing-wing courier lifts off vertically from desert Pad 07, transitions to forward flight, banks through a terraced canyon past a natural rock arch, skims across a lake and a valley of rock spires, and returns to land on a seamless **136-second loop** across **18 camera setups**. Everything—geometry, textures, shaders, terrain lighting, and audio—is synthesized in code with zero external network assets at runtime.

![Pad 07 VTOL liftoff with chasing perimeter lights, hangar, comms mast, and banded gas-giant moon](docs/screenshots/01-pad-liftoff.png)

## Screenshots

| Canyon Chase | Natural Arch Fly-Through |
| :---: | :---: |
| ![Ship banking through stratified canyon walls](docs/screenshots/02-canyon-chase.png) | ![Ship passing beneath the procedural rock arch](docs/screenshots/03-arch-flythrough.png) |

| Lake & Rock Spires |
| :---: |
| ![Low-altitude pass over rippled water with swept wings and engine plumes](docs/screenshots/04-lake-spires.png) |

---

## Technical Architecture

### 1. Procedural World, Terrain & Baked Lighting (`src/world.ts`, `src/terrain.ts`)

- **Heightfield & Canyon Carving**: A `4400 m × 4400 m` world is sampled onto a `449 × 449` grid (`~9.8 m` cell spacing). Multi-octave seeded 2D gradient noise (`makeNoise`, `fbm` in `src/math.ts`) shapes mesas (`plateau = 176 m`, `plains = 58 m`), `15 m` sedimentary terraces, three open valley `ZONES`, an outer mountain rim, and a flattened pad site at `(0, 1100)`. The canyon corridor is carved directly from distance-to-route queries against a closed centripetal `THREE.CatmullRomCurve3` (`ROUTE`, 21 control points) using polynomial smooth-minimum blending (`smin`).
- **Tiled Mesh & Frustum Culling**: The terrain buffer is split into `8 × 8` tiles sharing continuous precomputed vertex normals (`computeVertexNormals`) so off-screen terrain tiles can be frustum-culled individually.
- **CPU-Baked Terrain Shadows & AO**: At startup, each grid vertex marches up to 56 steps toward `SUN_DIR` (`[-0.683, 0.454, -0.573]`) to bake soft terrain self-shadowing (`lit`), combined with a 9-tap separable box-blur ambient occlusion pass (`ao`).
- **Stratified Rock Shader**: `makeGroundMaterial` hooks `MeshStandardMaterial.onBeforeCompile` to inject world-space multi-octave value noise and height-warped sedimentary rock strata bands (`uRockA`–`uRockD`) blended by cliff slope (`1.0 - normalize(vWNrm).y`) and attenuated by the per-vertex `aLight` attribute.
- **Landmarks & Water**:
  - **Rock Spires**: Up to 30 deterministic (`rng(7)`) tapered cylinders displaced with fBm and sinusoidal banding in `ZONES[2]`, kept clear of the flight corridor.
  - **Natural Arch**: A `TorusGeometry(84, 13)` spanning the canyon at `ARCH_AT = [1085, 10]`, organically displaced along vertex normals with 2D fBm.
  - **Lake**: A `1500 m × 1500 m` water plane at `y = 50 m` using a procedurally generated `128 × 128` summed-cosine-wave `DataTexture` normal map whose UV offset drifts continuously over time.

### 2. Procedural Ship & Flight Kinematics (`src/ship.ts`, `src/geometry.ts`, `src/flight.ts`)

- **Constructive Ship Geometry**: Built purely from Three.js primitives and two custom geometry helpers (`lathe` along nose-aft station coordinates `XS(s) = 10 - s`, and `roundedBox` via subdivided cube vertex projection):
  - Flattened lifting-body fuselage (`HULL = { r: 1.6, sy: 0.82, sz: 1.12 }`) with hull decals (`polygonOffset`), framed glass canopy, and dorsal spine.
  - Fixed wing gloves and articulated swing wings pivoting smoothly between `16°` (low-speed/hover) and `55°` (cruise), tapered in thickness from `0.22 m` at the root to `0.11 m` at the tip, with navigation lights.
  - Twin engine nacelles on pylons with canted vertical fins, double-flash anti-collision strobes, dynamic nozzle glow, and additive engine plumes.
  - Four belly VTOL lift vents and three telescoping landing-gear struts with hinged bay doors whose extension compensates for differing mount heights so all pads touch down level.
- **Flight Schedule (`LOOP = 136 s`)**:
  - `0–4 s`: Pad idle.
  - `4–10 s`: Vertical lift to `HOVER = 24 m` above deck (`LANDED_H = 2.712 m`).
  - `10–16 s`: Smooth acceleration into cruise using the integrated degree-6 polynomial `F6(u) = u⁴(u(u - 3) + 2.5)` (zero velocity at `u = 0`, unit velocity at `u = 1`).
  - `16–118 s`: Constant-speed cruise at `V = L / 108` along the `CatmullRomCurve3` arc-length parameterization.
  - `118–124 s`: Deceleration back to hover over the pad.
  - `124–136 s`: Vertical descent (`124–132 s`) and final pad settle.
- **Dynamic Banking**: Lateral centripetal acceleration `acc` is computed via central finite differences (`h = 0.9 s`), projected perpendicular to velocity and level-up, and combined with gravity (`9.81 m/s²`) to bank the ship smoothly into turns up to `72°`.

### 3. Camera Director & Base (`src/director.ts`, `src/base.ts`)

- **18 Scripted Camera Setups**: Driven by loop time `t` and flight state across 7 camera modes (`orbit`, `fixed`, `chase`, `front`, `high`, `side`, and ship-locked `shoulder`). Ground/aerial cameras clamp `pos.y >= heightAt(x, z) + 2.5` to prevent terrain clipping, while `fovK` dynamically widens the vertical FOV on viewports narrower than `16:9` (`DESIGN_ASPECT`).
- **Pad 07 & Base Props**: A `1024 × 1024` procedural `CanvasTexture` deck with concrete speckle and painted markings, 36 instanced chasing amber perimeter lights, a curved-roof hangar, three fuel tanks, a `32 m` comms mast with blinking beacon, floodlight poles, and a `220`-particle `Points` shader for radial VTOL vent dust scaled by hover power and altitude above the pad.

### 4. Sky, Lighting & Adaptive Quality (`src/sky.ts`, `src/app.ts`)

- **Sky Dome & IBL**: A custom `ShaderMaterial` sky sphere renders a power-curved horizon-to-zenith sky gradient, solar glow/disc, and a lit, banded gas-giant moon (`MOON_DIR`). `PMREMGenerator.fromScene` captures the sky dome plus a warm rock ground disc into `scene.environment` for physically based reflections on the ship and water.
- **Texel-Snapped Ship Shadow**: Because terrain shadows are baked, the real-time `DirectionalLight` (`PCFSoftShadowMap`) uses a tight `32 m × 32 m` shadow frustum (`ext = 16`) centered on the ship and snapped to whole shadow-map texels to eliminate shadow shimmer.
- **Adaptive Quality Tiers**: Starts at tier 0 (`2048×2048` shadow map, up to `2×` pixel ratio; or tier 2 on coarse pointers / `< 700 px` screens) and steps down automatically (`2048 / 1.5×` → `1024 / 1×`) if rolling frame times exceed `22 ms`.
- **Shader Precompilation**: `renderer.compileAsync(scene, camera)` runs up front (bounded by a `1500 ms` timeout) before starting the animation loop.

### 5. Clock-Locked Generative Soundtrack (`src/audio/arrangement.ts`, `src/audio/soundtrack.ts`, `src/audio/player.ts`)

- **1:1 Audio-Visual Lock**: Minimal techno score at `120 BPM` (`STEP = 0.125 s`, `68 bars × 16 steps = 1088 steps = 136.0 s === LOOP`). While enabled, `audio.clock()` (`ctx.currentTime - anchor - latency`) becomes the master clock for `render(clock)` so cuts, fly-pasts, and touchdown stay sample-accurate with the picture.
- **Look-Ahead Scheduler**: `audio.pump()` schedules 16th-note steps ahead (`0.3 s` foreground, `1.6 s` when `document.hidden` to survive background timer throttling) via both `requestAnimationFrame` and a `250 ms` `setInterval`.
- **Web Audio Synth Rig**: Built solely from `OscillatorNode`, `AudioBufferSourceNode` noise buffers, `BiquadFilterNode`, `StereoPannerNode`, `DelayNode`, `ConvolverNode`, and `DynamicsCompressorNode`:
  - **Drums & Sidechain**: Pitch-swept sine kick + transient click driving a `duck` gain bus (`0.3 → 1.0` over `0.26 s`), filtered-noise closed/open hats and ride, multi-burst bandpass claps/snare rolls, and triangle FM-ish percussion routed to delay.
  - **Melodic & Harmonic Voices**: Dual-oscillator (`sawtooth + sine`) resonant lowpass bassline, detuned sawtooth chord stabs, 10-voice detuned sawtooth pad modulated by a `0.06 Hz` LFO, sub-bass sine, and FM bells (`3.5×` carrier-to-modulator ratio with decaying modulation index).
  - **Space & Flight FX**: `3 s` procedurally generated stereo impulse-response reverb, dotted-eighth (`3 × STEP`) ping-pong delay, filtered-noise risers, sub-bass impacts, and Doppler-shifted fly-past whooshes pinned to `director.marks` (`pass`, `crest`, `touchdown`).

---

## Project Layout

| File | Responsibility |
| --- | --- |
| `index.html` | Minimal shell, WebGL status message, and soundtrack HUD button |
| `src/main.ts` | Boot sequence (paints status frame, initializes WebGL app) |
| `src/app.ts` | Renderer, lighting, texel-snapped shadows, adaptive quality tiers, render loop |
| `src/config.ts` | World dimensions, flight `ROUTE`, ship station constants, `LOOP = 136` |
| `src/math.ts` | Smoothstep/easing helpers, Mulberry32 PRNG, 2D gradient noise, and fBm |
| `src/geometry.ts` | Station-based `lathe` and `roundedBox` geometry builders |
| `src/world.ts` | Heightmap generation, canyon carving, ray-marched shadows, AO, spires, arch |
| `src/terrain.ts` | `8×8` tiled terrain meshes, GLSL rock strata shader, spires, arch, lake normals |
| `src/sky.ts` | Sky dome + gas-giant moon shader and PMREM environment map |
| `src/ship.ts` | Procedural courier mesh and per-frame control animation |
| `src/flight.ts` | Loop timeline, `F6` acceleration curve, dynamic turn banking, system controls |
| `src/director.ts` | 18 camera setups across 7 shot types and audio sync `Marks` |
| `src/base.ts` | Pad 07 canvas texture, chasing edge lights, base buildings, VTOL dust particles |
| `src/audio/arrangement.ts` | 68-bar score, chord voicings (`Am`, `F`, `G`), drum/bass/bell patterns |
| `src/audio/soundtrack.ts` | Web Audio synth rig, effects routing, and timed flight FX |
| `src/audio/player.ts` | Latency-compensated audio clock and look-ahead step scheduler |
| `src/style.css` | Full-viewport layout, light/dark theme tokens, accessible HUD chip |

---

## Local Development & Build

```bash
npm install
npm run dev        # Vite dev server with HMR at http://localhost:5173
npm run build      # Type-check (tsc --noEmit) and bundle into a single dist/index.html
npm run preview    # Serve the production build locally
npm run typecheck  # TypeScript check only
```

`npm run build` uses `vite-plugin-singlefile` to inline all JavaScript and CSS into a single self-contained `dist/index.html` (~556 kB) that can be opened directly from disk or hosted on any static server.

## Controls

- **M** or **Play/Mute soundtrack** button (bottom-right): Toggle the synchronized Web Audio soundtrack.
