import type { Business, MonthDay, Series } from "../record/business";
import { DocumentNumberSchema, type DocumentNumber } from "../record/document";
import type { DocumentKind, IsoDate } from "../record/scalars";

/**
 * **Invoice series** — numbering templates, fiscal years and the defaults a
 * business starts with (PLAN decision 4). Pure: allocation itself (the next
 * free sequence, inside the transaction that freezes the document) is the
 * engine's, and storage's unique indexes are the backstop.
 *
 * A template is literal `A–Z 0–9 -` and these tokens:
 * - `{CODE}` — the business's numbering code (`ACME`);
 * - `{YY}` / `{YYYY}` — the fiscal year (the calendar year it starts in);
 * - `{SERIES}` — the series letter (`B`, `CN`), or nothing for a series
 *   without one;
 * - `{SEQ}` / `{SEQ:n}` — the sequence, zero-padded to `n` digits (1–9).
 *   Past `n` digits it grows rather than wraps: 10000 under `{SEQ:4}` is
 *   `10000`, and the 16-character limit is what stops it.
 */

export const DEFAULT_TEMPLATE = "{CODE}-{YY}{SERIES}-{SEQ:4}";

/** The ids of the series a business gets when it has none of a kind. */
export const DEFAULT_SERIES_IDS = { invoice: "invoice", creditNote: "credit-note" } as const;

/**
 * The series a business issues `kind` in when it has not set one up: invoices
 * with no letter (`ACME-26-0001`), credit notes as `CN` (`ACME-26CN-0001`) —
 * two letters, so they can never collide with a one-letter invoice series.
 */
export function defaultSeries(kind: DocumentKind): Series {
  return kind === "invoice"
    ? { id: DEFAULT_SERIES_IDS.invoice, kind, template: DEFAULT_TEMPLATE }
    : { id: DEFAULT_SERIES_IDS.creditNote, kind, letter: "CN", template: DEFAULT_TEMPLATE };
}

/**
 * The series `kind` is issued in: the business's first of that kind, or the
 * default one (which issuing then adds to the business, so the series it
 * numbered in is on record).
 */
export function seriesFor(
  business: Pick<Business, "numbering">,
  kind: DocumentKind,
): { series: Series; isNew: boolean } {
  const list = read(read(business, "numbering"), "series");
  const found = Array.isArray(list)
    ? (list as unknown[]).find((s): s is Series => read(s, "kind") === kind)
    : undefined;
  return found ? { series: found, isNew: false } : { series: defaultSeries(kind), isNew: true };
}

/** `value[key]` when `value` is an object, else `undefined`: these functions never throw on data. */
function read(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * The fiscal year `date` falls in, named by the calendar year it starts in:
 * with a 1 April start, 2026-03-31 is in fiscal year 2025 and 2026-04-01 in
 * 2026. Never throws: a date that is not `YYYY-MM-DD` gives `undefined`.
 */
export function fiscalYearOf(date: IsoDate, start: MonthDay): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof date === "string" ? date : "");
  if (!m) return undefined;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const startMonth = read(start, "month");
  const startDay = read(start, "day");
  if (typeof startMonth !== "number" || typeof startDay !== "number") return undefined;
  const before = month < startMonth || (month === startMonth && day < startDay);
  return before ? year - 1 : year;
}

type Token =
  | { kind: "literal"; text: string }
  | { kind: "code" }
  | { kind: "yy" }
  | { kind: "yyyy" }
  | { kind: "series" }
  | { kind: "seq"; width: number };

