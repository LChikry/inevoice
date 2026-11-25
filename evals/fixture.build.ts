import { assetHash, type Asset, type Line } from "@inevoice/core";
import { FIXTURE_BUSINESS, FIXTURE_CLIENTS, FIXTURE_IDS, fixtureLines, LS001_PAYMENTS, ls001 } from "@inevoice/document";
import { writeArchive } from "@inevoice/formats";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "vitest";
import { makePdf } from "../packages/ui/src/dev/minimalPdf";

/**
 * The library every eval starts from, as a backup the app restores through
 * its own "Restore from a backup…": the worked example's business and
 * clients, LS-001 (26 lines, two annexes, a payment) and a 300-line draft —
 * what `__seedFixture()` seeds in development, so the evals run on the
 * production build, which has no seed. Written to `evals/.fixtures/`.
 */
it("writes the evals' fixture library", async () => {
  const pdf = async (pages: Parameters<typeof makePdf>[0], originalName: string) => {
    const bytes = new Uint8Array(makePdf(pages));
    const asset: Asset = { hash: await assetHash(bytes), mediaType: "application/pdf", size: bytes.byteLength, originalName };
    return { asset, bytes: async () => new Blob([bytes]) };
  };
  const survey = await pdf([{ text: "Site survey - page 1" }, { text: "Site survey - page 2" }], "site-survey.pdf");
  const timesheet = await pdf([{ text: "Timesheet - rotated page", rotate: 90 }], "timesheet-q1.pdf");
  const doc = ls001({ annexHashes: [survey.asset.hash, timesheet.asset.hash] });
  const long = {
    ...ls001(),
    id: "doc-300-lines",
    buyer: { ...doc.buyer!, clientId: FIXTURE_IDS.acme, name: FIXTURE_CLIENTS[1]!.name },
    annexes: [],
    lines: fixtureLines(300).map((l): Line => ({ ...l, citations: [] })),
  };
  const blob = await writeArchive(
    "backup",
    {
      businesses: [FIXTURE_BUSINESS],
      clients: FIXTURE_CLIENTS,
      documents: [doc, long],
      payments: LS001_PAYMENTS,
      issuedRecords: [],
      designs: [],
      assets: [survey, timesheet],
    },
    { appVersion: "0.0.0", createdAt: "2026-11-16T00:00:00.000Z" },
  );
  const out = join(dirname(fileURLToPath(import.meta.url)), ".fixtures", "library.zip");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, new Uint8Array(await blob.arrayBuffer()));
});
