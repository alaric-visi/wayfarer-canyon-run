# Wayfarer Canyon Run

**Wayfarer Canyon Run is a non-interactive procedural 3D animated scene** built with Three.js, GLSL, and the Web Audio API. There is no gameplay, manual flight control, or user interaction beyond toggling the synchronized generative soundtrack (`M` key or the corner button).

A swing-wing courier (`WF·07`) lifts off vertically from desert Pad 07, transitions into canyon flight, threads a natural rock arch, skims low across a reflective lake past rock spires, and returns to land on a seamless **136-second loop** across **18 scripted camera setups**. Every mesh, texture, shader, baked shadow map, particle ribbon, and musical voice is synthesized in code with zero external assets or network requests at runtime.

![Pad 07 VTOL liftoff with volumetric-style vent dust, hangar interior, tower, containers, and ringed gas giant](docs/screenshots/01-pad-liftoff.png)

## Screenshots

| Canyon Chase | Natural Arch Fly-Through |
| :---: | :---: |
| ![Ship banking through terraced canyon walls with shock-diamond exhausts, boulders, and scrub](docs/screenshots/02-canyon-chase.png) | ![Ship passing beneath the procedural rock arch casting shadows across the canyon floor](docs/screenshots/03-arch-flythrough.png) |

| Lake & Rock Spires |
| :---: |
| ![Low-altitude pass over planar lake reflections, shoreline foam, and wake spray](docs/screenshots/04-lake-spires.png) |

---

## Technical Architecture

### 1. Shared Detail Atlas (`src/detail-texture.ts`)

A single `512 × 512` tileable `RGBA` `DataTexture` (mipmapped, anisotropic) is synthesized at startup and shared across terrain, landmarks, clouds, the ringed gas giant, water ripples, ship/base weathering, and dust:

- **`R`**: 5-octave periodic Perlin-style gradient noise (`makeNoise(seed, period)`) for broad mounds and blotches.
- **`G`**: Dual-scale jittered Voronoi/cellular rock joints (`9×9` and `23×23`), modulated by a weathering mask so joints erode naturally without grid repetition.
- **`BA`**: Tangent-space surface normals derived from the combined height of mounds, joints, and tilted block faces.

### 2. Procedural Terrain, Adaptive LOD & Baked Visibility (`src/world.ts`, `src/terrain.ts`, `src/rock-material.ts`)

- **Hybrid Height Evaluation**: Broad mesa, basin, canyon-distance (`CARVE_RADIUS = 200 m`), and path-altitude fields are baked on a `449 × 449` grid (`4400 m × 4400 m`, `~9.8 m` cell spacing) and queried via 4-field Catmull-Rom `bicubic` interpolation. Analytical strata ledges (`STRATA = { period: TAU / 0.21, ledges: 3 }`), wall gullies (`ridge`), and terracing (`terrace`) are evaluated per sample so finer meshes reveal crisp geological edges.
- **Viewpoint-Driven Mesh Subdivision**: `planTiles` divides the map into `16 × 16` tiles (`275 m` each) and evaluates minimum distance to `LOOP × 2 = 272` sampled camera viewpoints:
  - `≤ 95 m`: `4×` subdivision (`~2.45 m` grid spacing)
  - `≤ 420 m`: `2×` subdivision (`~4.9 m` grid spacing)
  - `> 420 m`: `1×` coarse grid (`~9.8 m` spacing)
  - Each tile carries a `14 m` perimeter skirt and shared `tileIndex(n, stride)` index buffers so distant tiles thin dynamically (`THIN_AT = [300, 750]`) without cracking.
