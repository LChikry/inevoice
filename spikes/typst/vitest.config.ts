import { defineConfig } from "vitest/config";

// The Node-side measurements: native compiler timings and PDF/A-3b output.
// Run on their own (they need the native Typst binary); the repo gate's root
// config does not include them.
export default defineConfig({
  test: { include: ["node/**/*.test.ts"], testTimeout: 180_000 },
});
