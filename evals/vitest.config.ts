import { defineConfig } from "vitest/config";

// Builds the evals' fixture library (fixture.build.ts) with the app's own
// modules — Vite resolves their `?raw` and `?url` imports, which plain Node
// cannot — and checks the first screen's JS size (bundle.check.ts). Not
// part of `pnpm test`; `pnpm eval` runs it.
export default defineConfig({
  test: { include: ["fixture.build.ts", "bundle.check.ts"], testTimeout: 60_000 },
});