- **CPU-Baked Lighting (`aBake`)**: Every terrain and landmark vertex packs `[sun, sky, stone, instTint]` into a normalized `Uint8Array` `vec4`. `makeSun` marches logarithmically toward `SUN_DIR` against the terrain heightfield and performs analytical ray-cone/ray-ring tests against all 30 spires and the natural arch so landmarks cast soft shadows onto the canyon floor without extra runtime shadow passes. Sky openness combines local vertex concavity with `surroundAt` (a 9-tap separable box-blurred heightfield).
- **Custom Lambert Rock Shader (`src/rock-material.ts`)**: Extends `MeshLambertMaterial` (skipping PBR environment lookups for matte rock) with `textureGrad`-based cliff-wall projection, height-warped strata bands matching the geometric ledges, vertical desert varnish staining, wet cracked-mud shoreline transitions, dual-scale normal perturbation, and sky/ground bounce fill lighting gated by `vBake`.

### 3. Landmarks & Instanced Ground Scatter (`src/landmarks.ts`, `src/scatter.ts`)

- **Landmarks**: 30 deterministic (`rng(7)`) layered and vertically jointed rock spires with talus aprons (`weldSeam` normal welding), plus a canyon-spanning arch (`R = 84 m`, `tube = 13 m`, `leg = 46 m`) whose flared legs anchor into the canyon walls.
- **Instanced Scatter**: High-detail tiles (`detail ≥ 2`) populate small boulders (`far = 240 m`), large crags (`far = 900 m`), and 26-blade wind-swayed scrub tufts (`far = 230 m`), paired with sun-aligned soft ground-shadow quads (`shadowMaterial`). Whole tile batches cull by bounding sphere and shrink smoothly in the vertex shader (`FAR_FADE_GLSL`) before their cutoff distance.

### 4. Planar Lake Reflection, Bathymetry & Ship Wake (`src/water.ts`)

- **Decoupled Planar Reflection**: Uses Three.js `Reflector` (`960 × 540`, `2×` MSAA) with `onBeforeRender` detached so `lake.reflect()` runs *before* the main HDR render target opens (preventing tile-based GPU store/reload overhead), gated by camera distance (`≤ 900 m`) and frustum-sphere intersection.
- **Water Shading**: A `256 × 256` precomputed bathymetric `uDepth` texture (`MAX_DEPTH = 16 m`) drives exponential depth absorption, wet shore blending, animated shoreline lap foam, 420-power solar glitter facets, and a ship-heading wake cone with streaked spray when the ship flies within `26 m` of the water surface (`WORLD.water = 50 m`).

### 5. Atmosphere, Sky Dome & Shadow Tracking (`src/atmosphere.ts`, `src/sky.ts`, `src/sun.ts`)

- **Unified Atmospheric Haze**: `installHaze` patches `THREE.ShaderChunk.fog_*` globally so all fog-enabled built-in and custom shaders share `skyGradient` and height-exponential `applyHaze` (`HAZE = { density: 0.00042, base: 50, falloff: 0.0042 }`).
- **Sky & Ringed Gas Giant**: Drawn after opaque scenery (`renderOrder = 1`) to avoid shading occluded pixels. Features two drifting cloud layers (high streaked ice clouds + sun-lit cumulus puffs) and a tilted, ring-shadowed, grooved ringed gas giant (`MOON_DIR`), plus `PMREMGenerator` IBL captured from the same sky shader and a warm ground bounce disc.
- **Texel-Snapped Sun Shadows**: `createSun` keeps a `DirectionalLight` shadow frustum locked to whole shadow-map texels, dynamically switching between a tight `16 m` half-extent around the ship in flight and `92 m` when the camera is within `170 m` of Pad 07.

### 6. HDR Post-Processing & Adaptive Quality (`src/post.ts`, `src/quality.ts`)

- **HDR Pipeline**: Renders the main scene to a multisampled half-float target (`R11F_G11F_B10F` 32-bit packed float when `EXT_color_buffer_float` is available), extracts bright highlights via a brightness-weighted soft knee (`uKnee = 0.95`), computes 5-level dual-filter bloom and 22-tap dithered radial sun shafts (`SHAFTS_FS`), and finishes with Khronos PBR Neutral tone mapping, film contrast/split-tone grade, vignette, and animated dither grain.
- **Quality Tiers**: `createQuality` chooses an initial tier (`high`, `medium`, `low`, or `minimum`, overridable via `?quality=<tier>`) from GPU renderer info, pointer coarseness, and viewport size, then monitors rolling `0.5 s` frame-time windows and steps down if averages exceed `22 ms` (reverting if an external frame-rate cap makes stepping down ineffective).

