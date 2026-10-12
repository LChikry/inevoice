/**
 * Acronym from a BILL TO / client name: initials of words; single word →
 * first 3 letters. Diacritics stripped, uppercased. Empty name → "INV".
 */
export function deriveAcronym(name: string): string {
  const clean = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const words = clean.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (words.length === 0) return "INV";
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  return words.map((w) => w[0]!).join("").toUpperCase();
}

/**
 * The form every stored acronym takes: trimmed and upper case. Uniqueness is
 * enforced on this form, so "ai" and "AI " cannot both exist.
 */
export function normalizeAcronym(raw: string): string {
  return raw.trim().toUpperCase();
}

/** Whether `acronym` could be stored as it is: non-empty and already normalised. */
export function isAcronym(acronym: string): boolean {
  return acronym !== "" && acronym === normalizeAcronym(acronym);
}

/**
 * A client could not be stored because another one already has its acronym.
 * Acronyms are unique so that an acronym's number sequence belongs to exactly
 * one client. Thrown by storage, which is where the rule is enforced.
 */
export class AcronymTakenError extends Error {
  constructor(readonly acronym: string) {
    super(`Acronym "${acronym}" is already used by another client.`);
    this.name = "AcronymTakenError";
  }
}

/**
 * Acronyms are unique across clients: on collision, suffix a digit
 * (MMC → MMC2 → MMC3 …). The result is still only a suggestion.
 */
export function disambiguateAcronym(base: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}${i}`;
    if (!set.has(candidate)) return candidate;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Next number for an acronym: max existing NNN + 1, computed from stored
 * invoice numbers (never a stored counter). 3-digit padded, grows past 999.
 */
export function suggestNumber(
  acronym: string,
  existingNumbers: Iterable<string | undefined>,
): string {
  const re = new RegExp(`^${escapeRegExp(acronym)}-(\\d+)$`);
  let max = 0;
  for (const n of existingNumbers) {
    const m = n ? re.exec(n) : null;
    if (m) max = Math.max(max, parseInt(m[1]!, 10));
  }
  return `${acronym}-${String(max + 1).padStart(3, "0")}`;
}
