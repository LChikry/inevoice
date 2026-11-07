import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  plugins: [
    react(),
    // The offline app (task Q2): a service worker precaches everything the
    // app runs on — the shell, the engine and render workers, Typst's WASM
    // (the compiler is ~28 MB, 11 MB over the wire), the bundled fonts and
    // pdf.js — so after one visit it opens, edits, issues and exports with
    // no network. A new version waits: the app offers "Reload" (Root).
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      manifest: {
        name: "Inevoice",
        short_name: "Inevoice",
        description: "Invoices for people who work alone. Your data stays on this device.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#f3f3f0",
        theme_color: "#1f46c4",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{html,js,mjs,css,wasm,ttf,png,svg,ico,webmanifest}"],
        // Typst's compiler WASM is the largest file; it must be precached for the app to work offline.
        maximumFileSizeToCacheInBytes: 48 * 1024 * 1024,
        navigateFallback: "/index.html",
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  define: {
    // Recorded in every issued record (semver): the build that issued it.
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  worker: { format: "es" },
});
