import { missingRequired, type Block, type Design, type Section, type Width } from "./design";

/**
 * The layout editor's operations (DS2), as pure functions over a design's
 * sections: each takes the sections and returns the new ones, which the
 * panel sends to the engine whole (`editDesign`, path `["sections"]`) — one
 * command, one undo step. None of them can leave off the page what an
 * invoice must print: the engine refuses that design anyway
 * (`DesignSchema`), and the panel asks `canHide` before offering it.
 */

/** Where a block is: its section's id, the column and its place in it. */
export interface BlockAt {
  section: string;
  column: number;
  index: number;
}

/** A block's name in the layout editor, in the app's words. */
export function blockLabel(block: Block): string {
  switch (block.kind) {
    case "title":
      return "Title";
    case "meta":
      return block.rows.includes("number") ? "Number and dates" : "Dates and terms";
    case "party":
      return block.party === "buyer" ? "Bill to" : "From";
    case "items":
      return "Lines";
    case "totals":
      return "Totals";
    case "payment":
      return "Payment details";
    case "notes":
      return "Notes";
    case "thankYou":
      return "Thank-you line";
    case "footerText":
      return "Footer text";
    case "annexes":
      return "Annexes";
    case "text":
      return "Text";
    case "image":
      return block.source === "logo" ? "Logo" : block.source === "signature" ? "Signature" : "Picture";
    case "qr":
      return block.payload === "transfer" ? "Payment QR" : "Payment link QR";
  }
}

/**
 * What a section offers to add (DS3), each a fresh block: the business's
 * logo and signature, a picture (given its image's hash), and the two
 * payment QRs. Only these are removed again (`canRemove`).
 */
export const ADDABLE_BLOCKS: ReadonlyArray<{ id: "logo" | "signature" | "picture" | "transfer" | "link"; label: string; block: (asset?: string) => Block }> = [
  { id: "logo", label: "Logo", block: () => ({ kind: "image", source: "logo", width: 120 }) },
  { id: "signature", label: "Signature", block: () => ({ kind: "image", source: "signature", width: 140 }) },
  { id: "picture", label: "Picture", block: (asset) => ({ kind: "image", source: "picture", ...(asset ? { asset } : {}), width: 160 }) },
  { id: "transfer", label: "Payment QR (bank transfer)", block: () => ({ kind: "qr", payload: "transfer", size: 96, caption: true }) },
  { id: "link", label: "Payment link QR", block: () => ({ kind: "qr", payload: "link", size: 96, caption: true }) },
];

/** Whether the panel offers to remove `block`: what "Add" makes, never what an invoice must print. */
export function canRemove(block: Block): boolean {
  return block.kind === "image" || block.kind === "qr";
}

/** `sections` with `block` at the end of a column. */
export function addBlock(sections: readonly Section[], to: { section: string; column: number }, block: Block): Section[] {
  return sections.map((s) =>
    s.id !== to.section ? s : { ...s, columns: s.columns.map((c, i) => (i !== to.column ? c : { ...c, blocks: [...c.blocks, block] })) },
  );
}

/** `sections` without the block at `at`, when `canRemove` allows; else unchanged. */
export function removeBlock(sections: readonly Section[], at: BlockAt): Section[] {
  const block = blockAt(sections, at);
  if (!block || !canRemove(block)) return [...sections];
  return sections.map((s) =>
    s.id !== at.section ? s : { ...s, columns: s.columns.map((c, i) => (i !== at.column ? c : { ...c, blocks: c.blocks.filter((_, j) => j !== at.index) })) },
  );
}

/** A section's name: what it shows, in order — "Title · Number and dates". */
export function sectionLabel(section: Section): string {
  const names = section.columns.flatMap((c) => c.blocks.filter((b) => !b.hidden).map(blockLabel));
  if (names.length > 0) return names.join(" · ");
  return section.columns.some((c) => c.blocks.length > 0) ? "Hidden blocks" : "Empty section";
}

/** `sections` with the one named `id` moved to place `to` (clamped). */
export function moveSection(sections: readonly Section[], id: string, to: number): Section[] {
  const from = sections.findIndex((s) => s.id === id);
  if (from < 0) return [...sections];
  const next = [...sections];
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved!);
  return next;
}

/** Even widths for `n` columns. */
const even = (n: number): Width[] => Array.from({ length: n }, () => "1fr");

