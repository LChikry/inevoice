import { describe, expect, it } from "vitest";
import { accentUse, designContrast } from "./contrast";
import { DesignSchema, designAssets, missingRequired, type Design, type Section } from "./design";
import {
  addBlock,
  addSection,
  ADDABLE_BLOCKS,
  canRemove,
  removeBlock,
  blockAt,
  canHide,
  moveBlock,
  moveSection,
  removeSection,
  sectionLabel,
  snapSplit,
  splitOf,
  stepBlock,
  withColumnCount,
  withHidden,
  withSplit,
} from "./layout";
import { CLASSIC, COLUMNS } from "./starters";

const sections = (): Section[] => structuredClone(CLASSIC.sections);
const ids = (s: readonly Section[]) => s.map((x) => x.id);
const valid = (s: Section[]) => DesignSchema.safeParse({ ...CLASSIC, sections: s }).success;

describe("a design's sections (DesignSchema)", () => {
  it("accepts the starters", () => {
    expect(DesignSchema.safeParse(CLASSIC).success).toBe(true);
    expect(DesignSchema.safeParse(COLUMNS).success).toBe(true);
  });

  it("refuses a design that leaves off the title, the number, a party, the lines or the totals", () => {
    const s = sections();
    expect(missingRequired(s)).toEqual([]);
    expect(missingRequired(withHidden(s, { section: "items" }, true))).toEqual(["items"]);
    expect(missingRequired(withHidden(s, { section: "header", column: 1, index: 0 }, true))).toEqual(["number"]);
    expect(missingRequired(withHidden(s, { section: "parties" }, true))).toEqual(["seller", "buyer"]);
    expect(valid(withHidden(s, { section: "totals" }, true))).toBe(false);
    expect(valid(s.filter((x) => x.id !== "header"))).toBe(false);
    // Columns prints the sender twice: hiding one keeps the other.
    expect(missingRequired(withHidden(COLUMNS.sections, { section: "header", column: 0, index: 0 }, true))).toEqual([]);
  });

  it("refuses two sections of one id, and a second lines table", () => {
    const s = sections();
    expect(valid([...s, { ...s[1]!, columns: [{ width: "1fr", blocks: [] }] }])).toBe(false);
    const twice = sections();
    twice[3]!.columns[0]!.blocks.push(structuredClone(twice[2]!.columns[0]!.blocks[0]!));
    expect(valid(twice)).toBe(false);
  });

  it("allows hiding what an invoice can do without", () => {
    expect(valid(withHidden(sections(), { section: "notes" }, true))).toBe(true);
    expect(valid(withHidden(sections(), { section: "footer", column: 0, index: 1 }, true))).toBe(true);
  });
});

