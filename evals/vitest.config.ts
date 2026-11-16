import { defineConfig } from "vitest/config";

// Builds the evals' fixture library (fixture.build.ts) with the app's own
// modules — Vite resolves their `?raw` and `?url` imports, which plain Node
// cannot. Not part of `pnpm test`.
export default defineConfig({
  test: { include: ["fixture.build.ts"], testTimeout: 60_000 },
});
