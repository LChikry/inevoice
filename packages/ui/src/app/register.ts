import type { DocumentSummary } from "@inevoice/engine";

/**
 * The **register**'s logic (SV3): every document as a row — its state, a
 * search text — and the filters, sorts, groups and totals Home shows. Pure
 * and DOM-free, so 10,000 documents are tested without a browser; the
 * rows are worked out once per library change (`registerRows`), and each
 * filter or sort then walks plain arrays (the budget: ≤ 100 ms at 10,000).
 */

/** A document's state in the register. Overdue: issued, money still due, and its due date past. */
export type RegisterStatus = "draft" | "creditNote" | "paid" | "partlyPaid" | "unpaid" | "overdue";

export const STATUS_LABEL: Record<RegisterStatus, string> = {
  draft: "Draft",
  creditNote: "Credit note",
  paid: "Paid",
  partlyPaid: "Part paid",
  unpaid: "Unpaid",
  overdue: "Overdue",
};

export function statusOf(d: DocumentSummary, today: string): RegisterStatus {
  if (d.status === "draft") return "draft";
  if (d.kind === "creditNote") return "creditNote";
  if (d.balanceDue <= 0) return "paid";
  if (d.dueDate !== undefined && d.dueDate < today) return "overdue";
  return d.paid > 0 ? "partlyPaid" : "unpaid";
}

export interface RegisterRow {
  doc: DocumentSummary;
  status: RegisterStatus;
  /** The client as the register names it: the saved client's name, else the name on the document. */
  client: string;
  /** What the money columns show as due: nothing for a credit note. */
  balance: number;
  /** Everything a search looks in, folded (lower case, no accents). */
  text: string;
}

/** Lower case, accents and the letters that do not decompose (ł, ø, ß…) folded, so "lodz" finds "Łódź". */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[łøđßæœı]/g, (c) => ({ ł: "l", ø: "o", đ: "d", ß: "ss", æ: "ae", œ: "oe", ı: "i" })[c]!);
}

export function registerRows(docs: readonly DocumentSummary[], clientNames: ReadonlyMap<string, string>, today: string): RegisterRow[] {
  return docs.map((doc) => {
    const saved = doc.clientId ? clientNames.get(doc.clientId) : undefined;
    const client = saved || doc.buyerName;
    const status = statusOf(doc, today);
    return {
      doc,
      status,
      client,
      balance: status === "creditNote" ? 0 : doc.balanceDue,
      text: fold([doc.number, client, doc.buyerName, doc.firstLine, doc.credits].filter(Boolean).join("\u0001")),
    };
  });
}

export interface RegisterFilter {
  search: string;
  /** "open": issued invoices with money due (unpaid, part paid, overdue). */
  status: "all" | "drafts" | "open" | "overdue" | "paid" | "creditNotes";
  year: number | "all";
  /** A client id; "none": documents with no saved client. */
  client: string | "all" | "none";
}

const STATUS_MATCH: Record<RegisterFilter["status"], (s: RegisterStatus) => boolean> = {
  all: () => true,
  drafts: (s) => s === "draft",
  open: (s) => s === "unpaid" || s === "partlyPaid" || s === "overdue",
  overdue: (s) => s === "overdue",
  paid: (s) => s === "paid",
  creditNotes: (s) => s === "creditNote",
};

export function filterRows(rows: readonly RegisterRow[], f: RegisterFilter): RegisterRow[] {
  const q = fold(f.search.trim());
  const status = STATUS_MATCH[f.status];
  const year = f.year === "all" ? undefined : String(f.year);
  return rows.filter(
    (r) =>
      status(r.status) &&
      (year === undefined || r.doc.issueDate.startsWith(year)) &&
      (f.client === "all" || (f.client === "none" ? !r.doc.clientId : r.doc.clientId === f.client)) &&
      (q === "" || r.text.includes(q)),
  );
}

