import {
  BANK_FIELDS,
  annexLabel,
  citedLetters,
  computeTotals,
  formatDate,
  formatMoney,
  formatMoneyPlain,
  lineAmount,
  showTaxColumn,
  t,
  termsPresetLabel,
  type Invoice,
  type Party,
} from "@invoice-maker/core";

/**
 * The invoice as the Typst template reads it: every string already formatted
 * by core (money, dates, labels), every editable value tagged with a stable
 * field id. The template does layout only — it never computes a total or
 * formats a number, so the PDF cannot disagree with the rest of the app.
 *
 * It travels as JSON (`/data.json` in the compiler's virtual file system),
 * which also means user text is never parsed as Typst markup: a `#` or `*` in
 * an item title prints as itself.
 */

export interface Field {
  id: string;
  text: string;
}

export interface InvoiceView {
  lang: "en" | "fr";
  label: Record<string, string>;
  number: Field;
  issueDate: Field;
  dueDate: Field | null;
  terms: string | null;
  from: Field[];
  billTo: Field[];
  showTax: boolean;
  items: Array<{
    title: Field;
    cites: string[];
    description: Field | null;
    qty: Field;
    unitPrice: Field;
    tax: string;
    amount: string;
  }>;
  totals: Array<{ label: string; amount: string; strong?: boolean }>;
  bank: Array<{ label: string; value: string }>;
  note: string;
  annexes: string[];
}

const PARTY_LINES = ["name", "address", "email", "phone", "website"] as const;

function partyFields(prefix: string, party: Party): Field[] {
  return PARTY_LINES.flatMap((key) =>
    party[key] ? [{ id: `${prefix}.${key}`, text: party[key]! }] : [],
  );
}

export function invoiceView(invoice: Invoice): InvoiceView {
  const lang = invoice.language;
  const currency = invoice.currency;
  const totals = computeTotals(invoice);
  const showTax = showTaxColumn(invoice, totals);
  const money = (m: number) => formatMoney(m, currency);

  const label = Object.fromEntries(
    (
      [
        "invoice", "billTo", "from", "number", "issueDate", "dueDate", "terms", "item", "qty",
        "unitPrice", "taxPct", "amount", "paymentInfo", "annexes",
      ] as const
    ).map((k) => [k, t(lang, k)]),
  );

  const rows: InvoiceView["totals"] = [{ label: t(lang, "subtotal"), amount: money(totals.subtotal) }];
  if (invoice.discount) {
    const pct = invoice.discount.kind === "pct" ? ` (${invoice.discount.value}%)` : "";
    rows.push({ label: `${t(lang, "discount")}${pct}`, amount: money(-totals.discountAmt) });
  }
  if (showTax) rows.push({ label: t(lang, "tax"), amount: money(totals.taxAmt) });
  rows.push({ label: t(lang, "total"), amount: money(totals.total) });
  if (invoice.paid) rows.push({ label: t(lang, "paid"), amount: money(-totals.paid) });
  rows.push({ label: t(lang, "balanceDue"), amount: money(totals.balanceDue), strong: true });

  const bank = invoice.footer.bank ?? {};
  const terms = invoice.terms
    ? invoice.terms.preset
      ? termsPresetLabel(lang, invoice.terms.preset)
      : invoice.terms.text || null
    : null;

  return {
    lang,
    label,
    number: { id: "number", text: invoice.number ?? "" },
    issueDate: { id: "issueDate", text: formatDate(invoice.issueDate, lang) },
    dueDate: invoice.dueDate ? { id: "dueDate", text: formatDate(invoice.dueDate, lang) } : null,
    terms,
    from: partyFields("from", invoice.from),
    billTo: partyFields("billTo", invoice.billTo),
    showTax,
    items: invoice.items.map((item) => ({
      title: { id: `items.${item.id}.title`, text: item.title },
      cites: citedLetters(item.annexRefs, invoice.annexes),
      description: item.description
        ? { id: `items.${item.id}.description`, text: item.description }
        : null,
      qty: { id: `items.${item.id}.qty`, text: String(item.qty) },
      unitPrice: { id: `items.${item.id}.unitPrice`, text: formatMoneyPlain(item.unitPrice, currency) },
      tax: item.taxPct ? `${item.taxPct}%` : "—",
      amount: money(lineAmount(item, currency)),
    })),
    totals: rows,
    bank: BANK_FIELDS.filter(({ key }) => bank[key]).map(({ key, labelKey }) => ({
      label: t(lang, labelKey),
      value: bank[key]!,
    })),
    note: invoice.footer.note ?? t(lang, "thankYou"),
    annexes: invoice.annexes.map((a, i) => annexLabel(lang, i, a)),
  };
}
