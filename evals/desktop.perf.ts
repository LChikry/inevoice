import { _electron, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The desktop's cold start (CLAUDE.md: ≤ 1.5 s to a usable Home), on what
 * `pnpm build` last built: from just before the process is spawned to
 * Home's register showing its rows, a frame painted. Playwright's Electron
 * launcher attaches over CDP, so its own cost is counted: the number is an
 * upper bound. The first run after a build has no V8 code cache yet; the
 * OS file cache is warm (a first launch after a reboot is not measured).
 * Measured, not asserted: written to `evals/.perf/desktop.json`.
 */

const APP = fileURLToPath(new URL("../apps/desktop/", import.meta.url));
const ELECTRON = join(APP, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const LIBRARY = fileURLToPath(new URL("./.fixtures/library.zip", import.meta.url));
const OUT = fileURLToPath(new URL("./.perf/", import.meta.url));
const RUNS = 8;

test.skip(process.platform !== "darwin", "launches the macOS Electron binary");

test("desktop cold start to a usable Home", async () => {
  const profile = realpathSync(mkdtempSync(join(tmpdir(), "inevoice-desktop-perf-")));
  const args = [APP, `--user-data-dir=${profile}`];
  try {
    // A library to show: the evals' fixture, restored once through Setup.
    const first = await _electron.launch({ executablePath: ELECTRON, args, cwd: APP });
    const setup = await first.firstWindow();
    await setup.locator('input[type="file"]').setInputFiles(LIBRARY);
    await setup.getByRole("table").first().waitFor({ timeout: 30_000 });
    await first.close();

    const runs: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = Date.now();
      const app = await _electron.launch({ executablePath: ELECTRON, args, cwd: APP });
      const page = await app.firstWindow();
      await page.locator(".reg-table tbody tr").first().waitFor({ timeout: 30_000 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      runs.push(Date.now() - t0);
      await app.close();
    }
    const sorted = [...runs].sort((a, b) => a - b);
    const result = { runs, median: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1], budget: 1500 };
    console.info(`desktop cold start to a usable Home: ${JSON.stringify(result)}`);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, "desktop.json"), JSON.stringify(result, null, 2));
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});