export type SortKey = "number" | "client" | "issueDate" | "dueDate" | "status" | "total" | "paid" | "balance";
export interface RegisterSort {
  key: SortKey;
  dir: "asc" | "desc";
}

const STATUS_ORDER: Record<RegisterStatus, number> = { overdue: 0, unpaid: 1, partlyPaid: 2, paid: 3, creditNote: 4, draft: 5 };
const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * A sorted copy. Rows with nothing to sort by (a draft's number, a missing
 * due date, no client) go last whichever the direction; ties are broken by
 * issue date, then number, newest first.
 */
export function sortRows(rows: readonly RegisterRow[], sort: RegisterSort): RegisterRow[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  const value = (r: RegisterRow): string | number | undefined => {
    switch (sort.key) {
      case "number":
        return r.doc.number;
      case "client":
        return r.client || undefined;
      case "issueDate":
        return r.doc.issueDate;
      case "dueDate":
        return r.doc.dueDate;
      case "status":
        return STATUS_ORDER[r.status];
      case "total":
        return r.doc.total;
      case "paid":
        return r.doc.paid;
      case "balance":
        return r.balance;
    }
  };
  const keyed = rows.map((r) => ({ r, v: value(r) }));
  keyed.sort((a, b) => {
    if (a.v === undefined || b.v === undefined) {
      if (a.v !== b.v) return a.v === undefined ? 1 : -1;
    } else {
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : collator.compare(String(a.v), String(b.v));
      if (c !== 0) return sign * c;
    }
    return (
      collator.compare(b.r.doc.issueDate, a.r.doc.issueDate) || collator.compare(b.r.doc.number ?? "", a.r.doc.number ?? "")
    );
  });
  return keyed.map((k) => k.r);
}

export interface CurrencyTotals {
  currency: string;
  /** Issued invoices shown. */
  invoices: number;
  /** Their totals. */
  invoiced: number;
  /** Issued credit notes' totals. */
  credited: number;
  /** Paid against the invoices. */
  paid: number;
  /** Still due on them. */
  outstanding: number;
  /** Of which past its due date. */
  overdue: number;
}

/** What the rows shown add up to, per currency (amounts in different currencies are never added). */
export function totalsOf(rows: readonly RegisterRow[]): { drafts: number; byCurrency: CurrencyTotals[] } {
  let drafts = 0;
  const by = new Map<string, CurrencyTotals>();
  for (const r of rows) {
    if (r.status === "draft") {
      drafts++;
      continue;
    }
    const c = r.doc.currency;
    let t = by.get(c);
    if (!t) by.set(c, (t = { currency: c, invoices: 0, invoiced: 0, credited: 0, paid: 0, outstanding: 0, overdue: 0 }));
    if (r.status === "creditNote") {
      t.credited += r.doc.total;
      continue;
    }
    t.invoices++;
    t.invoiced += r.doc.total;
    t.paid += r.doc.paid;
    if (r.balance > 0) {
      t.outstanding += r.balance;
      if (r.status === "overdue") t.overdue += r.balance;
    }
  }
  return { drafts, byCurrency: [...by.values()].sort((a, b) => a.currency.localeCompare(b.currency)) };
}

export const UNREGISTERED = "Unregistered";

/** The rows by client, in their order within each; clients by name, the unregistered (no saved client) last. */
export function groupRows(rows: readonly RegisterRow[]): Array<{ key: string; name: string; rows: RegisterRow[] }> {
  const groups = new Map<string, { key: string; name: string; rows: RegisterRow[] }>();
  for (const r of rows) {
    const key = r.doc.clientId ?? "";
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, name: key ? r.client || "Unnamed client" : UNREGISTERED, rows: [] }));
    g.rows.push(r);
  }
  return [...groups.values()].sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : collator.compare(a.name, b.name)));
}

/** The years with documents, newest first. */
export function yearsOf(rows: readonly RegisterRow[]): number[] {
  return [...new Set(rows.map((r) => Number(r.doc.issueDate.slice(0, 4))))].sort((a, b) => b - a);
}
