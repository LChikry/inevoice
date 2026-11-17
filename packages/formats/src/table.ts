/**
 * **Tables that enter or leave the app as text** (task SV4): CSV read and
 * written, and the numbers and dates in a spreadsheet's cells read the way
 * the file's locale wrote them. Pure and DOM-free; never throws on any text.
 *
 * CSV is for interchange, never storage: nothing here keeps a table, it is
 * read into records (lines, clients) or written from what a view shows.
 */

export type Delimiter = "," | ";" | "\t" | "|";
export const DELIMITERS: readonly Delimiter[] = [",", ";", "\t", "|"];

/** How a file writes a decimal: `1,234.50` (".") or `1 234,50` (","). */
export type DecimalMark = "." | ",";

/** The order of a date's day and month when it is written with slashes or dots. */
export type DateOrder = "dmy" | "mdy" | "ymd";

/** The text encodings a spreadsheet's CSV comes in: Excel writes Windows-1252 (Windows) or Mac Roman (old Mac) when not told UTF-8. */
export type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252" | "macintosh";
export const ENCODINGS: readonly Encoding[] = ["utf-8", "windows-1252", "macintosh", "utf-16le", "utf-16be"];

/**
 * A file's bytes as text: by its byte-order mark when it has one; else
 * UTF-8 when every byte sequence is valid UTF-8 (a Windows-1252 file with an
 * accent almost never is); else Windows-1252, what Excel writes on Windows.
 * `encoding` forces one (the user corrected it). The mark is never in the text.
 */
export function decodeText(bytes: Uint8Array, encoding?: Encoding): { text: string; encoding: Encoding } {
  const bom: Encoding | undefined =
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? "utf-8"
      : bytes[0] === 0xff && bytes[1] === 0xfe
        ? "utf-16le"
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? "utf-16be"
          : undefined;
  const chosen = encoding ?? bom;
  if (chosen) {
    const text = chosen === "windows-1252" ? windows1252(bytes) : new TextDecoder(chosen).decode(bytes); // the decoder drops its own BOM
    return { text: text.replace(/^﻿/, ""), encoding: chosen };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: windows1252(bytes), encoding: "windows-1252" };
  }
}

// Windows-1252's 0x80–0x9F (the rest is Latin-1). Decoded here because
// Node's TextDecoder reads "windows-1252" as Latin-1, € and œ lost.
const CP1252_HIGH = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ";

function windows1252(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    const chunk = bytes.subarray(i, i + 8192);
    out += String.fromCharCode(...Array.from(chunk, (b) => (b >= 0x80 && b <= 0x9f ? CP1252_HIGH.charCodeAt(b - 0x80) : b)));
  }
  return out;
}

/**
 * Rows of cells from CSV text (RFC 4180, as spreadsheets write it): quoted
 * cells may hold the delimiter, quotes (doubled) and line breaks; lines end
 * with CRLF, LF or CR. Blank lines are dropped; rows are padded to the widest.
 */
export function parseCsv(text: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let cellStart = true;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    cell = "";
    cellStart = true;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cellStart) {
      quoted = true;
      cellStart = false;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
      cellStart = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      cell += ch;
      cellStart = false;
    }
  }
  if (cell !== "" || row.length > 0) endRow();
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => (r.length < width ? [...r, ...Array<string>(width - r.length).fill("")] : r));
}

/**
 * The delimiter a CSV most likely uses: the one that splits its first lines
 * into the same number of cells (more than one), the most cells winning a
 * tie. A file of one column gives ",".
 */
export function sniffDelimiter(text: string): Delimiter {
  const sample = text.slice(0, 64 * 1024);
  let best: { d: Delimiter; score: number } = { d: ",", score: 0 };
  for (const d of DELIMITERS) {
    const rows = parseCsv(sample, d).slice(0, 20);
    if (rows.length === 0) continue;
    // Counted on the raw rows: parseCsv pads, so count the cells each line really had.
    const counts = rawCounts(sample, d).slice(0, Math.min(20, rows.length));
    const first = counts[0] ?? 1;
    if (first < 2) continue;
    const same = counts.filter((c) => c === first).length / counts.length;
    const score = same * 1000 + first;
    if (score > best.score) best = { d, score };
  }
  return best.d;
}

/** How many cells each row of `text` has before padding. */
function rawCounts(text: string, d: Delimiter): number[] {
  const counts: number[] = [];
  let n = 1;
  let quoted = false;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === d) {
      n++;
      any = true;
    } else if (!quoted && (ch === "\n" || ch === "\r")) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      if (any || n > 1) counts.push(n);
      n = 1;
      any = false;
    } else if (!quoted) any = true;
  }
  if (any || n > 1) counts.push(n);
  return counts;
}

