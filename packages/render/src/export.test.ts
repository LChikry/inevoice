import { computeTotals, type DraftDocument } from "@inevoice/core/v3";
import { CLASSIC, ls001, LS001_PAYMENTS, recordView } from "@inevoice/document";
import { draftFiles, sentPdf, type ExportAnnex } from "@inevoice/pdf/document";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PDFRawStream, degrees } from "pdf-lib";
import { mkdir, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { WasmRenderer } from "./wasm-host";

/**
 * The export a user receives (task P3), end to end in Node: LS-001 laid out
 * by the same WASM Typst the web ships, its annexes appended and stamped,
 * then read back with pdf.js — page order, banners, citations and the annex
 * list agreeing on letters, the banner's glyphs really drawn. What it made
 * is written to `packages/render/.artifacts/` (gitignored) to look at.
 */
const require = createRequire(import.meta.url);
const wasm = (pkg: string) => readFileSync(require.resolve(`${pkg}/wasm`));
const fontDir = join(__dirname, "../../document/fonts");
const started = WasmRenderer.start({
  compilerModule: () => wasm("@myriaddreamin/typst-ts-web-compiler"),
  rendererModule: () => wasm("@myriaddreamin/typst-ts-renderer"),
  fonts: readdirSync(fontDir)
    .filter((f) => f.endsWith(".ttf"))
    .map((f) => new Uint8Array(readFileSync(join(fontDir, f)))),
}).then((s) => s.host);

const ARTIFACTS = join(__dirname, "../.artifacts");
function save(name: string, bytes: Uint8Array) {
  mkdir(ARTIFACTS, { recursive: true }, () => writeFileSync(join(ARTIFACTS, name), bytes));
}

/** The document's own pages, print mode. */
async function pages(doc: DraftDocument): Promise<Uint8Array> {
  const host = await started;
  const { data } = recordView(doc, computeTotals(doc, LS001_PAYMENTS), { mode: "print" });
  return new Uint8Array(await host.pdf(JSON.stringify(CLASSIC), JSON.stringify(data)));
}

/** An annex whose page widths tag its pages. */
async function annex(title: string, widths: number[], rotate = 0): Promise<ExportAnnex> {
  const pdf = await PDFDocument.create();
  for (const w of widths) pdf.addPage([w, 842]).setRotation(degrees(rotate));
  return { title, fileName: `${title}.pdf`, bytes: await pdf.save() };
}

async function texts(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  try {
    const out: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      out.push(content.items.map((i) => ("str" in i ? i.str : "")).join(" "));
    }
    return out;
  } finally {
    await task.destroy();
  }
}

async function widths(bytes: Uint8Array): Promise<number[]> {
  return (await PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getSize().width));
}

/** LS-001 with its two annexes as the fixture cites them: line 1 → survey, line 4 → survey and timesheet. */
const fixture = () => ls001();

describe("the PDF a user receives", () => {
  it("is the document's pages, then each annex in order, stamped on its first page only", async () => {
    const doc = fixture();
    const own = await pages(doc);
    const ownCount = (await PDFDocument.load(own)).getPageCount();
    const sent = await sentPdf(own, "en", [await annex("Łódź site survey", [600, 601]), await annex("Timesheet Q1", [700], 90)]);
    save("ls001-merged.pdf", sent);
    expect((await widths(sent)).slice(ownCount)).toEqual([600, 601, 700]);
    const t = await texts(sent);
    expect(t).toHaveLength(ownCount + 3);
    expect(t[ownCount]).toContain("Annex A — Łódź site survey");
    expect(t[ownCount + 1]).not.toContain("Annex");
    expect(t[ownCount + 2]).toContain("Annex B — Timesheet Q1");
    for (const page of t.slice(0, ownCount)) expect(page).not.toMatch(/Annex [AB] —/);
  }, 120_000);

  it("letters annexes the same in citations, the annex list and the banners — and re-letters all three on a move", async () => {
    const doc = fixture();
    const files = [await annex("Łódź site survey", [600]), await annex("Timesheet Q1", [700])];
    const before = (await texts(await sentPdf(await pages(doc), "en", files))).join("\n");
    expect(before).toMatch(/A\s+Łódź site survey/); // the annex list
    expect(before).toContain("Annex A — Łódź site survey");

    // The timesheet moves first: it becomes A everywhere.
    doc.annexes = [doc.annexes[1]!, doc.annexes[0]!];
    const moved = (await texts(await sentPdf(await pages(doc), "en", [files[1]!, files[0]!]))).join("\n");
    expect(moved).toMatch(/A\s+Timesheet Q1/);
    expect(moved).toContain("Annex A — Timesheet Q1");
    expect(moved).toContain("Annex B — Łódź site survey");
    // Line 1 cites the survey: its citation now reads B.
    expect(moved).toMatch(/run 01\s*\[?\s*B/);
  }, 120_000);

  it("words the banner in the document's language", async () => {
    const doc = { ...fixture(), language: "fr" as const };
    const t = await texts(await sentPdf(await pages(doc), "fr", [await annex("Relevé", [600])]));
    expect(t[t.length - 1]).toContain("Annexe A — Relevé");
  }, 120_000);

  it("draws the banner's glyphs: the face is embedded whole, outlines and all", async () => {
    const sent = await sentPdf(await pages(fixture()), "en", [await annex("Łódź", [600])]);
    const pdf = await PDFDocument.load(sent);
    const drawable = [...pdf.context.enumerateIndirectObjects()].some(([, obj]) => {
      if (!(obj instanceof PDFRawStream)) return false;
      try {
        const font = fontkit.create(Buffer.from(inflateSync(Buffer.from(obj.getContents())))) as unknown as {
          numGlyphs: number;
          glyphForCodePoint(cp: number): { path: { commands: unknown[] } };
        };
        return font.numGlyphs > 1000 && font.glyphForCodePoint(0x141).path.commands.length > 0;
      } catch {
        return false;
      }
    });
    expect(drawable).toBe(true);
  }, 120_000);

  it("gives a draft's annexes as a second file when asked", async () => {
    const own = await pages(fixture());
    const files = await draftFiles(own, "en", [await annex("Survey", [600, 601])], "separate", "invoice-draft");
    expect(files.map((f) => f.fileName)).toEqual(["invoice-draft.pdf", "invoice-draft — annexes.pdf"]);
    expect(files[0]!.bytes).toBe(own);
    expect((await texts(files[1]!.bytes))[0]).toContain("Annex A — Survey");
  }, 120_000);
});
