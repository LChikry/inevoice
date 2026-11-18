import { computeTotals, DocumentSchema, type Document } from "@inevoice/core";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseDesign, type Block, type Design } from "./design";
import { FIXTURE_IDS, ls001, LS001_PAYMENTS } from "./fixtures";
import { MAIN, typstFiles } from "./generate";
import { FONT_PAIRINGS } from "./options";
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

  // DS1's font pairings: each family bundled in the weights the program asks
  // for, so Typst neither warns of an unknown family nor falls back silently.
  const POSTSCRIPT: Record<string, string> = {
    Inter: "Inter",
    "Noto Sans": "NotoSans-",
    "Source Serif 4": "SourceSerif4",
    "Source Sans 3": "SourceSans3",
    "Playfair Display": "PlayfairDisplay",
    "IBM Plex Sans": "IBMPlexSans",
  };
  for (const pairing of FONT_PAIRINGS) {
    it(`sets LS-001 in the ${pairing.name} pairing (${pairing.heading} / ${pairing.body}), no font warning`, () => {
      const design = inPairing(CLASSIC, pairing);
      const doc = ls001();
      render(design, doc);
      const res = compiler.compile({ mainFilePath: `${ROOT}${MAIN}` });
      const warnings = (res.takeWarnings() as unknown as { shortDiagnostics?: Array<{ message: string }> } | null)?.shortDiagnostics ?? [];
      expect(warnings.map((w) => w.message)).toEqual([]);
      const bytes = pdf(design, doc).toString("latin1");
      for (const family of new Set([pairing.heading, pairing.body])) expect(bytes).toContain(POSTSCRIPT[family]!);
      writeFileSync(join(out, `ls-001-fonts-${pairing.id}.pdf`), pdf(design, doc));
    });
  }

  it("sets an Arabic name as heavy as a Latin one: Noto Sans Arabic in 600, not 400 or 700", () => {
    // Classic prints the client's name at 600 (the hand-off's "Arabic prints lighter").
    const doc = ls001();
    doc.buyer = { ...doc.buyer!, name: "شركة الأطلس Atlas" };
    const bytes = pdf(CLASSIC, doc).toString("latin1");
    expect(bytes).toContain("NotoSansArabic-SemiBold");
    expect(bytes).toContain("Inter-SemiBold");
  });

  it("prints user text as text: Typst markup in a title is not run", () => {
    const doc = ls001();
    doc.lines[0]!.title = '#panic("x") *bold* $x$ <label> @ref = heading';
    doc.notes = "]#[ #let x = 1";
    const { boxes } = render(CLASSIC, doc);
    expect(boxes.some((b) => b.id === `lines.${doc.lines[0]!.id}.title`)).toBe(true);
  });

  /** LS-001 with every value a new draft can leave empty, emptied. */
  const sparse = (designId: string): Document => {
    const doc = ls001({ designId });
    doc.seller = { ...doc.seller, name: "" };
    doc.buyer = { ...doc.buyer!, address: { lines: [] }, contact: { name: "", email: "" } } as never;
    delete doc.dueDate;
    delete doc.terms;
    doc.lines = doc.lines.map((l, i) => (i % 3 === 0 ? { ...l, title: "" } : l));
    return doc;
  };

  for (const design of STARTER_DESIGNS) {
    it(`${design.id}: the Page view is laid out exactly as the PDF (owner, 2026-11-15)`, () => {
      for (const doc of [ls001({ designId: design.id }), sparse(design.id), ls001({ designId: design.id, lineCount: 40 })]) {
        expect(DocumentSchema.safeParse(doc).success).toBe(true);
        const edit = render(design, doc, "edit");
        const print = render(design, doc, "print");
        expect(edit.pages).toBe(print.pages);
        // Every value printed sits where the Page view put it.
        const at = new Map(edit.boxes.map((b) => [`${b.id}@${b.page},${b.y.toFixed(2)}`, b]));
        for (const b of print.boxes) expect(at.has(`${b.id}@${b.page},${b.y.toFixed(2)}`), `${b.id} moved`).toBe(true);
        // What edit adds is only affordances that hold a printed value's room.
        const printed = new Set(print.boxes.map((b) => b.id));
        for (const b of edit.boxes) if (!printed.has(b.id) && b.id !== "items.end") expect(b.empty, b.id).toBe(true);
      }
    });
  }

  it("shows an empty optional field only while it is being added, never in print", () => {
    const doc = sparse("classic");
    const closed = render(CLASSIC, doc, "edit");
    const ids = closed.boxes.map((b) => b.id);
    expect(ids).not.toContain("notes");
    expect(ids).not.toContain("dueDate");
    expect(ids).not.toContain("buyer.address.city");
    // Inline affordances are there: the name and a title hold their room.
    expect(ids).toContain("seller.name");
    expect(closed.boxes.find((b) => b.id === "seller.name")?.empty).toBe(true);
    const { closed: left } = recordView(doc, computeTotals(doc, LS001_PAYMENTS), { mode: "edit" });
    expect(left.map((c) => c.id)).toEqual(
      expect.arrayContaining(["dueDate", "terms", "buyer.address.lines.0", "buyer.address.city", "buyer.contact.email", "notes", "footerText"]),
    );
    expect(left.find((c) => c.id === "buyer.address.city")?.group).toBe("buyer");
    expect(left.find((c) => c.id === "notes")?.group).toBe("text");
    const totals = computeTotals(doc, LS001_PAYMENTS);
    const opened = recordView(doc, totals, { mode: "edit", open: new Set(["buyer.address.city", "notes"]) });
    expect(opened.fields["notes"]).toBeDefined();
    expect(opened.fields["buyer.address.city"]).toBeDefined();
    expect(opened.fields["buyer.contact.email"]).toBeUndefined();
    expect(opened.fields["dueDate"]).toBeUndefined();
    expect(opened.closed.map((c) => c.id)).not.toContain("notes");
    // Print ignores `open`.
    const print = recordView(doc, totals, { mode: "print", open: new Set(["buyer.address.city", "notes"]) });
    expect(print.data.notes).toBeNull();
    expect(print.closed).toEqual([]);
  });

  it("shows empty optional fields as affordances when their group is open, never in print", () => {
    const doc = ls001();
    const totals = computeTotals(doc, LS001_PAYMENTS);
    const { data } = recordView(doc, totals, { mode: "edit", open: new Set(["notes", "footerText"]) });
    for (const [path, text] of Object.entries(typstFiles(CLASSIC, data))) compiler.mapShadow(`${ROOT}${path}`, Buffer.from(text));
    const res = compiler.compile({ mainFilePath: `${ROOT}${MAIN}` });
    const edit = { boxes: compiler.query(res.result!, { selector: "<field>", field: "value" }) as Box[], fields: recordView(doc, totals, { mode: "edit", open: new Set(["notes", "footerText"]) }).fields };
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

/** `design` set in `pairing`. */
const inPairing = (design: Design, pairing: (typeof FONT_PAIRINGS)[number]): Design => ({
  ...design,
  theme: { ...design.theme, font: { heading: pairing.heading, body: pairing.body } },
});

/**
 * Page breaks fail only at particular lengths, so a series is rendered —
 * 0 to 40 lines in each design, in each font pairing — and every one
 * checked: no row lost, the header on page 1, no empty page, no row split
 * across pages. A pairing must paginate as Inter does (DS2: Source Sans 3's
 * taller line box once added a page to LS-001).
 */
describe("pagination, 0–40 lines", () => {
  for (const starter of STARTER_DESIGNS) {
    const inter: number[] = [];
    for (const pairing of FONT_PAIRINGS) {
      it(`${starter.id}, ${pairing.name}`, () => {
        const design = inPairing(starter, pairing);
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
        // Inter is the first pairing: every other one breaks its pages where Inter does.
        if (pairing.body === "Inter" && pairing.heading === "Inter") inter.push(...pageCounts);
        else expect(pageCounts, "pages per line count, against Inter's").toEqual(inter);
        writeFileSync(join(out, `pagination-${starter.id}-${pairing.id}.txt`), pageCounts.map((p, n) => `${n}\t${p}`).join("\n") + "\n");
      }, 120_000);
    }
  }
});

describe("layout (DS2)", () => {
  /** CLASSIC with its lines and totals blocks changed by `items` and `totals`. */
  const styled = (items: Partial<Extract<Block, { kind: "items" }>>, totals: Partial<Extract<Block, { kind: "totals" }>> = {}): Design => {
    const d = structuredClone(CLASSIC);
    for (const s of d.sections) for (const c of s.columns) c.blocks = c.blocks.map((b) => (b.kind === "items" ? { ...b, ...items } : b.kind === "totals" ? { ...b, ...totals } : b));
    return d;
  };

  it("gives every family Inter's line box: a field is as tall, and as high on the page, in every pairing", () => {
    const doc = ls001();
    const at = (design: Design) => render(design, doc).boxes.find((b) => b.id === `lines.${doc.lines[3]!.id}.title`)!;
    const inter = at(CLASSIC);
    for (const pairing of FONT_PAIRINGS) {
      const box = at(inPairing(CLASSIC, pairing));
      expect(box.h, pairing.name).toBeCloseTo(inter.h, 3);
      expect(box.y, pairing.name).toBeCloseTo(inter.y, 3);
    }
    // And the issue date sits where it did before DS2 (63.1 pt): Inter's documents did not move.
    expect(render(CLASSIC, ls001()).boxes.find((b) => b.id === "issueDate")!.y).toBeCloseTo(63.1, 1);
  });

  it("prints nothing of a hidden section or block, and keeps its place", () => {
    const d = structuredClone(CLASSIC);
    d.sections = d.sections.map((s) => (s.id === "notes" ? { ...s, hidden: true } : s));
    d.sections[5]!.columns[0]!.blocks[0] = { ...d.sections[5]!.columns[0]!.blocks[0]!, hidden: true };
    const ids = render(d, ls001()).boxes.map((b) => b.id);
    expect(ids).not.toContain("notes");
    expect(ids).not.toContain("thankYou");
    expect(ids).toContain("paymentAccount.rib");
  });

  it("keeps a third of the table for the item column however many custom columns print", () => {
    const doc = ls001({ lineCount: 3 });
    doc.columns = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `Column ${i + 1}`, type: "number" as const }));
    expect(DocumentSchema.safeParse(doc).success).toBe(true);
    const { boxes } = render(CLASSIC, doc);
    const title = boxes.find((b) => b.id === `lines.${doc.lines[0]!.id}.title`)!;
    const content = 595.28 - CLASSIC.margins.left - CLASSIC.margins.right;
    expect(title.w).toBeGreaterThanOrEqual(content / 3 - 1);
    // Without custom columns the fixed ones fit as they are.
    const plain = render(CLASSIC, ls001({ lineCount: 3 })).boxes.find((b) => b.id === `lines.${doc.lines[0]!.id}.title`)!;
    expect(plain.w).toBeGreaterThan(title.w);
  });

  it("prints the unit column when the design asks for it, as an editable field", () => {
    const doc = ls001({ lineCount: 3 });
    const d = styled({ columns: ["item", "qty", "unit", "unitPrice", "tax", "custom:*", "amount"] });
    const ids = render(d, doc, "edit").boxes.map((b) => b.id);
    expect(ids).toContain(`lines.${doc.lines[0]!.id}.unit`);
    expect(render(CLASSIC, doc, "edit").boxes.map((b) => b.id)).not.toContain(`lines.${doc.lines[0]!.id}.unit`);
  });

  for (const [name, d] of [
    ["an accent header and banded rows", styled({ header: "accent", rows: "banded" }, { due: "accent" })],
    ["a shaded header and a shaded amount due", styled({ header: "shaded" }, { due: "shaded", align: "left" })],
  ] as const) {
    it(`lays out ${name} on the same pages, the Page view as the PDF`, () => {
      const doc = ls001();
      const print = render(d, doc, "print");
      const edit = render(d, doc, "edit");
      expect(print.pages).toBe(2);
      const at = new Map(edit.boxes.map((b) => [`${b.id}@${b.page},${b.y.toFixed(2)}`, b]));
      for (const b of print.boxes) expect(at.has(`${b.id}@${b.page},${b.y.toFixed(2)}`), `${b.id} moved`).toBe(true);
      writeFileSync(join(out, `ls-001-${name.replaceAll(" ", "-")}.pdf`), pdf(d, doc));
    });
  }
});
