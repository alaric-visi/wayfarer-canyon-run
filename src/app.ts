// Assembles the scene, runs the render loop and wires up the soundtrack button.
import * as THREE from "three";
import { installHaze } from "./atmosphere";
import { createAudio, type AudioPlayer } from "./audio/player";
import { buildBase } from "./base";
import { DESIGN_ASPECT, LOOP } from "./config";
import { createDetailTexture } from "./detail-texture";
import { createDirector } from "./director";
import { buildBirds, buildMotes, buildVapour } from "./effects";
import { createFlight } from "./flight";
import { buildLandmarks } from "./landmarks";
import { clamp, D2R } from "./math";
import { createPost } from "./post";
import { createQuality } from "./quality";
import { createRockMaterial } from "./rock-material";
import { buildScatter } from "./scatter";
import { buildShip } from "./ship";
import { buildSky } from "./sky";
import { createSun } from "./sun";
import { buildTerrain, planTiles } from "./terrain";
import { buildLake } from "./water";
import { buildWorldData } from "./world";

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

function createCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.id = "gl";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Animated 3D courier ship lifting off a desert landing pad, flying a canyon circuit past an arch, a lake and rock spires, then landing");
  byId("app").appendChild(canvas);
  return canvas;
}

/** Connects the button and the M key. `clock` reports the animation time to join in at. */
function wireSoundToggle(audio: AudioPlayer, clock: () => number): void {
  const button = byId<HTMLButtonElement>("snd");
  const toggle = async (): Promise<void> => {
    if (audio.on) audio.disable();
    else {
      try { await audio.enable(clock()); } catch (e) { console.error(e); return; }
    }
    button.setAttribute("aria-pressed", String(audio.on));
  };
  button.addEventListener("click", () => void toggle());
  addEventListener("keydown", e => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (e.key.toLowerCase() === "m" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !typing) void toggle();
  });
  // Keeps the soundtrack scheduled even when animation frames stop (e.g. a background tab).
  setInterval(() => audio.pump(), 250);
}

/** Every place the camera goes, for choosing where the ground needs detail. */
const viewpoints = (camAt: (t: number) => { pos: THREE.Vector3 }): THREE.Vector3[] =>
  Array.from({ length: LOOP * 2 }, (_, i) => camAt(i / 2).pos);

export function main(): void {
  // The canvas itself needs no antialiasing: the scene is drawn to a multisampled HDR frame first.
  const renderer = new THREE.WebGLRenderer({ canvas: createCanvas(), antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, DESIGN_ASPECT, 0.8, 9000);
  installHaze(scene);

  const world = buildWorldData(), flight = createFlight(world), director = createDirector(world, flight);
  const detail = createDetailTexture(Math.min(4, renderer.capabilities.getMaxAnisotropy()));
  const rock = createRockMaterial(detail), tiles = planTiles(world, viewpoints(director.camAt));
  const sky = buildSky(scene, renderer, detail), sun = createSun(scene), lake = buildLake(world, detail);
  const base = buildBase(scene, flight, detail), ship = buildShip(detail), scatter = buildScatter(world, tiles, detail);
  const terrain = buildTerrain(world, tiles, rock), vapour = buildVapour(flight), motes = buildMotes(), birds = buildBirds();
  scene.add(terrain.group, buildLandmarks(world, rock), scatter.group, lake.mesh, ship.root, vapour.mesh, motes.mesh, birds.mesh);

  const post = createPost(renderer);
  let fovK = 1, drawH = 1;
  const layout = (W = innerWidth, H = innerHeight, ratio = devicePixelRatio || 1): void => {
    const { tier } = quality;
    W = Math.max(1, W);
    H = Math.max(1, H);
    const pr = Math.max(0.5, Math.min(ratio, tier.ratio, Math.sqrt(tier.pixels / (W * H))));
    renderer.setPixelRatio(pr);
    renderer.setSize(W, H, false);
    drawH = Math.floor(H * pr);
    post.configure({ width: Math.floor(W * pr), height: drawH, samples: tier.samples, bloom: tier.bloom });
    sun.setResolution(tier.shadow);
    lake.setMirror(tier.mirror);
    camera.aspect = W / H;
    // Narrower than 16:9: widen the lens so the action stays in frame.
    fovK = clamp(DESIGN_ASPECT / camera.aspect, 1, 2.2);
  };
  const quality = createQuality(renderer.getContext(), () => layout());
  layout();
  addEventListener("resize", () => layout());

  function render(clock: number): void {
    const t = clock % LOOP, cam = director.camAt(t), { st } = cam;
    ship.root.position.copy(st.pos);
    ship.root.quaternion.copy(st.q);
    ship.update(st.c, clock);
    camera.position.copy(cam.pos);
    camera.up.copy(cam.up ?? THREE.Object3D.DEFAULT_UP);
    camera.lookAt(cam.look);
    camera.fov = 2 * Math.atan(Math.tan(cam.fov * D2R / 2) * fovK) / D2R;
    camera.updateProjectionMatrix();
    base.update(clock, st, drawH / (2 * Math.tan(camera.fov * D2R / 2)));
    sky.update(clock, camera.position);
    terrain.update(camera.position, quality.tier.reach);
    scatter.update(camera.position, clock, quality.tier.reach);
    lake.update(clock, st);
    vapour.update(t);
    motes.update(camera.position, clock);
    birds.update(clock);
    sun.follow(st.pos, camera.position);
    lake.reflect(renderer, scene, camera);
    post.render(scene, camera, clock);
  }

  let clock = 0, last = performance.now(), paused = false;
  const audio = createAudio(director);
  wireSoundToggle(audio, () => clock);
  const tick = (now: number): void => {
    const dt = clamp((now - last) / 1e3, 0, 0.1);
    last = now;
    if (!paused) {
      clock = audio.on ? audio.clock() : clock + dt;
      quality.sample(dt);
      render(clock);
    }
    audio.pump();
    requestAnimationFrame(tick);
  };

  render(0);
  byId("msg").hidden = true;
  byId("hud").hidden = false;
  if (import.meta.env.DEV) {
    // For measuring and capturing exact moments while developing; not part of the build.
    Object.assign(window, { __canyon: {
      renderer, scene, camera, director, world, flight, audio, render, quality,
      pause(v: boolean) { paused = v; },
      setSize: (w: number, h: number) => layout(w, h, 1),
      stats: () => post.stats,
      startMs: performance.now(),
    } });
  }
  // Compile shaders up front (bounded wait) so the first seconds don't stutter.
  void Promise.race([post.warm(scene, camera).catch(() => {}), new Promise(r => setTimeout(r, 1500))]).then(() => {
    last = performance.now();
    requestAnimationFrame(tick);
  });
}
