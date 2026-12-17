import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run build` emits one self-contained dist/index.html (scripts and styles inlined),
// so the result can be opened straight from disk or dropped on any static host.
export default defineConfig({
  base: "./",
  plugins: [viteSingleFile()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1500,
  },
});