/**
 * `section` in `n` columns: a column added is empty, a column removed hands
 * its blocks to the last one kept, in order. Widths become even — a split
 * chosen for two columns means nothing for three.
 */
export function withColumnCount(section: Section, n: 1 | 2 | 3): Section {
  if (section.columns.length === n) return section;
  const widths = even(n);
  const kept = section.columns.slice(0, n).map((c, i) => ({ width: widths[i]!, blocks: [...c.blocks] }));
  for (const c of section.columns.slice(n)) kept[n - 1]!.blocks.push(...c.blocks);
  while (kept.length < n) kept.push({ width: widths[kept.length]!, blocks: [] });
  return { ...section, columns: kept };
}

/**
 * Two columns' split as the left one's share, percent — or undefined when a
 * width is in points (a starter's fixed meta column) rather than a share.
 */
export function splitOf(section: Section): number | undefined {
  if (section.columns.length !== 2) return undefined;
  const [a, b] = section.columns.map((c) => (typeof c.width === "string" ? Number(c.width.slice(0, -2)) : undefined));
  if (a === undefined || b === undefined) return undefined;
  return Math.round((a / (a + b)) * 100);
}

/** The splits a dragged divider snaps to, percent of the row: quarters, thirds, fifths and the half. */
export const SPLIT_DETENTS = [25, 33, 40, 50, 60, 67, 75] as const;
/** How near a detent a split must come to snap to it, percent. */
const SNAP = 3;
/** The narrowest a column of two may be, percent. */
export const SPLIT_RANGE = { min: 20, max: 80 } as const;

/** `pct` snapped to a detent within reach, clamped to the range. */
export function snapSplit(pct: number): number {
  const clamped = Math.max(SPLIT_RANGE.min, Math.min(SPLIT_RANGE.max, Math.round(pct)));
  const near = SPLIT_DETENTS.find((d) => Math.abs(d - clamped) <= SNAP);
  return near ?? clamped;
}

/** Two columns split at `pct` percent (snapped): widths `pct`fr and `100 − pct`fr. */
export function withSplit(section: Section, pct: number): Section {
  if (section.columns.length !== 2) return section;
  const left = snapSplit(pct);
  const [a, b] = section.columns as [Section["columns"][number], Section["columns"][number]];
  return { ...section, columns: [{ ...a, width: `${left}fr` }, { ...b, width: `${100 - left}fr` }] };
}

/** Three columns' width presets, as shares. */
export const THREE_SPLITS: ReadonlyArray<{ id: string; name: string; widths: [Width, Width, Width] }> = [
  { id: "even", name: "Even", widths: ["1fr", "1fr", "1fr"] },
  { id: "first", name: "Wide first", widths: ["2fr", "1fr", "1fr"] },
  { id: "middle", name: "Wide middle", widths: ["1fr", "2fr", "1fr"] },
  { id: "last", name: "Wide last", widths: ["1fr", "1fr", "2fr"] },
];

/** `sections` with `section` in place of the one of its id. */
export function replaceSection(sections: readonly Section[], section: Section): Section[] {
  return sections.map((s) => (s.id === section.id ? section : s));
}

/** The block at `at`, if there is one. */
export function blockAt(sections: readonly Section[], at: BlockAt): Block | undefined {
  return sections.find((s) => s.id === at.section)?.columns[at.column]?.blocks[at.index];
}

/**
 * `sections` with the block at `from` moved to `to` — another place in its
 * column, another column, another section. `to.index` counts the target
 * column as it is before the move. Unchanged when `from` names no block or
 * `to` no column.
 */
export function moveBlock(sections: readonly Section[], from: BlockAt, to: BlockAt): Section[] {
  const block = blockAt(sections, from);
  const target = sections.find((s) => s.id === to.section)?.columns[to.column];
  if (!block || !target) return [...sections];
  let index = to.index;
  if (from.section === to.section && from.column === to.column && from.index < index) index -= 1;
  const removed = sections.map((s) =>
    s.id !== from.section ? s : { ...s, columns: s.columns.map((c, i) => (i !== from.column ? c : { ...c, blocks: c.blocks.filter((_, j) => j !== from.index) })) },
  );
  return removed.map((s) =>
    s.id !== to.section
      ? s
      : {
          ...s,
          columns: s.columns.map((c, i) => {
            if (i !== to.column) return c;
            const blocks = [...c.blocks];
            blocks.splice(Math.max(0, Math.min(index, blocks.length)), 0, block);
            return { ...c, blocks };
          }),
        },
  );
}

