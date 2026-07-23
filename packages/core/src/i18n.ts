import type { Lang, TermsPreset } from "./types";

/**
 * Fixed invoice labels only — the app UI stays English. Keys are shared by
 * both render paths (HTML editor + react-pdf).
 */
const en = {
  invoice: "Invoice",
  billTo: "Bill To",
  from: "From",
  number: "Invoice No.",
  issueDate: "Issue Date",
  dueDate: "Due Date",
  terms: "Terms",
  item: "Item",
  qty: "Qty",
  unitPrice: "Unit Price",
  taxPct: "Tax %",
  amount: "Amount",
  subtotal: "Subtotal",
  discount: "Discount",
  tax: "Tax",
  total: "Total",
  balanceDue: "Balance Due",
  paid: "Paid",
  annex: "Annex",
  annexes: "Annexes",
  paymentInfo: "Payment Information",
  accountName: "Account Name",
  bankName: "Bank",
  iban: "IBAN",
  rib: "RIB",
  swift: "SWIFT",
  accountNumber: "Account No.",
  thankYou: "Thank you for your business.",
  page: "Page",
} as const;

export type LabelKey = keyof typeof en;

const fr: Record<LabelKey, string> = {
  invoice: "Facture",
  billTo: "Facturé à",
  from: "De",
  number: "Facture N°",
  issueDate: "Date d'émission",
  dueDate: "Date d'échéance",
  terms: "Conditions",
  item: "Désignation",
  qty: "Qté",
  unitPrice: "Prix unitaire",
  taxPct: "Taxe %",
  amount: "Montant",
  subtotal: "Sous-total",
  discount: "Remise",
  tax: "Taxe",
  total: "Total",
  balanceDue: "Solde dû",
  paid: "Payé",
  annex: "Pièce jointe",
  annexes: "Pièces jointes",
  paymentInfo: "Informations de paiement",
  accountName: "Titulaire du compte",
  bankName: "Banque",
  iban: "IBAN",
  rib: "RIB",
  swift: "SWIFT",
  accountNumber: "N° de compte",
  thankYou: "Merci de votre confiance.",
  page: "Page",
};

const tables: Record<Lang, Record<LabelKey, string>> = { en, fr };

export function t(lang: Lang, key: LabelKey): string {
  return tables[lang][key];
}

const termsPresetEn: Record<TermsPreset, string> = {
  receipt: "Due on receipt",
  net15: "Net 15",
  net30: "Net 30",
  net45: "Net 45",
};

const termsPresetFr: Record<TermsPreset, string> = {
  receipt: "Payable à réception",
  net15: "Net 15",
  net30: "Net 30",
  net45: "Net 45",
};

export function termsPresetLabel(lang: Lang, preset: TermsPreset): string {
  return (lang === "fr" ? termsPresetFr : termsPresetEn)[preset];
}
