import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * The perf harness (`pnpm perf`, task A1's start): the budgets of CLAUDE.md
 * measured on the production build in the installed Chrome — each plain
 * and with the CPU throttled 4× (PLAN's reference machines). It reports
 * numbers (console and `evals/.perf/`); it is not part of the gate, whose
 * pass/fail must not depend on how busy the machine is.
 */
export default defineConfig({
  ...base,
  testMatch: "**/*.perf.ts",
  timeout: 30 * 60_000,
  // A step that cannot happen fails in a minute, not at the end of the run.
  use: { ...base.use, actionTimeout: 60_000 },
});