const NUMBERISH = /^[\s\u00a0\u202f]*[-\u2212+]?[^\d\s]{0,3}[\s\u00a0\u202f]*[\d][\d\s\u00a0\u202f.,']*[^\d]{0,4}$/;

/**
 * The decimal mark the cells' numbers are written with, by the cells that
 * say it unambiguously — `1.234,56`, `12,5`, `0,75` for a comma; `1,234.56`,
 * `12.5` for a point — or `undefined` when none does (every number whole, or
 * `1,234` alone). The majority wins.
 */
export function sniffDecimalMark(cells: Iterable<string>): DecimalMark | undefined {
  let comma = 0;
  let point = 0;
  for (const raw of cells) {
    if (!NUMBERISH.test(raw)) continue;
    const s = raw.replace(/[^\d.,]/g, "");
    const lastComma = s.lastIndexOf(",");
    const lastPoint = s.lastIndexOf(".");
    if (lastComma >= 0 && lastPoint >= 0) {
      if (lastComma > lastPoint) comma++;
      else point++;
      continue;
    }
    const mark = lastComma >= 0 ? "," : lastPoint >= 0 ? "." : undefined;
    if (!mark) continue;
    const parts = s.split(mark);
    // One mark followed by other than three digits is a decimal mark; two or more of it is grouping.
    if (parts.length === 2 && parts[1]!.length !== 3) {
      if (mark === ",") comma++;
      else point++;
    } else if (parts.length > 2) {
      if (mark === ",") point++;
      else comma++;
    }
  }
  if (comma === 0 && point === 0) return undefined;
  return comma > point ? "," : ".";
}

/**
 * A number as a spreadsheet's cell writes it, in canonical form (`"-1234.5"`):
 * grouping (spaces, narrow spaces, the other mark, apostrophes) dropped, the
 * decimal mark made a point, a currency sign or code before or after it and a
 * trailing `%` dropped, an accounting `(12.50)` made negative. `undefined`
 * when it is not a number. Never rounds.
 */
export function normalizeNumber(text: string, mark: DecimalMark): string | undefined {
  if (typeof text !== "string") return undefined;
  let s = text.trim().replace(/\u2212/g, "-");
  let negative = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) {
    s = paren[1]!.trim();
    negative = true;
  }
  // A currency sign or code, and a percent sign, around the number.
  s = s.replace(/^[^\d\-+.,]{1,4}/, "").replace(/[^\d.,]{1,4}$/, "").trim();
  if (/^[-+]/.test(s)) {
    negative = negative !== (s[0] === "-");
    s = s.slice(1).replace(/^[^\d.,]{1,4}/, "").trim();
  }
  // The integer part may be grouped by threes, and by nothing else: "1,5"
  // read with a decimal point is not a number, rather than fifteen.
  const at = s.lastIndexOf(mark);
  const intPart = at >= 0 ? s.slice(0, at) : s;
  const fracPart = at >= 0 ? s.slice(at + 1) : undefined;
  const groups = intPart.split(mark === "," ? /[\s\u00a0\u202f'.]/ : /[\s\u00a0\u202f',]/);
  if (groups.length > 1 && (groups[0]!.length === 0 || groups[0]!.length > 3 || groups.slice(1).some((g) => g.length !== 3))) return undefined;
  if (fracPart !== undefined && !/^\d+$/.test(fracPart)) return undefined;
  s = groups.join("") + (fracPart !== undefined ? `.${fracPart}` : "");
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) return undefined;
  if (s.startsWith(".")) s = `0${s}`;
  let [int, frac = ""] = s.split(".") as [string, string?];
  int = int.replace(/^0+(?=\d)/, "");
  frac = frac.replace(/0+$/, "");
  const canonical = frac ? `${int}.${frac}` : int;
  return negative && canonical !== "0" ? `-${canonical}` : canonical;
}

/**
 * The order of day and month in the cells' dates (`03/04/2026`), by the
 * cells that say it — a first part over 12 is a day (`dmy`), a second part
 * over 12 is a day (`mdy`) — or `undefined` when none does.
 */
export function sniffDateOrder(cells: Iterable<string>): DateOrder | undefined {
  let dmy = 0;
  let mdy = 0;
  let ymd = 0;
  for (const c of cells) {
    const m = /^\s*(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})\s*$/.exec(c);
    if (!m) continue;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (m[1]!.length === 4) ymd++;
    else if (a > 12 && b <= 12) dmy++;
    else if (b > 12 && a <= 12) mdy++;
  }
  if (ymd > dmy && ymd > mdy) return "ymd";
  if (dmy === 0 && mdy === 0) return undefined;
  return dmy >= mdy ? "dmy" : "mdy";
}

