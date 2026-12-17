// Entry point: show a status line, give it a frame to paint, then build the scene.
import { main } from "./app";

function say(text: string): void {
  const el = document.getElementById("msg");
  if (el) {
    el.textContent = text;
    el.hidden = false;
  }
}

async function boot(): Promise<void> {
  say("Building the canyon…");
  await new Promise(r => setTimeout(r, 40));
  try {
    main();
  } catch (e) {
    console.error(e);
    say("This animation needs WebGL, which isn’t available in this browser.");
  }
}

void boot();
