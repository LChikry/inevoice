import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";

/**
 * The first screen's JavaScript, gzipped, against its ceiling — part of
 * the gate (`pnpm eval`, on what `pnpm build` last built).
 *
 * Counted as the browser loads it: the entry script and every chunk
 * `index.html` preloads. It was 176.6 kB until 2026-11-17, when the
 * packages that do nothing on import declared `"sideEffects": false`
 * (ARCHITECTURE invariant 50) and it fell to 140.8 kB: Dexie, immer and the engine had ridden along because the main
 * thread imports `EngineClient` from the engine's index. That is easy to
 * bring back — a side-effect import, a value import from `@inevoice/storage`
 * in the UI — so the ceiling sits close above what is measured. Raise it
 * only for code the first screen needs, and say why in PLAN.md's log.
 */
const CEILING_KB = 150;

it(`keeps the first screen's JavaScript under ${CEILING_KB} kB gzip`, () => {
  const dist = fileURLToPath(new URL("../apps/web/dist/", import.meta.url));
  const html = readFileSync(join(dist, "index.html"), "utf8");
  const entries = [...html.matchAll(/<script[^>]+src="\/?([^"]+\.js)"/g)].map((m) => m[1]!);
  const preloads = [...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\/?([^"]+\.js)"/g)].map((m) => m[1]!);
  expect(entries.length, "the entry script in index.html").toBeGreaterThan(0);
  const files = [...new Set([...entries, ...preloads])];
  const kb = files.reduce((n, f) => n + gzipSync(readFileSync(join(dist, f))).length, 0) / 1000;
  console.info(`first screen: ${kb.toFixed(1)} kB gzip (${files.join(", ")})`);
  expect(kb).toBeLessThan(CEILING_KB);
});