/** A date as an ISO date (`2026-04-17`): ISO itself, or day/month/year in `order`, slashes, dots or dashes. `undefined` when it is none. */
export function normalizeDate(text: string, order: DateOrder): string | undefined {
  if (typeof text !== "string") return undefined;
  const t = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(t);
  let y: number, m: number, d: number;
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else {
    const p = /^(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})$/.exec(t);
    if (!p) return undefined;
    const [a, b, c] = [p[1]!, p[2]!, p[3]!];
    if (a.length === 4) [y, m, d] = [Number(a), Number(b), Number(c)];
    else if (order === "mdy") [y, m, d] = [Number(c), Number(a), Number(b)];
    else [y, m, d] = [Number(c), Number(b), Number(a)];
    if (c.length === 2 && a.length !== 4) y = 2000 + y; // 17/04/26
    else if (c.length !== 4 && a.length !== 4) return undefined;
  }
  if (m < 1 || m > 12 || d < 1 || y < 1000 || y > 9999) return undefined;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > days) return undefined;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * One cell as a CSV writes it, safe to open in a spreadsheet:
 *
 * - **Formula injection is neutralised.** A cell starting with `=`, `+`,
 *   `-`, `@`, a tab or a carriage return is what Excel, Numbers and Sheets
 *   evaluate as a formula (OWASP's list), so it gets a leading apostrophe and
 *   shows as the text it is. A plain number (`-12.50`) is left alone: it
 *   cannot be a formula, and it must stay a number.
 * - **Long identifiers stay whole.** Excel reads a run of digits as a number
 *   and keeps 15 significant digits: a 24-digit RIB loses its last nine, and
 *   `00123` its zeros. Such a cell (all digits, 12 or more, or a leading
 *   zero) is written with a tab before it — Excel then keeps it as text, and
 *   a tab followed by digits only cannot be a formula. Reading it back trims it.
 * - Quoted when it holds the delimiter, a quote or a line break, quotes doubled.
 */
export function csvCell(value: string, delimiter: Delimiter = ","): string {
  let s = value;
  if (/^\d+$/.test(s) && (s.length >= 12 || (s.length > 1 && s.startsWith("0")))) s = `\t${s}`;
  else if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return s.includes(delimiter) || /["\r\n\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** A cell to write: text, or a number in canonical form (`{ num: "-1234.5" }`), written with the file's decimal mark. */
export type CsvCell = string | { num: string };

/**
 * How a CSV is laid out for the spreadsheet that opens it. Excel takes its
 * list separator and decimal mark from the system's region: in English
 * `,` and `1234.50`; in French, German and most of Europe `;` and `1234,50`
 * — a comma file opens there as one column, and `1234.50` as text.
 */
export interface CsvLayout {
  delimiter: Delimiter;
  decimalMark: DecimalMark;
}
export const CSV_LAYOUTS = {
  comma: { delimiter: ",", decimalMark: "." },
  semicolon: { delimiter: ";", decimalMark: "," },
} as const satisfies Record<string, CsvLayout>;

/** The layout a spreadsheet on a system in `locale` expects: a decimal-comma region gets `;` and `,`. */
export function layoutForLocale(locale: string | undefined): keyof typeof CSV_LAYOUTS {
  try {
    const decimal = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === "decimal")?.value;
    return decimal === "," ? "semicolon" : "comma";
  } catch {
    return "comma";
  }
}

/**
 * A table as a CSV file: UTF-8 with a byte-order mark (without it Excel reads
 * "é" as "Ã©"), CRLF line ends, text cells through `csvCell`, numbers with
 * the layout's decimal mark and no grouping (a number is never neutralised:
 * it cannot be a formula).
 */
export function writeCsv(rows: readonly (readonly CsvCell[])[], layout: CsvLayout = CSV_LAYOUTS.comma): Blob {
  const { delimiter, decimalMark } = layout;
  const cell = (c: CsvCell) => {
    if (typeof c === "string") return csvCell(c, delimiter);
    const n = decimalMark === "," ? c.num.replace(".", ",") : c.num;
    return n.includes(delimiter) ? `"${n}"` : n;
  };
  const body = rows.map((r) => r.map(cell).join(delimiter)).join("\r\n");
  return new Blob(["\uFEFF", body, "\r\n"], { type: "text/csv;charset=utf-8" });
}

/** A cell read back from a CSV this app (or a spreadsheet) wrote: the neutralising apostrophe and the identifier's tab undone. */
export function cleanCell(cell: string): string {
  if (/^\t\d+$/.test(cell)) return cell.slice(1);
  if (/^'[=+\-@\t\r]/.test(cell)) return cell.slice(1);
  return cell.trim();
}