/**
 * Where a block goes one step `dir` from `at` — the keyboard's way of
 * dragging it: up and down within its column, and past its ends into the
 * section above or below (into the column of the same place, or the last
 * one there); left and right into the next column, at the same place.
 * Undefined where there is nowhere to go.
 */
export function stepBlock(sections: readonly Section[], at: BlockAt, dir: "up" | "down" | "left" | "right"): BlockAt | undefined {
  const si = sections.findIndex((s) => s.id === at.section);
  const section = sections[si];
  const column = section?.columns[at.column];
  if (!section || !column || at.index >= column.blocks.length) return undefined;
  if (dir === "left" || dir === "right") {
    const c = at.column + (dir === "left" ? -1 : 1);
    const target = section.columns[c];
    return target ? { section: section.id, column: c, index: Math.min(at.index, target.blocks.length) } : undefined;
  }
  if (dir === "up" && at.index > 0) return { ...at, index: at.index - 1 };
  if (dir === "down" && at.index < column.blocks.length - 1) return { ...at, index: at.index + 2 };
  const next = sections[si + (dir === "up" ? -1 : 1)];
  if (!next) return undefined;
  const c = Math.min(at.column, next.columns.length - 1);
  return { section: next.id, column: c, index: dir === "up" ? next.columns[c]!.blocks.length : 0 };
}

/** `sections` with a block's or a section's `hidden` set or cleared. */
export function withHidden(sections: readonly Section[], target: { section: string; column?: number; index?: number }, hidden: boolean): Section[] {
  const flag = <T extends { hidden?: true }>(x: T): T => {
    const { hidden: _h, ...rest } = x;
    return (hidden ? { ...rest, hidden: true } : rest) as T;
  };
  return sections.map((s) => {
    if (s.id !== target.section) return s;
    if (target.column === undefined || target.index === undefined) return flag(s);
    return {
      ...s,
      columns: s.columns.map((c, i) => (i !== target.column ? c : { ...c, blocks: c.blocks.map((b, j) => (j === target.index ? flag(b) : b)) })),
    };
  });
}

/**
 * Whether hiding the section (or the block in it) keeps every required
 * thing on the page — the title, the number, both parties, the lines and
 * the totals. The panel offers "Hide" only where this holds.
 */
export function canHide(sections: readonly Section[], target: { section: string; column?: number; index?: number }): boolean {
  return missingRequired(withHidden(sections, target, true)).length === 0;
}

/** A new, empty section of two even columns after the one named `after` (else last), with id `id`. */
export function addSection(sections: readonly Section[], id: string, after?: string): Section[] {
  const section: Section = {
    id,
    space: 28,
    push: false,
    divider: "none",
    shaded: false,
    padding: 12,
    keepTogether: false,
    columns: [
      { width: "1fr", blocks: [] },
      { width: "1fr", blocks: [] },
    ],
    gap: 28,
    stack: 6,
    align: "top",
  };
  const at = after === undefined ? -1 : sections.findIndex((s) => s.id === after);
  const next = [...sections];
  next.splice(at < 0 ? next.length : at + 1, 0, section);
  return next;
}

/** `sections` without the one named `id`, which must hold no block (hidden ones count); else unchanged. */
export function removeSection(sections: readonly Section[], id: string): Section[] {
  const s = sections.find((x) => x.id === id);
  if (!s || s.columns.some((c) => c.blocks.length > 0) || sections.length === 1) return [...sections];
  return sections.filter((x) => x.id !== id);
}

/**
 * `design` as issuing freezes it (DS3): its logo and signature blocks turned
 * into pictures of the business's current images, so the issued document
 * prints them for good whatever the business changes later. A block whose
 * image the business has not set stays as it is: an issued page is given no
 * business images, so it prints nothing there, as the PDF did.
 */
export function freezeImages<D extends Pick<Design, "sections">>(design: D, business: { logo?: string | undefined; signature?: string | undefined }): D {
  return {
    ...design,
    sections: design.sections.map((s) => ({
      ...s,
      columns: s.columns.map((c) => ({
        ...c,
        blocks: c.blocks.map((b) => {
          if (b.kind !== "image" || b.source === "picture") return b;
          const asset = business[b.source];
          return asset ? { ...b, source: "picture" as const, asset } : b;
        }),
      })),
    })),
  };
}