| Tier | Max Ratio / Pixels | MSAA | Shadow Map | Bloom | Lake Mirror | Scatter Reach |
| --- | --- | --- | --- | --- | --- | --- |
| `high` | `2×` / `3.7M` | `4×` | `2048` | On | On | `1.0` |
| `medium` | `1.5×` / `2.1M` | `4×` | `2048` | On | On | `0.8` |
| `low` | `1×` / `1.3M` | `2×` | `1024` | On | Off | `0.55` |
| `minimum` | `1×` / `0.8M` | `0×` | `1024` | Off | Off | `0.35` |

### 7. Ship, Base, Flight & GPU Effects (`src/ship.ts`, `src/base.ts`, `src/effects.ts`, `src/mesh-kit.ts`, `src/surface.ts`, `src/flight.ts`, `src/director.ts`)

- **Static Mesh Merging & Procedural Weathering**: `MeshKit` normalizes and merges static sub-parts by material (`mergeGeometries`), while `weathered` patches `MeshStandardMaterial` in local space with staggered panel seams (`fwidth`-antialiased), panel tone variation, grime accumulation, and roughness modulation.
- **Courier `WF·07` & Pad 07**: Station-based `lathe` fuselage, dorsal spine louvres/conduits, articulated swing wings (`16°`–`55°` sweep) with flap actuator fairings, twin nacelles with spinning 16-blade intake fans and 18-petal nozzles, `WF·07` canvas-painted fin decals, 4 belly VTOL vents, and telescoping 3-leg landing gear with scissor links. Pad 07 features a `2048 × 2048` slabbed/scorched deck texture, 36 chasing amber edge lamps, vaulted hangar with stocked interior, 8-sided control tower, shipping containers, fuel tanks/piping, blast deflectors, 3 service vehicles, guy-wired comms mast with rotating dish, animated windsock, and 420-particle GPU VTOL dust.
- **GPU Airborne Effects**: Standing shock-diamond exhaust shaders (`createExhaust`), pre-computed wingtip vortex ribbon (`buildVapour`, intensity driven by bank `1 - st.up.y`), camera-velocity-stretched dust motes (`buildMotes`, 420 lines), and 46 instanced flapping/gliding birds (`buildBirds`) over the lake and spires.
- **Flight & Director**: Exact `136 s` loop (`F6` C² acceleration curve, central-difference lateral acceleration banking clamped to `72°`) viewed across 18 setups (`orbit`, `fixed`, `chase`, `front`, `high`, `side`, `shoulder`) with terrain clearance clamping and narrow-viewport FOV widening (`DESIGN_ASPECT = 16 / 9`).

### 8. Synchronized Generative Score & Physical Ship Audio (`src/audio/*`)

- **1:1 Audio-Visual Clock**: 68 bars at `120 BPM` (`1088` 16th-note steps × `0.125 s` = `136.0 s === LOOP`). While active, `audio.clock()` (`ctx.currentTime - anchor - latency`) drives `render(clock)` directly, with look-ahead scheduling (`0.3 s` foreground / `1.6 s` hidden tab).
- **10-Section Arrangement (`src/audio/arrangement.ts`)**: Evolves through pad liftoff, canyon groove, arch build, mesa crest drop (`THEME` + `COUNTER` over `Am–F–C–G–Am–F–Dm–E`), open lake pass, spire breakdown, fast home run, braking, and touchdown resolution.
- **Pre-Rendered Drum Kit (`src/audio/drums.ts`)**: Synthesizes kick, stereo clap, closed/open hats, ride, stereo crash, shaker, tom, and block once into `AudioBuffer`s so dense patterns and `TOM_FILL` runs play back as single buffer sources.
- **Melodic Voices & Mixing Rack (`src/audio/voices.ts`, `src/audio/rack.ts`)**: 15-oscillator LFO-swept pad + sub-bass, saturated saw/square/sine bass, panned arpeggio, chord stabs, FM bells (`3.5×` ratio), 3-voice strings, portamento/delayed-vibrato lead, kick-triggered `music` bus ducking, `3.2 s` canyon impulse-response reverb, dotted-eighth ping-pong echo, compressor, and soft-clip `WaveShaperNode`.
- **Flight-Driven Ship Acoustics (`src/audio/ship-sound.ts`)**: `createListener` derives distance, closing speed, and stereo azimuth from `director.camAt(t)` to steer distance attenuation, air absorption lowpass, panning, Doppler-shifted noise/rumble/turbine harmonics (settling on `E`/`B` in key at full thrust), gear servo/clunk, and timed fly-past whooshes and touchdown thud/hiss.

