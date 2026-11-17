import { defineConfig } from "vitest/config";

// Builds the perf harness's fixture library (perf.fixture.ts). Not part of
// `pnpm test` or the gate: `pnpm perf` runs it.
export default defineConfig({
  test: { include: ["perf.fixture.ts"], testTimeout: 300_000 },
});
