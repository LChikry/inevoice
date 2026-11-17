import { fixtureLines, ls001 } from "@inevoice/document";
import type { Document, Line } from "@inevoice/core";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "vitest";
import { registerLibrary } from "../apps/web/src/dev/registerLibrary";

/**
 * The perf harness's library (`pnpm perf`): the register's 10,000 generated
 * documents (`registerLibrary`, what `__seedRegister(10000)` adds in
 * development) and two long drafts — 300 lines (P2's typing budget) and
 * 1,000 (SV1's scrolling budget). Dated to a fixed day so every run measures
 * the same library. Written to `evals/.fixtures/perf.zip`.
 */
it("writes the perf harness's library", async () => {
  const draft = (id: string, n: number): Document => {
    const { discount: _none, ...base } = ls001();
    const { clientId: _c, ...buyer } = base.buyer!;
    return { ...base, id, buyer, annexes: [], lines: fixtureLines(n).map((l): Line => ({ ...l, citations: [] })) } as Document;
  };
  const { archive, documents } = await registerLibrary(10_000, Date.parse("2026-11-16T12:00:00.000Z"), [draft("doc-300-lines", 300), draft("doc-1000-lines", 1000)]);
  const out = join(dirname(fileURLToPath(import.meta.url)), ".fixtures", "perf.zip");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, new Uint8Array(await archive.arrayBuffer()));
  console.info(`perf fixture: ${documents} documents, ${(archive.size / 1048576).toFixed(1)} MB`);
}, 300_000);