---

## Measured Performance (`docs/UPGRADE_PLAN.md`)

Measured on an Apple M1 (8 GB, `2560 × 1440`) across 18 moments of the loop:

| Metric | Original | Upgraded (`high`) |
| --- | --- | --- |
| Frame time (avg / worst) | `5.6 ms` / `6.5 ms` | `9.8 ms` / `12.0 ms` |
| Geometry memory | `12 MB` | `33 MB` |
| JS heap | `51 MB` | `75 MB` |
| Tier avg / worst | — | `medium`: `7.5/10.7 ms` · `low`: `4.1/5.3 ms` · `minimum`: `2.4/3.2 ms` |

---

## Project Layout

| File | Responsibility |
| --- | --- |
| `index.html`, `src/main.ts`, `src/style.css` | Shell, WebGL boot status, full-viewport layout, soundtrack HUD chip |
| `src/app.ts` | Scene assembly, render loop, shader precompilation, dev inspection hook |
| `src/config.ts`, `src/math.ts` | World/route/ship constants, `LOOP = 136`, periodic noise, fBm, Mulberry32 PRNG |
| `src/detail-texture.ts`, `src/surface.ts` | `512²` procedural detail atlas, `weathered` panel/grime shader, canvas decals |
| `src/geometry.ts`, `src/mesh-kit.ts` | `lathe`, `roundedBox`, `box`, `tube`, and `MeshKit` static geometry merger |
| `src/world.ts`, `src/terrain.ts`, `src/rock-material.ts` | Heightfield, `16×16` adaptive skirted tiles, baked sun/sky occlusion, strata shader |
| `src/landmarks.ts`, `src/scatter.ts` | 30 rock spires, canyon arch, instanced boulders/crags/scrub & contact shadows |
| `src/water.ts`, `src/atmosphere.ts`, `src/sky.ts`, `src/sun.ts` | Planar `Reflector` lake & wake, height haze, clouds, ringed gas giant, texel-snapped sun |
| `src/ship.ts`, `src/base.ts`, `src/effects.ts` | Courier `WF·07`, Pad 07 complex, shock-diamond exhausts, vapour, motes, birds |
| `src/flight.ts`, `src/director.ts` | `136 s` kinematics, dynamic turn banking, 18 camera setups, audio `Marks` |
| `src/post.ts`, `src/quality.ts` | `R11F_G11F_B10F` HDR frame, bloom, sun shafts, neutral grade, 4-tier quality scaler |
| `src/audio/*` | `arrangement.ts`, `drums.ts`, `voices.ts`, `rack.ts`, `ship-sound.ts`, `soundtrack.ts`, `player.ts` |

---

## Local Development & Build

```bash
npm install
npm run dev        # Vite dev server with HMR at http://localhost:5173
npm run build      # Type-check (tsc --noEmit) and bundle into a single dist/index.html
npm run preview    # Serve the production build locally
npm run typecheck  # TypeScript check only
```

`npm run build` uses `vite-plugin-singlefile` to inline all scripts and styles into one self-contained `dist/index.html` (~628 kB) that runs directly from disk or any static host. Append `?quality=high|medium|low|minimum` to force a specific rendering tier.

## Controls

- **M** or **Play/Mute soundtrack** button (bottom-right): Toggle the synchronized Web Audio soundtrack.
