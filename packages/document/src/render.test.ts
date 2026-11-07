import { computeTotals, DocumentSchema, type Document } from "@inevoice/core/v3";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseDesign, type Design } from "./design";
import { FIXTURE_IDS, ls001, LS001_PAYMENTS } from "./fixtures";
import { MAIN, typstFiles } from "./generate";
import { CLASSIC, COLUMNS, STARTER_DESIGNS } from "./starters";
import { recordView, type ViewMode } from "./view";

/**
 * The designs laid out by the native Typst compiler (the one desktop runs;
 * the web's WASM build is the same compiler). Writes what it renders to
 * packages/document/.artifacts/ (gitignored) to be looked at.
 */

const here = dirname(fileURLToPath(import.meta.url));
const fontDir = join(here, "../fonts");
const fonts = readdirSync(fontDir)
  .filter((f) => f.endsWith(".ttf"))
  .map((f) => readFileSync(join(fontDir, f)));
const out = join(here, "../.artifacts");
mkdirSync(out, { recursive: true });

const ROOT = "/typst";
const compiler = NodeCompiler.create({ workspace: ROOT, fontArgs: [{ fontBlobs: fonts }] });

interface Box {
  id: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  empty: boolean;
}

function render(design: Design, document: Document, mode: ViewMode = "print") {
  const totals = computeTotals(document, LS001_PAYMENTS);
  const { data, fields } = recordView(document, totals, { mode });
  for (const [path, text] of Object.entries(typstFiles(design, data))) {
    compiler.mapShadow(`${ROOT}${path}`, Buffer.from(text));
  }
  const res = compiler.compile({ mainFilePath: `${ROOT}${MAIN}` });
  if (res.hasError()) {
    res.printErrors();
    throw new Error("Typst compile failed");
  }
  const doc = res.result!;
  const boxes = compiler.query(doc, { selector: "<field>", field: "value" }) as Box[];
  return { doc, boxes, pages: doc.numOfPages, data, fields };
}

function pdf(design: Design, document: Document): Buffer {
  render(design, document);
  return compiler.pdf({ mainFilePath: `${ROOT}${MAIN}` });
}

describe("the starter designs", () => {
  it("are valid designs", () => {
    for (const d of STARTER_DESIGNS) expect(parseDesign(JSON.parse(JSON.stringify(d)))).toMatchObject({ ok: true });
  });

  it("refuse a design key that would vanish in parsing", () => {
    const raw = JSON.parse(`{"__proto__": {"x": 1}, ${JSON.stringify(CLASSIC).slice(1)}`);
    expect(parseDesign(raw)).toMatchObject({ ok: false });
  });

  for (const design of STARTER_DESIGNS) {
    it(`${design.id}: lays LS-001 out on 2 pages, every field reported once`, () => {
      const doc = ls001({ designId: design.id });
      expect(DocumentSchema.safeParse(doc).success).toBe(true);
      const { pages, boxes } = render(design, doc);
      expect(pages).toBe(2);
      const ids = boxes.map((b) => b.id);
      // A field shows once — except where the design prints a party twice
      // (columns: the sender in the header and under From, as v2 did). Each
      // box edits the same value.
      const repeated = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
      expect(repeated.every((id) => design.id === "columns" && id.startsWith("seller."))).toBe(true);
      for (const line of doc.lines) expect(ids).toContain(`lines.${line.id}.title`);
      writeFileSync(join(out, `ls-001-${design.id}.pdf`), pdf(design, doc));
    });
  }

  it("prints user text as text: Typst markup in a title is not run", () => {
    const doc = ls001();
    doc.lines[0]!.title = '#panic("x") *bold* $x$ <label> @ref = heading';
    doc.notes = "]#[ #let x = 1";
    const { boxes } = render(CLASSIC, doc);
    expect(boxes.some((b) => b.id === `lines.${doc.lines[0]!.id}.title`)).toBe(true);
  });

  it("shows empty optional fields as affordances when editing, never in print", () => {
    const doc = ls001();
    const edit = render(CLASSIC, doc, "edit");
    const print = render(CLASSIC, doc, "print");
    const affordances = edit.boxes.filter((b) => b.empty).map((b) => b.id);
    expect(affordances).toContain("notes");
    expect(affordances).toContain("footerText");
    expect(print.boxes.some((b) => b.empty)).toBe(false);
    expect(print.boxes.map((b) => b.id)).not.toContain("notes");
    // Every field the page reports, the editor can map back to the document;
    // `items.end` is the one marker that is no field (where "Add line" goes).
    for (const b of edit.boxes) if (b.id !== "items.end") expect(edit.fields[b.id], b.id).toBeDefined();
    expect(edit.boxes.filter((b) => b.id === "items.end")).toHaveLength(1);
    expect(print.boxes.map((b) => b.id)).not.toContain("items.end");
  });

  it("lays out a credit note with its reference and no balance", () => {
    const base = ls001();
    const credit: Document = {
      ...base,
      id: "cn-1",
      kind: "creditNote",
      creditFor: { documentId: FIXTURE_IDS.ls001, number: "KESTREL-26-0001", issueDate: "2026-10-25" },
    } as Document;
    const { data } = render(COLUMNS, credit);
    expect(data.title).toBe("Credit note");
    expect(data.meta.credits?.text).toBe("Corrects invoice KESTREL-26-0001 (25 October 2026)");
    expect(data.totals.map((t) => t.label)).not.toContain("Balance due");
  });
});

/**
 * Page breaks fail only at particular lengths, so a series is rendered —
 * 0 to 40 lines in each design — and every one checked: no row lost, the
 * header on page 1, no empty page, no row split across pages.
 */
describe("pagination, 0–40 lines", () => {
  for (const design of STARTER_DESIGNS) {
    it(design.id, () => {
      const pageCounts: number[] = [];
      for (let n = 0; n <= 40; n++) {
        const doc = ls001({ lineCount: n, designId: design.id });
        const { boxes, pages } = render(design, doc);
        pageCounts.push(pages);
        const byId = new Map(boxes.map((b) => [b.id, b]));
        // The header is on page 1.
        expect(byId.get("issueDate")?.page, `${n} lines`).toBe(1);
        // No row lost, and none split: every field of a line is on one page.
        for (const line of doc.lines) {
          const parts = boxes.filter((b) => b.id.startsWith(`lines.${line.id}.`));
          expect(parts.length, `${n} lines, ${line.id}`).toBeGreaterThanOrEqual(4);
          expect(new Set(parts.map((p) => p.page)).size, `${n} lines, ${line.id} split`).toBe(1);
        }
        // No empty page: every page holds a field (the footer's block holds the account).
        const used = new Set(boxes.map((b) => b.page));
        for (let p = 1; p <= pages; p++) expect(used.has(p), `${n} lines: page ${p} empty`).toBe(true);
      }
      writeFileSync(join(out, `pagination-${design.id}.txt`), pageCounts.map((p, n) => `${n}\t${p}`).join("\n") + "\n");
    }, 120_000);
  }
});
