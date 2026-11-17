import { readZip, type ZipEntry } from "./zip";

/**
 * **The first sheet of an .xlsx workbook, as rows of text** (task SV4), read
 * with the app's own ZIP container and a small XML scanner — no spreadsheet
 * library (the maintained ones are 300 kB or more, or not on npm).
 *
 * Cells come out as text a CSV would have held, locale-free: numbers in
 * canonical form with a point (`1234.5`, rounded to the 15 significant
 * digits Excel shows, so a stored `12.300000000000001` reads `12.3`), dates
 * (a number in a date format) as ISO dates, a percentage as shown (`20%`), booleans as `TRUE`/`FALSE`,
 * a formula's cached result, an error as its code (`#DIV/0!`). Rows are
 * padded to the widest; empty rows inside the table are kept, trailing ones
 * dropped.
 *
 * Throws (with a sentence for the user) when the file is not a workbook.
 */
export async function readXlsx(file: Blob, options: { maxRows?: number } = {}): Promise<{ sheet: string; rows: string[][] }> {
  let entries: ZipEntry[];
  try {
    entries = (await readZip(file)).entries;
  } catch {
    throw new Error("It is not an Excel workbook (.xlsx).");
  }
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ""), e]));
  const text = async (name: string): Promise<string | undefined> => {
    const e = byName.get(name);
    if (!e) return undefined;
    const data = await e.read();
    const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    return new TextDecoder().decode(bytes);
  };
  const workbook = await text("xl/workbook.xml");
  if (workbook === undefined) throw new Error("It is not an Excel workbook (.xlsx): it has no workbook part.");
  const sheets = elements(workbook, "sheet");
  const first = sheets[0];
  if (!first) throw new Error("The workbook has no sheet.");
  const date1904 = /date1904="(1|true)"/.test(elements(workbook, "workbookPr")[0]?.raw ?? "");
  const rels = (await text("xl/_rels/workbook.xml.rels")) ?? "";
  const rid = first.attrs["r:id"] ?? Object.entries(first.attrs).find(([k]) => k.endsWith(":id"))?.[1];
  const target = elements(rels, "Relationship").find((r) => r.attrs.Id === rid)?.attrs.Target ?? "worksheets/sheet1.xml";
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
  const sheetXml = await text(sheetPath);
  if (sheetXml === undefined) throw new Error("The workbook's first sheet is missing.");
  const shared = sharedStrings((await text("xl/sharedStrings.xml")) ?? "");
  const styles = cellStyles((await text("xl/styles.xml")) ?? "");
  return { sheet: decode(first.attrs.name ?? "Sheet1"), rows: sheetRows(sheetXml, shared, styles, date1904, options.maxRows ?? 100_000) };
}

interface Element {
  attrs: Record<string, string>;
  /** The element's inner XML (empty for a self-closing one). */
  inner: string;
  raw: string;
}

/** Every `<name …>…</name>` or `<name …/>` in `xml` (namespace prefixes ignored), not nested in itself. */
function elements(xml: string, name: string): Element[] {
  const out: Element[] = [];
  const open = new RegExp(`<(?:[\\w.-]+:)?${name}(?=[\\s/>])([^>]*?)(/?)>`, "g");
  let m: RegExpExecArray | null;
  while ((m = open.exec(xml))) {
    const attrs = attributes(m[1]!);
    if (m[2] === "/") {
      out.push({ attrs, inner: "", raw: m[0] });
      continue;
    }
    const closeRe = new RegExp(`</(?:[\\w.-]+:)?${name}>`, "g");
    closeRe.lastIndex = open.lastIndex;
    const c = closeRe.exec(xml);
    const end = c ? c.index : xml.length;
    out.push({ attrs, inner: xml.slice(open.lastIndex, end), raw: m[0] });
    open.lastIndex = c ? closeRe.lastIndex : xml.length;
  }
  return out;
}

function attributes(s: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const a of s.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = decode(a[3] ?? a[4] ?? "");
  return attrs;
}

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    }
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e as "amp"]!;
  });
}

/** The text of a string item: its `<t>`s, rich-text runs included, phonetic guides (`<rPh>`) left out. */
function itemText(inner: string): string {
  const noPhonetic = inner.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "");
  return elements(noPhonetic, "t")
    .map((t) => decode(t.inner).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))))
    .join("");
}