describe("the layout editor's operations", () => {
  it("moves a section, clamped to the ends", () => {
    expect(ids(moveSection(sections(), "totals", 0))).toEqual(["totals", "header", "parties", "items", "notes", "footer"]);
    expect(ids(moveSection(sections(), "header", 99))).toEqual(["parties", "items", "totals", "notes", "footer", "header"]);
  });

  it("changes a section's column count, keeping every block", () => {
    const parties = sections()[1]!;
    const one = withColumnCount(parties, 1);
    expect(one.columns).toHaveLength(1);
    expect(one.columns[0]!.blocks.map((b) => b.kind === "party" && b.party)).toEqual(["buyer", "seller"]);
    const three = withColumnCount(parties, 3);
    expect(three.columns.map((c) => c.blocks.length)).toEqual([1, 1, 0]);
    expect(three.columns.map((c) => c.width)).toEqual(["1fr", "1fr", "1fr"]);
  });

  it("splits two columns by share, snapping near a detent", () => {
    expect(snapSplit(49)).toBe(50);
    expect(snapSplit(35)).toBe(33);
    expect(snapSplit(45)).toBe(45);
    expect(snapSplit(5)).toBe(20);
    const header = sections()[0]!;
    expect(splitOf(header)).toBeUndefined(); // a fixed 190 pt column
    const split = withSplit(header, 66);
    expect(split.columns.map((c) => c.width)).toEqual(["67fr", "33fr"]);
    expect(splitOf(split)).toBe(67);
  });

  it("moves a block within its column, across columns and sections", () => {
    const s = sections();
    // The meta table to the parties' second column, first.
    const moved = moveBlock(s, { section: "header", column: 1, index: 0 }, { section: "parties", column: 1, index: 0 });
    expect(moved[0]!.columns[1]!.blocks).toEqual([]);
    expect(moved[1]!.columns[1]!.blocks.map((b) => b.kind)).toEqual(["meta", "party"]);
    // Within a column, `to.index` counts the column before the move.
    const footer = moveBlock(s, { section: "footer", column: 0, index: 0 }, { section: "footer", column: 0, index: 2 });
    expect(footer[5]!.columns[0]!.blocks.map((b) => b.kind)).toEqual(["payment", "thankYou", "footerText", "annexes"]);
  });

  it("steps a block with the keyboard: in its column, past its ends, beside", () => {
    const s = sections();
    const at = { section: "footer", column: 0, index: 1 };
    expect(stepBlock(s, at, "up")).toEqual({ section: "footer", column: 0, index: 0 });
    expect(stepBlock(s, at, "down")).toEqual({ section: "footer", column: 0, index: 3 });
    expect(stepBlock(s, { section: "footer", column: 0, index: 0 }, "up")).toEqual({ section: "notes", column: 0, index: 1 });
    expect(stepBlock(s, { section: "footer", column: 0, index: 3 }, "down")).toBeUndefined();
    expect(stepBlock(s, { section: "header", column: 0, index: 0 }, "right")).toEqual({ section: "header", column: 1, index: 0 });
    expect(stepBlock(s, { section: "header", column: 0, index: 0 }, "left")).toBeUndefined();
    // Every step is a move the schema accepts.
    const to = stepBlock(s, { section: "header", column: 0, index: 0 }, "right")!;
    const next = moveBlock(s, { section: "header", column: 0, index: 0 }, to);
    expect(blockAt(next, { section: "header", column: 1, index: 0 })?.kind).toBe("title");
    expect(valid(next)).toBe(true);
  });

  it("offers Hide only where the invoice keeps what it must print", () => {
    const s = sections();
    expect(canHide(s, { section: "notes" })).toBe(true);
    expect(canHide(s, { section: "items" })).toBe(false);
    expect(canHide(s, { section: "header", column: 0, index: 0 })).toBe(false);
    const shown = withHidden(withHidden(s, { section: "notes" }, true), { section: "notes" }, false);
    expect(shown).toEqual(s);
  });

  it("adds an empty section and removes it only while it is empty", () => {
    const added = addSection(sections(), "s-new", "items");
    expect(ids(added)).toEqual(["header", "parties", "items", "s-new", "totals", "notes", "footer"]);
    expect(valid(added)).toBe(true);
    expect(sectionLabel(added[3]!)).toBe("Empty section");
    expect(ids(removeSection(added, "s-new"))).toEqual(ids(sections()));
    expect(ids(removeSection(added, "notes"))).toEqual(ids(added));
  });

  it("names a section by what it shows", () => {
    expect(sections().map(sectionLabel)).toEqual([
      "Title · Number and dates",
      "Bill to · From",
      "Lines",
      "Totals",
      "Notes",
      "Thank-you line · Payment details · Footer text · Annexes",
    ]);
  });
});

