import { z } from "zod";

/**
 * The small values every v3 record is made of. Each schema states a rule of
 * the domain, enforced wherever the value is parsed — an import, a worker or
 * IPC message, a storage read — not only in the form that edits it.
 */

/**
 * Keys that reach an object's prototype. No id may be one and no patch path
 * may contain one: assigned as a key, `__proto__` replaces the prototype
 * instead of adding a field (a parser that copies keys drops it silently),
 * and applied as a patch, any of them can rewrite `Object.prototype`.
 */
export const RESERVED_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/**
 * A record id: 1–64 of `A–Z a–z 0–9 _ -`, never a reserved key. Covers
 * `crypto.randomUUID()` and short tokens, and nothing that would need escaping
 * in a storage key, a patch path, a URL or a file name inside an export
 * package. Ids are used as keys (custom cells by column id), so every
 * schema-valid document can have every edit logged as a patch.
 */
export const IdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, { error: "Id must be 1–64 of A–Z, a–z, 0–9, _ and -" })
  .refine((id) => !RESERVED_KEYS.has(id), {
    error: (issue) => `${String(issue.input)} cannot be an id`,
  });
export type Id = string;

// Whitespace (including no-break and ideographic spaces), characters that
// render as nothing (zero-width space and joiners, word joiner, BOM, the
// other default-ignorables, the blank Braille pattern U+2800) and control
// characters. Combining marks (\p{M}) are removed too: alone they attach to
// nothing, and beside a letter the letter keeps the text non-blank.
const INVISIBLE = /[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\p{M}\u2800]/gu;

/** Text that must say something: at least one character that prints. */
export const NonBlankSchema = z
  .string()
  .refine((s) => s.replace(INVISIBLE, "") !== "", { error: "Must not be blank" });

/** A real calendar date, `YYYY-MM-DD` ("2026-02-29" is not one). */
export const IsoDateSchema = z.iso.date();
export type IsoDate = string;

/** A UTC instant, `2026-10-25T09:30:00.000Z`. */
export const IsoDateTimeSchema = z.iso.datetime();
export type IsoDateTime = string;

/**
 * Integer minor units in the document's currency (1234 is $12.34, ¥1234 or
 * 1.234 BHD). There are no floats in money anywhere.
 */
export type Money = number;

/**
 * The largest magnitude any amount may have: 10^15 minor units — ten trillion
 * US dollars, roughly 600 million dollars' worth of Indonesian rupiah, and
 * still millions of dollars' worth in the currencies with the smallest minor
 * units (Lebanese pound, Iranian rial).
 *
 * The bound exists so that every amount stays an exact JS number: the totals
 * compute in bigint, and every amount they produce must be within it. The
 * document schema checks each line, discount share and tax, and the total;
 * the paid amount and the balance depend on the payments, which are records
 * of their own, so whatever writes a payment checks those
 * (`amountBoundProblem(document, payments)`). 10^15 is under
 * `Number.MAX_SAFE_INTEGER` (≈ 9.007 × 10^15) with margin, and is a round
 * number a user can be told.
 */
export const MAX_AMOUNT = 10 ** 15;

/** An amount that may be negative: a unit price (a credit line), a custom money cell. */
export const AmountSchema = z.number().int().min(-MAX_AMOUNT).max(MAX_AMOUNT);

/**
 * An amount that cannot be negative: a fixed discount (a negative one would be a
 * surcharge). Payments use their own rule — never zero, negative for a refund.
 */
export const UnsignedAmountSchema = z.number().int().min(0).max(MAX_AMOUNT);

/** The languages fixed labels exist in. They translate labels only, never the user's text. */
export const LanguageSchema = z.enum(["en", "fr"]);
export type Language = z.infer<typeof LanguageSchema>;

export const PaperSizeSchema = z.enum(["a4", "letter"]);
export type PaperSize = z.infer<typeof PaperSizeSchema>;

/** What a document is. A credit note reverses all or part of an issued invoice. */
export const DocumentKindSchema = z.enum(["invoice", "creditNote"]);
export type DocumentKind = z.infer<typeof DocumentKindSchema>;
