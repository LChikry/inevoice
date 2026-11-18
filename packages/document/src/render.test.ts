import { computeTotals, DocumentSchema, type Document } from "@inevoice/core";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseDesign, type Block, type Design } from "./design";
import { FIXTURE_IDS, ls001, LS001_PAYMENTS } from "./fixtures";
import { MAIN, typstFiles } from "./generate";
import { FONT_PAIRINGS } from "./options";
import { CLASSIC, COLUMNS, STARTER_DESIGNS } from "./starters";
import { designContrast } from "./contrast";
import { ADDABLE_BLOCKS, addBlock } from "./layout";
import { qrSvg } from "./qr";

const draw = (text: string) => qrSvg(text).svg;
import { imagePath } from "./imagePath";
import { qrKinds, recordView, type ViewMode } from "./view";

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

interface Placed {
  kind: "image" | "qr";
  key: string;
  drawn: "image" | "outline" | "qr" | "none";
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Image files mapped into the compiler, by path: what `ViewOptions.images` names. */
const mapped = new Set<string>();
function mapImage(path: string, bytes: Uint8Array): void {
  if (mapped.has(path)) return;
  compiler.mapShadow(`${ROOT}${path}`, Buffer.from(bytes));
  mapped.add(path);
}

function render(design: Design, document: Document, mode: ViewMode = "print", images: Record<string, string> = {}) {
  const totals = computeTotals(document, LS001_PAYMENTS);
  const { data, fields } = recordView(document, totals, { mode, images, qr: { kinds: qrKinds(design), draw } });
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
  const placed = compiler.query(doc, { selector: "<placed>", field: "value" }) as Placed[];
  return { doc, boxes, placed, pages: doc.numOfPages, data, fields };
}

function pdf(design: Design, document: Document, images: Record<string, string> = {}): Buffer {
  render(design, document, "print", images);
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

  it("narrows the other columns for the item column however many custom columns print — never below their values", () => {
    const doc = ls001({ lineCount: 3 });
    doc.columns = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, name: `Column ${i + 1}`, type: "number" as const }));
    expect(DocumentSchema.safeParse(doc).success).toBe(true);
    const { boxes } = render(CLASSIC, doc);
    const title = boxes.find((b) => b.id === `lines.${doc.lines[0]!.id}.title`)!;
    const content = 595.28 - CLASSIC.margins.left - CLASSIC.margins.right;
    // DS2 kept the item column a third of the table, and squeezed the amounts
    // ("MAD 1,440.00" does not break) over their neighbours to do it. Since
    // DS4 a value always fits its column, and the item column takes what is left.
    expect(title.w).toBeGreaterThanOrEqual(content / 5);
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

/** A real PNG, `w`×`h`, in one colour: what a logo file is to the compiler. */
function png(w: number, h: number, rgb: [number, number, number] = [32, 64, 160]): Uint8Array {
  const chunk = (type: string, body: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const typed = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typed));
    return Buffer.concat([len, typed, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

describe("images and payment QRs (DS3)", () => {
  const logo = png(400, 120);
  const sig = png(300, 90, [0, 0, 0]);
  const LOGO = imagePath("1".repeat(64), "image/png")!;
  const SIG = imagePath("2".repeat(64), "image/png")!;
  mapImage(LOGO, logo);
  mapImage(SIG, sig);
  const block = (id: string) => ADDABLE_BLOCKS.find((a) => a.id === id)!.block();
  /** CLASSIC with a logo above the title and a signature and both QRs at the foot of the footer. */
  const withAll = (): Design => {
    let s = addBlock(CLASSIC.sections, { section: "header", column: 0 }, block("logo"));
    s = s.map((x) => (x.id === "header" ? { ...x, columns: [{ ...x.columns[0]!, blocks: [x.columns[0]!.blocks[1]!, x.columns[0]!.blocks[0]!] }, x.columns[1]!] } : x));
    s = addBlock(s, { section: "footer", column: 0 }, block("signature"));
    s = addBlock(s, { section: "footer", column: 0 }, block("transfer"));
    s = addBlock(s, { section: "footer", column: 0 }, block("link"));
    return { ...CLASSIC, sections: s };
  };
  /** LS-001 in euros, paid into a French account, with a payment link. */
  const euro = (more: Partial<Record<keyof Document, unknown>> = {}): Document =>
    ({
      ...ls001({ lineCount: 3 }),
      currency: "EUR",
      paymentAccount: { id: "acc-fr", holder: "Kestrel Labs SARL", iban: "FR76 3000 6000 0112 3456 7890 189", bic: "AGRIFRPP" },
      paymentLink: "https://pay.example/inv/LS-001",
      ...more,
    }) as unknown as Document;

  it("prints the business's logo and signature where the design places them, within the column", () => {
    const design = withAll();
    expect(parseDesign(JSON.parse(JSON.stringify(design)))).toMatchObject({ ok: true });
    const { placed, boxes } = render(design, euro(), "print", { logo: LOGO, signature: SIG });
    const images = placed.filter((p) => p.kind === "image");
    expect(images.map((p) => [p.key, p.drawn])).toEqual([["logo", "image"], ["signature", "image"]]);
    const [l] = images;
    // 120 pt wide, its height from the file's 400×120: 36 pt.
    expect(l!.w).toBeCloseTo(120, 1);
    expect(l!.h).toBeCloseTo(36, 1);
    // Above the title, which moved down by the logo and the gap.
    expect(l!.y).toBeLessThan(boxes.find((b) => b.id === "issueDate")!.y);
    const bytes = pdf(design, euro(), { logo: LOGO, signature: SIG }).toString("latin1");
    expect(bytes.match(/\/Subtype\s*\/Image/g)?.length).toBeGreaterThanOrEqual(2);
    writeFileSync(join(out, "ls-001-images-and-qr.pdf"), pdf(design, euro(), { logo: LOGO, signature: SIG }));
  });

  it("takes no room for an image there is none of — a business with no logo yet — on the page or in the PDF", () => {
    const design = withAll();
    for (const mode of ["edit", "print"] as const) expect(render(design, euro(), mode).placed.filter((p) => p.kind === "image"), mode).toEqual([]);
    // The title sits where it would without a logo block.
    const y = (d: Design) => render(d, euro(), "print").boxes.find((b) => b.id === "issueDate")!.y;
    expect(y(design)).toBeCloseTo(y(CLASSIC), 3);
  });

  it("draws the EPC transfer QR of the amount due, and the link QR with its link beneath", () => {
    const design = withAll();
    const doc = euro();
    const { data, placed, boxes } = render(design, doc, "edit", { logo: LOGO });
    const due = computeTotals(doc, LS001_PAYMENTS).balanceDue;
    const amount = `EUR${Math.floor(due / 100)}.${String(due % 100).padStart(2, "0")}`;
    // A draft has no number yet: the QR asks for the amount, without a reference.
    const text = ["BCD", "002", "1", "SCT", "AGRIFRPP", "Kestrel Labs SARL", "FR7630006000011234567890189", amount].join("\n");
    expect(data.qr.transfer).toEqual({ svg: qrSvg(text).svg });
    expect(data.qr.link).toEqual({ svg: qrSvg("https://pay.example/inv/LS-001").svg });
    expect(placed.filter((p) => p.kind === "qr").map((p) => [p.key, p.drawn])).toEqual([["transfer", "qr"], ["link", "qr"]]);
    const qr = placed.find((p) => p.key === "transfer")!;
    expect(qr.h).toBeGreaterThan(96); // the code and its caption
    expect(boxes.find((b) => b.id === "paymentLink")).toBeDefined();
  });

  it("says, while editing, why there is no transfer QR — and draws nothing for it in print, keeping its room", () => {
    for (const [doc, words] of [
      [euro({ currency: "MAD" }), "euros"],
      [euro({ paymentAccount: { id: "a", holder: "X", rib: "190810000000123456789012" } }), "IBAN"],
    ] as const) {
      const edit = render(withAll(), doc, "edit");
      expect(edit.data.qr.transfer).toEqual({ missing: expect.stringContaining(words) });
      const outline = edit.placed.find((p) => p.key === "transfer")!;
      expect(outline.drawn).toBe("outline");
      const room = render(withAll(), doc, "print").placed.find((p) => p.key === "transfer")!;
      expect([room.drawn, room.y.toFixed(2), room.h.toFixed(2)]).toEqual(["room", outline.y.toFixed(2), outline.h.toFixed(2)]);
    }
    // An empty link: offered in the QR's place while editing, never in "Add to the page".
    const empty = render(withAll(), euro({ paymentLink: undefined }), "edit");
    expect(empty.boxes.find((b) => b.id === "paymentLink")?.empty).toBe(true);
    expect(recordView(euro({ paymentLink: undefined }), computeTotals(euro(), []), { mode: "edit", qr: { kinds: qrKinds(withAll()), draw } }).closed.map((c) => c.id)).not.toContain("paymentLink");
    const link = (mode: ViewMode) => render(withAll(), euro({ paymentLink: undefined }), mode).placed.find((p) => p.key === "link")!;
    expect([link("print").drawn, link("print").h.toFixed(2)]).toEqual(["room", link("edit").h.toFixed(2)]);
  });

  it("lays the Page view out as the PDF with images and QRs, and paginates 0–40 lines without overflow", () => {
    const design = withAll();
    const images = { logo: LOGO, signature: SIG };
    const print = render(design, euro(), "print", images);
    const edit = render(design, euro(), "edit", images);
    const at = new Map(edit.boxes.map((b) => [`${b.id}@${b.page},${b.y.toFixed(2)}`, b]));
    for (const b of print.boxes) expect(at.has(`${b.id}@${b.page},${b.y.toFixed(2)}`), `${b.id} moved`).toBe(true);
    let last = 0;
    for (let n = 0; n <= 40; n += 5) {
      const { pages, placed } = render(design, euro({ lines: ls001({ lineCount: n }).lines }), "print", images);
      expect(pages).toBeGreaterThanOrEqual(last);
      last = pages;
      // Everything fits its page: nothing hangs past the bottom margin.
      for (const p of placed) expect(p.y + p.h, `${p.key} at ${n} lines`).toBeLessThanOrEqual(841.89 - CLASSIC.margins.bottom + 0.5);
    }
  });
});

describe("every starter holds up (DS4)", () => {
  const PAGE = { width: 595.28, height: 841.89 };
  const PARAGRAPHS = new Set(["notes", "footerText"]);
  /** LS-001 with long values everywhere a user can type one. */
  const long = (): Document => {
    const d = ls001({ lineCount: 12 });
    const words = (n: number) => Array.from({ length: n }, (_, i) => ["consulting", "integration", "calibration", "Międzynarodowe", "verification", "Aufwandsentschädigung"][i % 6]).join(" ");
    return {
      ...d,
      seller: {
        ...d.seller,
        name: "Kestrel Labs Société à Responsabilité Limitée — Ingénierie et Instrumentation Avancées",
        address: { lines: ["Avenue Hassan II, Immeuble Les Jardins de l'Atlas, 4ème étage, bureau 12", "Quartier industriel Sidi Bernoussi"], city: "Casablanca", postalCode: "20250", country: "MA" },
        contact: { email: "facturation.departement.comptabilite@kestrellabs-instrumentation.example", phone: "+212 5 37 00 00 00" },
      },
      buyer: { ...d.buyer!, name: "Łódź Systems Spółka z ograniczoną odpowiedzialnością Oddział w Warszawie", address: { lines: ["ul. Marszałkowska 142 lok. 18, Centrum Biurowe Królewska Brama"], city: "Warszawa", postalCode: "00-061", country: "PL" } },
      lines: d.lines.map((l, i) => ({ ...l, title: `${words(4 + (i % 5))} ${i}`, ...(i % 2 === 0 ? { description: words(30) } : {}), quantity: "1250.5", unitPrice: 987654321 })),
      notes: words(80),
      footerText: words(40),
      paymentAccount: { id: "acc-long", holder: "Kestrel Labs Société à Responsabilité Limitée", bankName: "Banque Populaire du Centre-Sud, agence Casablanca Anfa", iban: "MA64 0110 0000 0000 1234 5678 9012", bic: "BCPOMAMC", rib: "190810000000123456789012", accountNumber: "0000123456789012", routingCode: "190810" },
    } as Document;
  };
  /** One line, nothing optional. */
  const short = (): Document => {
    const d = ls001({ lineCount: 1 });
    const { discount: _d, dueDate: _due, terms: _t, paymentAccount: _p, ...rest } = d;
    return { ...rest, annexes: [], lines: d.lines.map((l) => ({ ...l, citations: [], description: undefined }) as never), buyer: { name: "Acme", address: { lines: [] }, taxIds: [] } } as unknown as Document;
  };
  /** A new draft: no line, no client. */
  const empty = (): Document => {
    const d = ls001({ lineCount: 0 });
    const { buyer: _b, discount: _d, ...rest } = d;
    return { ...rest, annexes: [] } as unknown as Document;
  };
  /** Arabic names, address and lines. */
  const rtl = (): Document => {
    const d = ls001({ lineCount: 8 });
    return {
      ...d,
      buyer: { ...d.buyer!, name: "شركة الأطلس للتجارة والخدمات", address: { lines: ["شارع محمد الخامس، رقم ٤٢"], city: "الرباط", country: "MA" } },
      lines: d.lines.map((l, i) => ({ ...l, title: `خدمات الاستشارة الهندسية ${i + 1}`, citations: [], ...(i % 2 ? { description: "تشمل المعايرة والتحقق في الموقع" } : {}) })),
      annexes: [],
      notes: "شكراً لتعاملكم معنا. يرجى الدفع خلال ثلاثين يوماً.",
    } as Document;
  };
  const cases = [
    ["long data", long],
    ["short data", short],
    ["an empty draft", empty],
    ["right-to-left data", rtl],
  ] as const;

  for (const design of STARTER_DESIGNS) {
    for (const [name, make] of cases) {
      it(`${design.id}: ${name} stays within the page`, () => {
        const doc = make();
        if (name === "long data") writeFileSync(join(out, `holds-${design.id}-long.pdf`), pdf(design, doc));
        for (const mode of ["print", "edit"] as const) {
          const { boxes, pages } = render(design, doc, mode);
          const left = design.margins.left - 0.5;
          const right = PAGE.width - design.margins.right + 0.5;
          for (const b of boxes) {
            expect(b.x, `${mode}: ${b.id} starts left of the margin`).toBeGreaterThanOrEqual(left);
            expect(b.x + b.w, `${mode}: ${b.id} runs past the right margin`).toBeLessThanOrEqual(right);
            // A paragraph may break across pages (notes, footer text): its box is the whole paragraph's.
            if (!PARAGRAPHS.has(b.id)) expect(b.y + b.h, `${mode}: ${b.id} runs past the page's foot`).toBeLessThanOrEqual(PAGE.height - design.margins.bottom + 0.5);
          }
          expect(boxes.find((b) => b.id === "issueDate")?.page, `${mode}: the header on page 1`).toBe(1);
          for (const line of doc.lines) {
            const parts = boxes.filter((b) => b.id.startsWith(`lines.${line.id}.`));
            expect(new Set(parts.map((p) => p.page)).size, `${mode}: ${line.id} split`).toBe(1);
          }
          const used = new Set(boxes.map((b) => b.page));
          for (let p = 1; p <= pages; p++) expect(used.has(p), `${mode}: page ${p} empty`).toBe(true);
        }
        if (name === "right-to-left data") expect(pdf(design, doc).toString("latin1")).toContain("NotoSansArabic");
      });
    }
  }

  it("are eight, each different from the others in at least two ways, and pass the contrast checks", () => {
    expect(STARTER_DESIGNS.map((d) => d.id)).toEqual(["classic", "columns", "bold", "minimal", "colourful", "letterhead", "compact", "creative"]);
    const traits = (d: Design) => ({
      fonts: `${d.theme.font.heading}/${d.theme.font.body}`,
      colours: JSON.stringify(d.theme.color),
      header: JSON.stringify([d.sections[0]].map((s) => [s!.columns.length, s!.shaded, s!.divider, s!.columns.map((c) => c.blocks.map((b) => b.kind))])),
      parties: JSON.stringify(d.sections.slice(1).filter((s) => s.columns.some((c) => c.blocks.some((b) => b.kind === "party"))).map((s) => [s.columns.length, s.shaded, s.divider])),
      bands: JSON.stringify(d.sections.flatMap((s) => s.columns.flatMap((c) => c.blocks)).map((b) => (b.kind === "items" ? [b.header, b.rows] : b.kind === "totals" ? b.due : null)).filter(Boolean)),
      spacing: JSON.stringify([d.theme.density, d.margins, d.theme.size]),
    });
    for (const a of STARTER_DESIGNS) {
      for (const b of STARTER_DESIGNS) {
        if (a === b) continue;
        const ta = traits(a);
        const tb = traits(b);
        const differ = (Object.keys(ta) as Array<keyof typeof ta>).filter((k) => ta[k] !== tb[k]);
        expect(differ.length, `${a.id} vs ${b.id}: ${differ.join(", ")}`).toBeGreaterThanOrEqual(2);
      }
      expect(designContrast(a), a.id).toEqual([]);
      expect(parseDesign(JSON.parse(JSON.stringify(a))), a.id).toMatchObject({ ok: true });
    }
  });
});
