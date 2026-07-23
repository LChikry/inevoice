import { newId } from "./id";
import { todayISO } from "./dates";
import { dueDateFromTerms } from "./terms";
import type { Invoice, Profile, SlotName, VariantId } from "./types";

export const DEFAULT_SLOTS: Record<SlotName, VariantId> = {
  header: "header/A",
  parties: "parties/A",
  items: "items/A",
  totals: "totals/A",
  footer: "footer/A",
};

export function newInvoice(profile?: Profile, overrides?: Partial<Invoice>): Invoice {
  const now = new Date().toISOString();
  const issueDate = todayISO();
  const terms = profile?.defaultTerms;
  return {
    schemaVersion: 1,
    id: newId(),
    status: "draft",
    language: profile?.defaultLanguage ?? "en",
    currency: profile?.defaultCurrency ?? "USD",
    issueDate,
    ...(terms?.preset ? { dueDate: dueDateFromTerms(terms.preset, issueDate) } : {}),
    ...(terms ? { terms } : {}),
    from: { ...profile?.from },
    billTo: {},
    items: [],
    footer: { ...profile?.footer },
    slots: { ...DEFAULT_SLOTS },
    attachments: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
