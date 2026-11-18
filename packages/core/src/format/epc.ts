import type { Money } from "../record/scalars";

/**
 * The text of a **payment QR** for a SEPA credit transfer — the European
 * Payments Council's "Quick Response code: guidelines to enable data capture
 * for the initiation of a SEPA credit transfer" (EPC069-12), version 002,
 * which banking apps across the euro area read: the payer scans it and the
 * transfer is filled in, payee, IBAN, amount and reference.
 *
 * Lines, separated by LF, the last one written being the last filled:
 * `BCD`, `002`, `1` (UTF-8), `SCT`, the BIC (optional in version 002), the
 * payee's name (≤ 70), the IBAN, `EUR` and the amount (0.01–999999999.99,
 * a point before the cents), a purpose code, a structured reference, an
 * unstructured remittance text (≤ 140) — the document's number here.
 *
 * Only euros can be asked for; a credit note is not paid by its buyer.
 * Pure: never throws on what a draft can hold.
 */
export interface TransferQrInput {
  kind: "invoice" | "creditNote";
  currency: string;
  /** The account printed on the document (draft strength: as typed). */
  account?: { holder: string; iban?: string | undefined; bic?: string | undefined } | undefined;
  /** What is left to pay, in cents. */
  amountDue: Money;
  /** The document's number once it has one. */
  reference?: string | undefined;
}

/** Why a document has no transfer QR. */
export type TransferQrMissing = "currency" | "iban" | "bic" | "holder" | "creditNote" | "amount";

export function transferQrText(input: TransferQrInput): { ok: true; text: string } | { ok: false; reason: TransferQrMissing } {
  // Read as plain data: whatever arrives, an answer, never a throw.
  const at = (o: unknown, key: string): unknown => (typeof o === "object" && o !== null ? (o as Record<string, unknown>)[key] : undefined);
  const account = at(input, "account");
  if (at(input, "kind") === "creditNote") return { ok: false, reason: "creditNote" };
  if (at(input, "currency") !== "EUR") return { ok: false, reason: "currency" };
  const iban = compact(at(account, "iban"));
  if (!iban || !/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(iban) || !ibanCheckDigitsOk(iban)) return { ok: false, reason: "iban" };
  const bic = compact(at(account, "bic"));
  if (bic && !/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) return { ok: false, reason: "bic" };
  // The bank checks this name against the account's (verification of payee):
  // shortening it would make the check fail, so a longer one gets no QR.
  const holder = text(at(account, "holder"));
  if (holder === "" || holder.length > 70) return { ok: false, reason: "holder" };
  const cents = at(input, "amountDue");
  if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < 1 || cents > 99_999_999_999) return { ok: false, reason: "amount" };
  const amount = `EUR${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
  const lines = ["BCD", "002", "1", "SCT", bic, holder, iban, amount];
  const reference = text(at(input, "reference")).slice(0, 140);
  if (reference !== "") lines.push("", "", reference);
  return { ok: true, text: lines.join("\n") };
}

function compact(s: unknown): string {
  return typeof s === "string" ? s.replace(/\s+/g, "").toUpperCase() : "";
}

/** `s` trimmed, its runs of white space one space; "" for what is not a string. */
function text(s: unknown): string {
  return typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "";
}

/** ISO 13616 mod-97: the IBAN rotated, letters as numbers, is ≡ 1 (mod 97). */
function ibanCheckDigitsOk(iban: string): boolean {
  const rotated = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rotated) {
    const value = ch >= "A" ? ch.charCodeAt(0) - 55 : ch.charCodeAt(0) - 48;
    remainder = (remainder * (value >= 10 ? 100 : 10) + value) % 97;
  }
  return remainder === 1;
}
