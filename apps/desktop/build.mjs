// Builds the desktop app into dist/: the renderer (the page, as the web
// app's, without the service worker), the preload (CommonJS: a sandboxed
// preload cannot be a module), main and the utility process (ES modules for
// Electron's Node, every dependency bundled). `INEVOICE_DEV_TOOLS=1` builds
// the development tools in: the seed, the Developer menu, the bench.
import react from "@vitejs/plugin-react";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const devTools = process.env.INEVOICE_DEV_TOOLS === "1";
const define = {
  __APP_VERSION__: JSON.stringify(pkg.version),
  __DEV_TOOLS__: JSON.stringify(devTools),
};
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
const quiet = { configFile: false, logLevel: "warn", define };

// Electron 45: Chromium 156, Node 24.
await build({
  ...quiet,
  root: join(root, "src/renderer"),
  base: "/",
  plugins: [react()],
  worker: { format: "es" },
  build: { outDir: join(dist, "renderer"), emptyOutDir: true, target: "chrome150", reportCompressedSize: false },
});

await build({
  ...quiet,
  build: {
    outDir: join(dist, "preload"),
    emptyOutDir: true,
    target: "chrome150",
    minify: false,
    lib: { entry: join(root, "src/preload/preload.ts"), formats: ["cjs"], fileName: () => "preload.cjs" },
    rollupOptions: { external: ["electron"] },
  },
});

for (const [entry, out] of [
  ["src/main/main.ts", "main"],
  ["src/utility/utility.ts", "utility"],
]) {
  await build({
    ...quiet,
    base: "/",
    ssr: { noExternal: true, external: ["electron"], target: "node" },
    build: {
      ssr: join(root, entry),
      // The utility process reads Typst's WASM and the fonts from its own assets folder.
      ssrEmitAssets: out === "utility",
      outDir: join(dist, out),
      emptyOutDir: true,
      target: "node24",
      minify: false,
      rollupOptions: { output: { format: "es", entryFileNames: `${out}.js` } },
    },
  });
}
console.log(`desktop built${devTools ? " (development tools)" : ""}: ${dist}`);