function sharedStrings(xml: string): string[] {
  return elements(xml, "si").map((si) => itemText(si.inner));
}

// Excel's built-in date and time formats.
const BUILTIN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/** The cell style indexes (`s="…"`) whose number format is a date, and those that show a percentage. */
function cellStyles(xml: string): Styles {
  const custom = new Map<number, string>();
  for (const f of elements(xml, "numFmt")) custom.set(Number(f.attrs.numFmtId), f.attrs.formatCode ?? "");
  const isDate = (id: number) => {
    if (BUILTIN_DATES.has(id)) return true;
    const code = custom.get(id);
    if (code === undefined) return false;
    // Quoted text, escapes and colours out; a d, m or y left is a date part.
    const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
    return /[dmy]/i.test(bare) && !/^[#0.,%\s]*$/.test(bare);
  };
  const isPercent = (id: number) => id === 9 || id === 10 || /%/.test((custom.get(id) ?? "").replace(/"[^"]*"|\\./g, ""));
  const dates = new Set<number>();
  const percents = new Set<number>();
  const xfs = elements(xml, "cellXfs")[0];
  if (!xfs) return { dates, percents };
  elements(xfs.inner, "xf").forEach((xf, i) => {
    const id = Number(xf.attrs.numFmtId ?? 0);
    if (isDate(id)) dates.add(i);
    else if (isPercent(id)) percents.add(i);
  });
  return { dates, percents };
}

interface Styles {
  dates: Set<number>;
  percents: Set<number>;
}

/** "B3" → 1 (zero-based column). */
function columnOf(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

function sheetRows(xml: string, shared: string[], styles: Styles, date1904: boolean, maxRows: number): string[][] {
  const data = elements(xml, "sheetData")[0];
  if (!data) return [];
  const rows: string[][] = [];
  let nextRow = 0;
  for (const row of elements(data.inner, "row")) {
    if (rows.length >= maxRows) break;
    const r = row.attrs.r ? Number(row.attrs.r) - 1 : nextRow;
    while (rows.length < r && rows.length < maxRows) rows.push([]);
    nextRow = r + 1;
    const cells: string[] = [];
    let nextCol = 0;
    for (const c of elements(row.inner, "c")) {
      const col = c.attrs.r ? columnOf(c.attrs.r) : nextCol;
      if (col < 0 || col > 16_383) continue;
      nextCol = col + 1;
      while (cells.length < col) cells.push("");
      cells[col] = cellText(c, shared, styles, date1904);
    }
    rows.push(cells);
  }
  while (rows.length > 0 && rows[rows.length - 1]!.every((c) => c === "")) rows.pop();
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array<string>(width - r.length).fill("")]);
}

function cellText(c: Element, shared: string[], styles: Styles, date1904: boolean): string {
  const type = c.attrs.t ?? "n";
  if (type === "inlineStr") return itemText(elements(c.inner, "is")[0]?.inner ?? "");
  const v = decode(elements(c.inner, "v")[0]?.inner ?? "");
  switch (type) {
    case "s":
      return shared[Number(v)] ?? "";
    case "b":
      return v === "1" ? "TRUE" : "FALSE";
    case "str":
    case "e":
      return v;
    default: {
      if (v === "") return "";
      const n = Number(v);
      if (!Number.isFinite(n)) return v;
      const style = Number(c.attrs.s ?? 0);
      if (styles.dates.has(style)) return serialToIso(n, date1904) ?? numberText(n);
      // 20 % is stored as 0.2: read as the percentage it shows.
      if (styles.percents.has(style)) return `${numberText(n * 100)}%`;
      return numberText(n);
    }
  }
}

/** A double as the 15 significant digits Excel shows, in plain notation where it has one. */
function numberText(n: number): string {
  const p = Number(n.toPrecision(15));
  const s = String(p);
  if (!/e/i.test(s)) return s;
  // Small or large: plain digits when exact, else the exponent form (a number field will not read it).
  return Math.abs(p) >= 1 && Number.isSafeInteger(p) ? BigInt(p).toString() : s;
}

/** An Excel date serial (days since 1899-12-30, or 1904-01-01) as an ISO date; the time of day dropped. */
function serialToIso(serial: number, date1904: boolean): string | undefined {
  if (serial < 1 || serial > 2_958_465) return undefined;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const d = new Date(epoch + Math.floor(serial) * 86_400_000);
  return d.toISOString().slice(0, 10);
}
