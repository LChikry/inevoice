import { defineConfig } from "vite";

// The spike loads Inter from packages/templates and, for the shaping check, an
// Arabic system font straight off disk in dev. Nothing here is a font we ship.
export default defineConfig({
  server: {
    port: 5180,
    strictPort: true,
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
    fs: { allow: ["../..", "/System/Library/Fonts"] },
  },
  worker: { format: "es" },
  // Cross-origin isolation, only so measureUserAgentSpecificMemory() can
  // report the worker's memory.
  preview: { headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } },
});
