import { defineConfig } from "@playwright/test";

/**
 * The evals: regression checks of behaviour only a real browser shows —
 * each one a defect the owner saw, reproduced on the surface where it
 * happened, so no later change can bring it back unnoticed. They drive the
 * production build (`pnpm build`'s `apps/web/dist`) in the installed Google
 * Chrome (`channel: "chrome"`: no browser is downloaded), each test in a
 * fresh profile that restores `evals/.fixtures/library.zip`.
 *
 * Run with `pnpm eval` (part of the gate).
 */
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.eval.ts",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:4174",
    channel: "chrome",
    headless: true,
    viewport: { width: 1600, height: 1000 },
    // The app's service worker would serve a previous build to the next run.
    serviceWorkers: "block",
  },
  webServer: {
    command: "pnpm --filter @inevoice/web exec vite preview --port 4174 --strictPort",
    url: "http://localhost:4174",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