/** A template as tokens, or why it is not one. */
export function parseTemplate(template: string): { ok: true; tokens: Token[] } | { ok: false; error: string } {
  if (typeof template !== "string") return { ok: false, error: "A template is text" };
  const tokens: Token[] = [];
  const re = /\{([A-Z]+)(?::(\d+))?\}|([A-Z0-9-]+)|(.)/gy;
  let m: RegExpExecArray | null;
  while ((m = re.exec(template)) !== null) {
    if (m[4] !== undefined) {
      const ch = m[4];
      return {
        ok: false,
        error:
          ch === "{" || ch === "}"
            ? `Unknown or unclosed token at "${template.slice(m.index)}"`
            : `"${ch}" cannot be in a number: only A–Z, 0–9, - and the tokens`,
      };
    }
    if (m[3] !== undefined) {
      tokens.push({ kind: "literal", text: m[3] });
      continue;
    }
    const name = m[1]!;
    const width = m[2];
    if (name === "SEQ") {
      const n = width === undefined ? 1 : Number(width);
      if (!Number.isInteger(n) || n < 1 || n > 9) {
        return { ok: false, error: "{SEQ:n} pads to 1–9 digits" };
      }
      tokens.push({ kind: "seq", width: n });
    } else if (width !== undefined) {
      return { ok: false, error: `{${name}} takes no width` };
    } else if (name === "CODE") tokens.push({ kind: "code" });
    else if (name === "YY") tokens.push({ kind: "yy" });
    else if (name === "YYYY") tokens.push({ kind: "yyyy" });
    else if (name === "SERIES") tokens.push({ kind: "series" });
    else return { ok: false, error: `Unknown token {${name}}` };
  }
  const count = (k: Token["kind"]) => tokens.filter((t) => t.kind === k).length;
  if (count("seq") !== 1) return { ok: false, error: "A template has exactly one {SEQ}" };
  // Without the year, numbers would repeat when the sequence restarts at the
  // next fiscal year — and storage refuses a number twice.
  if (count("yy") + count("yyyy") === 0) {
    return { ok: false, error: "A template needs the fiscal year ({YY} or {YYYY}): the sequence restarts each year" };
  }
  return { ok: true, tokens };
}

export interface NumberParts {
  /** The business's numbering code. */
  code: string | undefined;
  /** The series' letter, if it has one. */
  letter: string | undefined;
  fiscalYear: number;
  sequence: number;
}

/**
 * The number `template` gives for `parts`, or why it gives none: a template
 * that does not parse, a code it needs and the business has not set, or a
 * result outside decision 4's limits (`DocumentNumberSchema`: 1–16 of
 * `A–Z 0–9`, single hyphens between). Checked on the number that would be
 * produced, so `{SEQ:4}` past 9999, or a long code, is caught at the number
 * it breaks on.
 */
export function formatNumber(
  template: string,
  parts: NumberParts,
): { ok: true; number: DocumentNumber } | { ok: false; error: string } {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return parsed;
  const code = read(parts, "code");
  const letter = read(parts, "letter");
  const fiscalYear = read(parts, "fiscalYear");
  const sequence = read(parts, "sequence");
  if (!Number.isInteger(fiscalYear) || !Number.isInteger(sequence) || (sequence as number) < 1) {
    return { ok: false, error: "A number needs a fiscal year and a sequence from 1" };
  }
  let out = "";
  for (const t of parsed.tokens) {
    switch (t.kind) {
      case "literal":
        out += t.text;
        break;
      case "code":
        if (typeof code !== "string" || code === "") {
          return { ok: false, error: "The business has no numbering code yet" };
        }
        out += code;
        break;
      case "yy":
        out += String((fiscalYear as number) % 100).padStart(2, "0");
        break;
      case "yyyy":
        out += String(fiscalYear);
        break;
      case "series":
        out += typeof letter === "string" ? letter : "";
        break;
      case "seq":
        out += String(sequence).padStart(t.width, "0");
        break;
    }
  }
  const checked = DocumentNumberSchema.safeParse(out);
  if (!checked.success) {
    return { ok: false, error: `${out}: ${checked.error.issues[0]?.message ?? "not a number"}` };
  }
  return { ok: true, number: out };
}

/**
 * Why `series` cannot number the next document of `fiscalYear` (whose
 * sequence would be `nextSequence`), or `undefined` when it can. The check
 * a settings form shows as the user types a template.
 */
export function seriesProblem(
  business: Pick<Business, "numbering">,
  series: Series,
  fiscalYear: number,
  nextSequence = 1,
): string | undefined {
  const template = read(series, "template") as string;
  const letter = read(series, "letter");
  const parsed = parseTemplate(template);
  if (!parsed.ok) return parsed.error;
  if (letter !== undefined && !parsed.tokens.some((t) => t.kind === "series")) {
    return `The series has the letter ${String(letter)}, but its template has no {SERIES}`;
  }
  const r = formatNumber(template, {
    code: read(read(business, "numbering"), "code") as string | undefined,
    letter: letter as string | undefined,
    fiscalYear,
    sequence: nextSequence,
  });
  return r.ok ? undefined : r.error;
}

/** The next sequence after `sequences` (the ones issued in a series and year): highest + 1. */
export function nextSequence(sequences: Iterable<number>): number {
  let max = 0;
  const list: unknown =
    typeof sequences === "object" && sequences !== null && Symbol.iterator in sequences
      ? sequences
      : [];
  for (const s of list as Iterable<unknown>) {
    if (Number.isInteger(s) && (s as number) > max) max = s as number;
  }
  return max + 1;
}
