# Graphics and music upgrade plan

Goal: far more visual detail and a richer score, while staying smooth on a computer with 8 GB of memory.
Everything stays procedural: no downloaded assets, no new runtime dependencies.

## Budget

Reference machine: Apple M1, 8 GB, 2560 × 1440. Cost is GPU-synced milliseconds per frame, averaged over 18
moments spread across the loop.

| | Original | Limit for this work |
| --- | --- | --- |
| Frame cost, average / worst | 5.6 ms / 6.5 ms | 11 ms / 14 ms (60 fps needs 16.7 ms) |
| Draw calls, typical | ~110 | ~150 |
| Start-up | ~0.7 s | 2 s |

Slower 8 GB machines get lower quality tiers that cost no more than the original did.

## Results

Measured on the reference machine.

| | Original | Now (`high`) | Limit |
| --- | --- | --- | --- |
| Frame cost, average / worst | 5.6 / 6.5 ms | 9.8 / 12.0 ms | 11 / 14 ms |
| Draw calls, range | 77–167 | 94–275 | ~150 typical |
| Start-up, production build | not measured (~0.7 s on the dev server) | 2.2 s | 2 s (missed) |
| Geometry memory | 12 MB | 33 MB | |
| JavaScript heap | 51 MB | 75 MB | |
| Audio processing for one loop | 11.6 s | 11.5 s | |

| Tier | Average / worst |
| --- | --- |
| `medium` | 7.5 / 10.7 ms |
| `low` | 4.1 / 5.3 ms |
| `minimum` | 2.4 / 3.2 ms |

Only the M1 has been measured. Tiers for other GPUs are chosen by name and then by measured frame time.

## What the original frames show, and the fix

| Weakness | Fix | Why it is affordable |
| --- | --- | --- |
| Canyon walls look like draped cloth (9.8 m grid) | Ledges, gullies and strata cut into the height function; 2.45 m grid near the flight path | The camera path is fixed, so level of detail is chosen once at start-up |
| Smeared rock and sand | One shared 512² detail texture for colour, cracks and normals | Replaces per-pixel `sin` hashing, which cost more and showed less |
| Shadows only darken the paint | Baked sun visibility gates the sun light itself; spires and the arch cast shadows too | Still baked: no extra shadow passes |
| Empty ground | Instanced boulders, scrub and soft contact shadows | Drawn per tile, culled by view and distance, faded in the vertex shader |
| Moiré lake with no reflections | Planar reflection, depth colour, shoreline foam, sun glitter | Reflection pass is small and only runs when the lake is in view |
| Flat grey sky | Clouds, haze that follows the terrain, a ringed gas giant | Reuses the detail texture |
| No glow or light response | HDR frame, bloom, sun shafts, film grade | Bloom starts at quarter resolution; a packed 32-bit HDR format halves its memory |
| Plain ship and sparse base | Panel lines, wear, markings, engine detail, wingtip vapour; hangar interior, tower, containers, vehicles | Static parts are merged by material, so more detail needs fewer draw calls |

## Music

Keep the one-to-one lock between score and flight (120 BPM, 68 bars, 136 s) and the live scheduler. Add a
composed chord progression, a lead theme with counter-line, arpeggio, evolving pads, a layered drum kit with
fills, sections that follow the flight, and ship sound driven by the same flight data as the picture. Drum hits
are rendered once into buffers so a denser mix does not need more live audio nodes.

## Refactoring that comes first

1. `terrain.ts` (one 130-line function) splits into terrain mesh, rock material, landmarks, water and scatter.
2. `world.ts` (one 135-line function) splits into named steps around a single height function.
3. `app.ts` splits into scene assembly, quality control and post-processing.
4. The repeated `std` / `add` mesh helpers in `ship.ts` and `base.ts` become one shared builder that also merges.
5. `soundtrack.ts` splits into effects rack, drum kit, voices and score playback.

## Safety checks

- Flight positions, orientation, shot timing and audio marks must match the original exactly.
- The camera must never go below ground, and the ship must keep its clearance.
- `npm run build` must pass and still produce a single self-contained file.
