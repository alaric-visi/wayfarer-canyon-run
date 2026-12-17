// Assembles the scene and runs the render loop, the soundtrack toggle and adaptive quality.
import * as THREE from "three";
import { createAudio } from "./audio/player";
import { buildBase } from "./base";
import { DESIGN_ASPECT, LOOP, SKY, SUN_DIR } from "./config";
import { createDirector } from "./director";
import { createFlight } from "./flight";
import { clamp, D2R } from "./math";
import { buildShip } from "./ship";
import { buildSky } from "./sky";
import { buildWorldMeshes } from "./terrain";
import { buildWorldData } from "./world";

const byId = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

export function main(): void {
  const app = byId("app");
  const canvas = document.createElement("canvas");
  canvas.id = "gl";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Animated 3D courier ship lifting off a desert landing pad, flying a canyon circuit past an arch, a lake and rock spires, then landing");
  app.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(SKY.hor, 0.0008);
  const camera = new THREE.PerspectiveCamera(45, DESIGN_ASPECT, 0.8, 9000);

  const world = buildWorldData();
  const flight = createFlight(world);
  const director = createDirector(world, flight);
  const sky = buildSky(scene, renderer);
  const { wtex } = buildWorldMeshes(world, scene);
  const base = buildBase(scene, flight);
  const ship = buildShip();
  scene.add(ship.root);

  const sunDir = new THREE.Vector3(...SUN_DIR).normalize();
  const sun = new THREE.DirectionalLight("#ffe3c4", 2.9);
  sun.castShadow = true;
  // A tight shadow frustum around the ship only; the terrain's shadows are baked.
  const ext = 16;
  Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 240 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -3e-4;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight("#a8c6dc", "#8d5e42", 0.45));

  // Shadow camera follows the ship, snapped to whole texels.
  const across = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
  const upish = new THREE.Vector3().crossVectors(sunDir, across);
  let texel = 2 * ext / sun.shadow.mapSize.x;

  // Quality tiers, stepped down at runtime if frames run long.
  const tiers = [{ shadow: 2048, pr: 2 }, { shadow: 2048, pr: 1.5 }, { shadow: 1024, pr: 1 }];
  let tier = (matchMedia("(pointer: coarse)").matches || Math.min(innerWidth, innerHeight) < 700) ? 2 : 0;
  let fovK = 1, drawH = 1;
  const layout = (): void => {
    const W = Math.max(1, innerWidth), H = Math.max(1, innerHeight);
    const pr = Math.max(0.5, Math.min(clamp(devicePixelRatio || 1, 0.75, tiers[tier].pr), Math.sqrt(5e6 / (W * H))));
    renderer.setPixelRatio(pr);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    // Narrower than 16:9: widen the lens so the action stays in frame.
    fovK = clamp(DESIGN_ASPECT / camera.aspect, 1, 2.2);
    drawH = H * pr;
  };
  const applyTier = (): void => {
    const n = tiers[tier].shadow;
    sun.shadow.mapSize.set(n, n);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    texel = 2 * ext / n;
    layout();
  };
  applyTier();
  addEventListener("resize", layout);

  const WUP = new THREE.Vector3(0, 1, 0);
  function render(clock: number): void {
    const t = clock % LOOP, cam = director.camAt(t), st = cam.st;
    ship.root.position.copy(st.pos);
    ship.root.quaternion.copy(st.q);
    ship.update(st.c, clock);
    camera.position.copy(cam.pos);
    camera.up.copy(cam.up ?? WUP);
    camera.lookAt(cam.look);
    camera.fov = 2 * Math.atan(Math.tan(cam.fov * D2R / 2) * fovK) / D2R;
    camera.updateProjectionMatrix();
    base.update(clock, st, drawH / (2 * Math.tan(camera.fov * D2R / 2)));
    sky.position.copy(camera.position);
    wtex.offset.set(clock * 0.006, clock * 0.004);
    const a = Math.round(st.pos.dot(across) / texel) * texel, b = Math.round(st.pos.dot(upish) / texel) * texel;
    sun.target.position.copy(across).multiplyScalar(a).addScaledVector(upish, b).addScaledVector(sunDir, st.pos.dot(sunDir));
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 80);
    sun.target.updateMatrixWorld();
    renderer.render(scene, camera);
  }

  let clock = 0, last = performance.now();
  const audio = createAudio(director.marks);
  const hud = byId("hud"), snd = byId<HTMLButtonElement>("snd");
  const toggleSound = async (): Promise<void> => {
    if (audio.on) audio.disable();
    else {
      try { await audio.enable(clock); } catch (e) { console.error(e); return; }
    }
    snd.setAttribute("aria-pressed", String(audio.on));
  };
  snd.addEventListener("click", () => void toggleSound());
  addEventListener("keydown", e => {
    if ((e.key === "m" || e.key === "M") && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey
      && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) void toggleSound();
  });
  // Keeps the soundtrack scheduled even when animation frames stop (e.g. a background tab).
  setInterval(() => audio.pump(), 250);

  const perf = { n: 0, sum: 0, slow: 0, age: 0 };
  const tick = (now: number): void => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1e3));
    last = now;
    clock = audio.on ? audio.clock() : clock + dt;
    audio.pump();
    // Step quality down if frames run long.
    if (tier < tiers.length - 1) {
      perf.age += dt;
      if (perf.age > 0.6) {
        perf.sum += dt;
        perf.n++;
        if (perf.sum >= 0.5 && perf.n >= 6) {
          perf.slow = perf.sum / perf.n > 0.022 ? perf.slow + 1 : 0;
          perf.sum = 0;
          perf.n = 0;
          if (perf.slow >= (perf.age < 6 ? 1 : 2)) {
            tier++;
            applyTier();
            Object.assign(perf, { age: 0, slow: 0 });
          }
        }
      }
    }
    render(clock);
    requestAnimationFrame(tick);
  };

  render(0);
  byId("msg").hidden = true;
  hud.hidden = false;
  // Compile shaders up front (bounded wait) so the first seconds don't stutter.
  void Promise.race([
    renderer.compileAsync(scene, camera).catch(() => {}),
    new Promise(r => setTimeout(r, 1500)),
  ]).then(() => {
    last = performance.now();
    requestAnimationFrame(tick);
  });
}
