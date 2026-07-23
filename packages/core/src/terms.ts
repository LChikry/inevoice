import type { TermsPreset } from "./types";

export const TERM_DAYS: Record<TermsPreset, number> = {
  receipt: 0,
  net15: 15,
  net30: 30,
  net45: 45,
};

/** Issue date + preset days, on ISO dates (YYYY-MM-DD), UTC-safe. */
export function dueDateFromTerms(preset: TermsPreset, issueDate: string): string {
  const d = new Date(`${issueDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid ISO date: ${issueDate}`);
  d.setUTCDate(d.getUTCDate() + TERM_DAYS[preset]);
  return d.toISOString().slice(0, 10);
}