describe("the accent's reach and its contrast", () => {
  const withItems = (header: "none" | "shaded" | "accent", due: "none" | "shaded" | "accent" = "none"): Design => {
    const d = structuredClone(CLASSIC);
    const items = d.sections[2]!.columns[0]!.blocks[0]!;
    const totals = d.sections[3]!.columns[0]!.blocks[0]!;
    if (items.kind === "items") items.header = header;
    if (totals.kind === "totals") totals.due = due;
    return d;
  };
  const amber = (d: Design): Design => ({ ...d, theme: { ...d.theme, color: { ...d.theme.color, accent: "#b07800" } } });

  it("asks 4.5:1 of the accent once the lines' header is filled with it (its labels are small, white)", () => {
    // #b07800 reads 3.8:1 on white: enough for the large title alone.
    expect(designContrast(amber(withItems("none")))).toEqual([]);
    expect(accentUse(withItems("accent")).smallOn).toBe(true);
    expect(designContrast(amber(withItems("accent"))).map((p) => [p.role, p.background, p.needs])).toEqual([["accent", "page", 4.5]]);
  });

  it("counts a block styled in the accent: small accent text asks 4.5:1, and on the shading it is checked there", () => {
    const d = structuredClone(CLASSIC);
    const thanks = d.sections[5]!.columns[0]!.blocks[0]!;
    if (thanks.kind === "thankYou") thanks.style = { size: "small", color: "accent" };
    expect(accentUse(d)).toEqual({ smallOn: true, onFill: false });
    d.sections[5] = { ...d.sections[5]!, shaded: true };
    expect(accentUse(d)).toEqual({ smallOn: true, onFill: true });
    // The title at its own size stays large text.
    const big = structuredClone(CLASSIC);
    big.sections[0]!.columns[0]!.blocks[0] = { kind: "title", style: { weight: 700 } };
    expect(accentUse(big)).toEqual({ smallOn: false, onFill: false });
    big.sections[0]!.columns[0]!.blocks[0] = { kind: "title", style: { color: "accent" } };
    expect(accentUse(big)).toEqual({ smallOn: false, onFill: false });
    big.sections[0]!.columns[0]!.blocks[0] = { kind: "title", style: { size: "body" } };
    expect(accentUse(big).smallOn).toBe(true);
  });

  it("checks the accent on the shading once the amount due sits on a shaded band", () => {
    expect(accentUse(withItems("none", "shaded")).onFill).toBe(true);
    const dark = withItems("none", "shaded");
    dark.theme = { ...dark.theme, color: { ...dark.theme.color, fill: "#555555", accent: "#1f3a68" } };
    expect(designContrast(dark).some((p) => p.role === "accent" && p.background === "fill")).toBe(true);
  });
});

describe("images and payment QRs in a design (DS3)", () => {
  const hash = "a".repeat(64);

  it("adds a logo, a signature, a picture or a QR at the end of a column, and names them", () => {
    let s = sections();
    for (const a of ADDABLE_BLOCKS) {
      s = addBlock(s, { section: "footer", column: 0 }, a.block(a.id === "picture" ? hash : undefined));
    }
    const blocks = s[5]!.columns[0]!.blocks;
    expect(blocks.slice(4).map((b) => b.kind)).toEqual(ADDABLE_BLOCKS.map(() => expect.stringMatching(/^(image|qr)$/)));
    expect(sectionLabel(s[5]!)).toBe(
      "Thank-you line · Payment details · Footer text · Annexes · Logo · Signature · Picture · Payment QR · Payment link QR",
    );
    expect(valid(s)).toBe(true);
    expect(designAssets({ ...CLASSIC, sections: s })).toEqual([hash]);
  });

  it("refuses a picture without its image, and a logo naming one", () => {
    const withBlock = (b: unknown) => {
      const s = sections();
      s[0]!.columns[0]!.blocks.push(b as never);
      return valid(s);
    };
    expect(withBlock({ kind: "image", source: "picture", width: 100 })).toBe(false);
    expect(withBlock({ kind: "image", source: "logo", asset: hash, width: 100 })).toBe(false);
    expect(withBlock({ kind: "image", source: "picture", asset: "not-a-hash", width: 100 })).toBe(false);
    expect(withBlock({ kind: "image", source: "logo", width: 100 })).toBe(true);
    expect(withBlock({ kind: "qr", payload: "transfer", size: 20, caption: true })).toBe(false);
  });

  it("removes only what can be added again: never a block the invoice needs", () => {
    const s = addBlock(sections(), { section: "header", column: 0 }, ADDABLE_BLOCKS[0]!.block());
    const at = { section: "header", column: 0, index: 1 };
    expect(canRemove(blockAt(s, at)!)).toBe(true);
    expect(removeBlock(s, at)).toEqual(sections());
    const title = { section: "header", column: 0, index: 0 };
    expect(canRemove(blockAt(s, title)!)).toBe(false);
    expect(removeBlock(s, title)).toEqual(s);
  });

  it("finds a design's pictures in any JSON, and nothing in what is not a design", () => {
    expect(designAssets(null)).toEqual([]);
    expect(designAssets({ sections: [{ columns: [{ blocks: [null, { kind: "image", asset: hash }, { kind: "image", asset: hash }] }] }] })).toEqual([hash]);
    expect(designAssets({ sections: "x" })).toEqual([]);
  });
});
