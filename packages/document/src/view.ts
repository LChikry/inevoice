import {
  TAX_ID_SCHEMES,
  annexLetter,
  computedCells,
  countryName,
  formatAmount,
  formatDate,
  formatDecimal,
  formatMoney,
  label,
  showsTax,
  transferQrText,
  termsLabel,
  unitLabel,
  type CellValue,
  type ColumnType,
  type CurrencyCode,
  type Document,
  type DocumentTotals,
  type Language,
  type LabelKey,
  type Line,
  type PartySnapshot,
  type TransferQrMissing,
} from "@inevoice/core";
import type { Design } from "./design";

/**
 * The **record view**: a document as the Typst program reads it — every
 * string already formatted (money, dates, labels), every editable value
 * tagged with a field id. The program does layout only; it never computes a
 * total or formats a number, so a page cannot disagree with the rest of the
 * app. User text travels only in this JSON, never in Typst source, so a `#`
 * or `*` typed in a title prints as itself.
 *
 * Two modes. `print` is the PDF: what is empty is left out. `edit` is the
 * Page view, and **the Page view is the PDF** (owner, 2026-11-15): it is
 * laid out exactly as print is, so it paginates the same. Two kinds of
 * empty value keep that true:
 * - an empty value inside a line that prints anyway (a party's name, a
 *   line's title, unit or custom cell) shows as a muted affordance when
 *   editing and as the same text *hidden* in print (`ghost`), so it takes
 *   the same room in both;
 * - an empty optional line or block (a due date, terms, an address line,
 *   notes, footer text) is left out in both. The Page view adds one from
 *   its "Add to the page" list, as lines are added: the editor names it in
 *   `ViewOptions.open`, and it shows as an affordance while the user is in
 *   it. `closed` lists those left out, for that list.
 *
 * The view also returns the **field map**: for each field id, where its
 * value lives on the document and what kind of value it is, so the Page
 * view knows which edit a click on the page makes.
 */

export type ViewMode = "print" | "edit";

/** A value on the page: its field id (for editing) and its text. `empty`: an affordance. */
export interface Field {
  id: string;
  text: string;
  empty?: true;
}

/**
 * Text with no field: computed, or a fixed label. `ghost`: an empty value's
 * affordance text, laid out but not drawn (print), so the PDF keeps the room
 * the Page view gives it.
 */
export interface Plain {
  text: string;
  ghost?: true;
}

/** An empty optional field the view left out, and the part of the page it belongs to. */
export interface ClosedField {
  id: string;
  group: "seller" | "buyer" | "meta" | "text";
}

export type FieldType =
  | "text"
  | "multiline"
  | "money"
  | "quantity"
  | "percent"
  | "date"
  | "terms"
  | "unit"
  | "country"
  /** A party's postal code and city, edited together; the value is the whole address. */
  | "cityLine"
  /** A line's VAT category and rate; the value is `{ category, rate }`. */
  | "tax"
  | "custom";

/** Where a field's value lives on the document, and what kind of value it is. */
export interface FieldTarget {
  /** Path into the document; `{ id }` steps name a line by its id. */
  path: Array<string | number | { id: string }>;
  type: FieldType;
  /** The value as stored (minor units, a decimal string, an ISO date…). */
  value: unknown;
  /** Removed rather than set to "" when cleared (an optional field). */
  optional?: true;
  /** For `custom`: the column's type. */
  columnType?: string;
  /** For `custom`: the column's name, what a screen reader hears the field called. */
  label?: string;
  /** For a line field: the line's id. */
  lineId?: string;
}

export type FieldMap = Record<string, FieldTarget>;

export interface PartyView {
  label: string;
  name: Field | Plain;
  lines: Field[];
}

export interface LineView {
  id: string;
  /** Every column's cell; the design picks which it shows. */
  cells: Record<string, Field | Plain>;
  description: Field | null;
  cites: string[];
}

export interface PageData {
  lang: Language;
  mode: ViewMode;
  kind: Document["kind"];
  status: Document["status"];
  label: Record<LabelKey, string>;
  title: string;
  meta: {
    number: Field | Plain;
    issueDate: Field;
    dueDate: Field | null;
    terms: Field | null;
    credits: Plain | null;
  };
  seller: PartyView;
  buyer: PartyView;
  showTax: boolean;
  /** Column headings and alignment, by column key. */
  columns: Record<string, { label: string; align: "left" | "right" }>;
  /** The custom columns printed, in order (what `custom:*` stands for in a design). */
  customColumns: string[];
  lines: LineView[];
  /** Rows in order. `strong`: the amount to pay (or credited), set large under a rule; `muted`: paid. */
  totals: Array<{ label: string; amount: string; field?: Field; strong?: true; muted?: true }>;
  bank: Array<{ label: string; value: Field }>;
  notes: Field | null;
  thankYou: Field | null;
  footerText: Field | null;
  annexes: Array<{ letter: string; title: string }>;
  /**
   * The images the page can print, by what a design's image block names —
   * `logo`, `signature`, or a picture's asset hash — as paths among the
   * compiler's files (`imagePath`). One that is absent prints nothing (an
   * outline with `imageNames`' name while editing).
   */
  images: Record<string, string>;
  imageNames: { logo: string; signature: string; picture: string };
  /**
   * The payment QRs the design prints, drawn (`qrSvg`) — or why there is
   * none, said in its place while editing (its room kept, undrawn, in
   * print); `null` when the design has no such QR.
   */
  qr: { transfer: QrView | null; link: QrView | null };
  /** The link printed under the link QR (the field; empty, its room), while the design has one. */
  paymentLink: Field | Plain | null;
  paper: "a4" | "us-letter";
}

/** A QR as the program draws it, or the reason it is missing (shown while editing). */
export type QrView = { svg: string } | { missing: string };

export interface ViewOptions {
  mode: ViewMode;
  /** Edit mode: the empty optional fields to show as affordances (their ids), the ones being added. */
  open?: ReadonlySet<string>;
  /**
   * The images there are to print (`PageData.images`): the business's logo
   * and signature — a draft's; an issued document's design holds its own
   * as pictures — and the design's pictures, once their bytes are loaded.
   */
  images?: Readonly<Record<string, string>>;
  /**
   * The payment QRs the design prints (`qrKinds`), and how to draw one — an
   * SVG of `text` (`qrSvg`, from `@inevoice/document/qr`). Given, not
   * imported: the encoder loads only where a design has a QR, never with
   * the first screen. Absent: no QR is drawn.
   */
  qr?: { kinds: ReadonlySet<"transfer" | "link">; draw: (text: string) => string };
}

/** The QRs `design` prints, for `ViewOptions.qr`. */
export function qrKinds(design: Pick<Design, "sections">): Set<"transfer" | "link"> {
  const out = new Set<"transfer" | "link">();
  for (const s of design.sections) {
    if (s.hidden) continue;
    for (const c of s.columns) for (const b of c.blocks) if (b.kind === "qr" && !b.hidden) out.add(b.payload);
  }
  return out;
}

const QR_MISSING: Record<TransferQrMissing | "link", { en: string; fr: string }> = {
  currency: { en: "A transfer QR is for euros only.", fr: "Le QR de virement est réservé aux euros." },
  iban: { en: "A transfer QR needs a valid IBAN in the payment details.", fr: "Le QR de virement demande un IBAN valide dans les informations de paiement." },
  bic: { en: "The BIC in the payment details is not valid.", fr: "Le BIC des informations de paiement n’est pas valide." },
  holder: { en: "A transfer QR needs an account holder of 1 to 70 characters.", fr: "Le QR de virement demande un titulaire de 1 à 70 caractères." },
  creditNote: { en: "A credit note has nothing to pay: no QR prints.", fr: "Un avoir n’a rien à payer : aucun QR ne s’imprime." },
  amount: { en: "Nothing is due: the QR prints once something is.", fr: "Rien n’est dû : le QR s’imprimera dès qu’un montant le sera." },
  link: { en: "Type the payment link below.", fr: "Saisissez le lien de paiement ci-dessous." },
};

const LABEL_KEYS: LabelKey[] = [
  "invoice", "creditNote", "draft", "billTo", "from", "number", "creditNumber", "credits", "issueDate",
  "dueDate", "terms", "item", "qty", "unit", "unitPrice", "taxPct", "amount", "subtotal", "discount", "tax",
  "total", "totalCredited", "paid", "balanceDue", "paymentInfo", "accountHolder", "bank", "iban", "bic", "rib",
  "accountNumber", "routingCode", "annexes", "annex", "notes", "thankYou", "page", "scanToPay",
];

const PLACEHOLDERS: Record<string, { en: string; fr: string }> = {
  name: { en: "Name", fr: "Nom" },
  clientName: { en: "Client name", fr: "Nom du client" },
  address: { en: "Address", fr: "Adresse" },
  city: { en: "City", fr: "Ville" },
  postalCode: { en: "Postal code", fr: "Code postal" },
  country: { en: "Country", fr: "Pays" },
  email: { en: "Email", fr: "E-mail" },
  title: { en: "Item", fr: "Désignation" },
  description: { en: "Description", fr: "Description" },
  notes: { en: "Add a note", fr: "Ajouter une note" },
  footerText: { en: "Add footer text", fr: "Ajouter un pied de page" },
  dueDate: { en: "Add a due date", fr: "Ajouter une échéance" },
  terms: { en: "Add terms", fr: "Ajouter des conditions" },
  thankYou: { en: "Add a thank-you line", fr: "Ajouter un remerciement" },
  paymentLink: { en: "Add a payment link", fr: "Ajouter un lien de paiement" },
  logo: { en: "Your logo", fr: "Votre logo" },
  signature: { en: "Your signature", fr: "Votre signature" },
  picture: { en: "Picture", fr: "Image" },
};

/**
 * The view of `document` with its `totals`, in `options.mode`. Pure and
 * total: a schema-valid document always gives a view.
 */
export function recordView(
  document: Document,
  totals: DocumentTotals,
  options: ViewOptions,
): { data: PageData; fields: FieldMap; closed: ClosedField[] } {
  const lang = document.language;
  const edit = options.mode === "edit" && document.status === "draft";
  const currency = document.currency as CurrencyCode;
  const fields: FieldMap = {};
  const ph = (key: string) => PLACEHOLDERS[key]![lang];
  const open = options.open ?? new Set<string>();
  const closed: ClosedField[] = [];

  /**
   * A field for `text`, or — empty — nothing; when editing with
   * `affordance.group` open, an affordance in its place.
   */
  const field = (
    id: string,
    text: string,
    target: FieldTarget,
    affordance?: { text: string; group: ClosedField["group"] },
  ): Field | null => {
    if (text.trim() !== "") {
      if (edit) fields[id] = target;
      return { id, text };
    }
    if (!edit || affordance === undefined) return null;
    if (!open.has(id)) {
      closed.push({ id, group: affordance.group });
      return null;
    }
    fields[id] = target;
    return { id, text: affordance.text, empty: true };
  };
  /** A value whose line prints anyway: empty, an affordance when editing, the same room in print. */
  const inline = (id: string, text: string, target: FieldTarget, placeholder: string): Field | Plain => {
    if (text.trim() !== "") {
      if (edit) fields[id] = target;
      return { id, text };
    }
    if (!edit) return { text: placeholder, ghost: true };
    fields[id] = target;
    return { id, text: placeholder, empty: true };
  };
  const must = (f: Field | null, id: string): Field => f ?? { id, text: "" };

  const labels = Object.fromEntries(LABEL_KEYS.map((k) => [k, label(lang, k)])) as Record<LabelKey, string>;
  const isCredit = document.kind === "creditNote";

  const number: Field | Plain =
    document.status === "issued" ? { text: document.number } : { text: labels.draft };
  const meta: PageData["meta"] = {
    number,
    issueDate: must(
      field("issueDate", formatDate(document.issueDate, lang), { path: ["issueDate"], type: "date", value: document.issueDate }),
      "issueDate",
    ),
    dueDate: field(
      "dueDate",
      document.dueDate ? formatDate(document.dueDate, lang) : "",
      { path: ["dueDate"], type: "date", value: document.dueDate ?? null, optional: true },
      { text: ph("dueDate"), group: "meta" as const },
    ),
    terms: isCredit
      ? null
      : field(
          "terms",
          document.terms?.kind === "preset"
            ? termsLabel(lang, document.terms.preset)
            : document.terms?.kind === "custom"
              ? document.terms.text
              : "",
          { path: ["terms"], type: "terms", value: document.terms ?? null, optional: true },
          { text: ph("terms"), group: "meta" as const },
        ),
    credits:
      document.kind === "creditNote"
        ? { text: `${labels.credits} ${document.creditFor.number} (${formatDate(document.creditFor.issueDate, lang)})` }
        : null,
  };

  const party = (key: "seller" | "buyer", p: PartySnapshot | undefined, heading: string): PartyView => {
    const base = key;
    const name = inline(`${base}.name`, p?.name ?? "", { path: p ? [base, "name"] : [base], type: "text", value: p?.name ?? "" }, ph(key === "buyer" ? "clientName" : "name"));
    const more = (key: string) => ({ text: ph(key), group: base });
    const lines: Field[] = [];
    const push = (f: Field | null) => f && lines.push(f);
    if (p) {
      if (p.displayName) push(field(`${base}.displayName`, p.displayName, { path: [base, "displayName"], type: "text", value: p.displayName, optional: true }));
      p.address.lines.forEach((line, i) =>
        push(field(`${base}.address.lines.${i}`, line, { path: [base, "address", "lines", i], type: "text", value: line })),
      );
      if (p.address.lines.length === 0 && edit) {
        push(field(`${base}.address.lines.0`, "", { path: [base, "address", "lines", 0], type: "text", value: "" }, more("address")));
      }
      const cityLine = [p.address.postalCode, p.address.city].filter(Boolean).join(" ");
      const cityTarget: FieldTarget = { path: [base, "address"], type: "cityLine", value: p.address };
      if (cityLine) push(field(`${base}.address.city`, cityLine, cityTarget));
      else if (edit) push(field(`${base}.address.city`, "", cityTarget, more("city")));
      if (p.address.subdivision) push(field(`${base}.address.subdivision`, p.address.subdivision, { path: [base, "address", "subdivision"], type: "text", value: p.address.subdivision, optional: true }));
      push(
        field(
          `${base}.address.country`,
          p.address.country ? countryName(p.address.country, lang) : "",
          { path: [base, "address", "country"], type: "country", value: p.address.country ?? null, optional: true },
          more("country"),
        ),
      );
      p.taxIds.forEach((t, i) => {
        const name = t.scheme === "other" ? t.label : TAX_ID_SCHEMES[t.scheme].label;
        push(field(`${base}.taxIds.${i}`, t.value ? `${name} ${t.value}` : "", { path: [base, "taxIds", i, "value"], type: "text", value: t.value }));
      });
      const c = p.contact;
      if (c?.name) push(field(`${base}.contact.name`, c.name, { path: [base, "contact", "name"], type: "text", value: c.name, optional: true }));
      push(field(`${base}.contact.email`, c?.email ?? "", { path: [base, "contact", "email"], type: "text", value: c?.email ?? "", optional: true }, c ? more("email") : undefined));
      if (c?.phone) push(field(`${base}.contact.phone`, c.phone, { path: [base, "contact", "phone"], type: "text", value: c.phone, optional: true }));
      if (p.website) push(field(`${base}.website`, p.website, { path: [base, "website"], type: "text", value: p.website, optional: true }));
    }
    return { label: heading, name, lines };
  };

  const showTax = showsTax(document, totals);
  const columns: PageData["columns"] = {
    item: { label: labels.item, align: "left" },
    qty: { label: labels.qty, align: "right" },
    unit: { label: labels.unit, align: "left" },
    unitPrice: { label: labels.unitPrice, align: "right" },
    tax: { label: labels.taxPct, align: "right" },
    amount: { label: labels.amount, align: "right" },
  };
  // A column kept off the page is not offered to the design at all, so no
  // design key (`custom:*` or `custom:<id>`) can print it.
  for (const c of document.columns) {
    if (c.hidden) continue;
    columns[`custom:${c.id}`] = { label: c.name, align: c.type === "text" || c.type === "date" ? "left" : "right" };
  }
  const customColumns = document.columns.filter((c) => !c.hidden).map((c) => `custom:${c.id}`);

  const quantityDriver = document.columns.find((c) => c.drives === "quantity" && c.formula !== undefined);
  const priceDriver = document.columns.find((c) => c.drives === "unitPrice" && c.formula !== undefined);
  const letters = new Map(document.annexes.map((a, i) => [a.id, annexLetter(i)]));
  const lines: LineView[] = document.lines.map((line: Line, i) => {
    const at = (key: string) => ["lines", { id: line.id }, key];
    const lf = (key: string, text: string, type: FieldType, value: unknown, placeholder?: string): Field | Plain => {
      const target: FieldTarget = { path: at(key), type, value, lineId: line.id };
      return placeholder !== undefined
        ? inline(`lines.${line.id}.${key}`, text, target, placeholder)
        : field(`lines.${line.id}.${key}`, text, target) ?? { text: "" };
    };
    const computed = computedCells(document, line);
    // A field a computed column sets on this line is printed, not edited: the
    // column rewrites it on every edit. A line where the column is blank keeps its own.
    const drivesQuantity = quantityDriver !== undefined && computed.has(quantityDriver.id);
    const drivesPrice = priceDriver !== undefined && computed.has(priceDriver.id);
    const cells: Record<string, Field | Plain> = {
      item: lf("title", line.title, "text", line.title, ph("title")),
      qty: drivesQuantity ? { text: formatDecimal(line.quantity) } : lf("quantity", formatDecimal(line.quantity), "quantity", line.quantity),
      unit: lf("unit", unitLabel(line.unit, lang), "unit", line.unit, "—"),
      unitPrice: drivesPrice ? { text: formatAmount(line.unitPrice, currency) } : lf("unitPrice", formatAmount(line.unitPrice, currency), "money", line.unitPrice),
      // A 0 % line prints a dash, as v2 did: no tax, rather than a rate of nothing.
      tax: lf("tax", line.tax.rate === "0" ? "—" : `${formatDecimal(line.tax.rate)}%`, "tax", line.tax),
      amount: { text: formatMoney(totals.lines[i]?.amount ?? 0, currency) },
    };
    for (const c of document.columns) {
      const result = c.formula !== undefined ? computed.get(c.id) : undefined;
      if (c.formula !== undefined) {
        // Computed: printed, never edited on the page. An error shows only while editing.
        const v = result?.ok ? result.value : undefined;
        cells[`custom:${c.id}`] = { text: v === undefined ? (edit && result && !result.ok ? result.error.error : "") : cellText(c.type, v, currency, lang) };
        continue;
      }
      const v = line.custom[c.id];
      const text = v === undefined ? "" : cellText(c.type, v, currency, lang);
      const key = `custom:${c.id}`;
      const id = `lines.${line.id}.custom.${c.id}`;
      cells[key] = inline(id, text, { path: ["lines", { id: line.id }, "custom", c.id], type: "custom", value: v ?? null, columnType: c.type, label: c.name || "Untitled column", optional: true, lineId: line.id }, "—");
    }
    const description = field(
      `lines.${line.id}.description`,
      line.description ?? "",
      { path: at("description"), type: "multiline", value: line.description ?? "", optional: true, lineId: line.id },
    );
    return {
      id: line.id,
      cells,
      description,
      cites: line.citations.map((c) => letters.get(c) ?? "?"),
    };
  });

  const money = (m: number) => formatMoney(m, currency);
  const rows: PageData["totals"] = [{ label: labels.subtotal, amount: money(totals.subtotal) }];
  if (document.discount) {
    if (document.discount.kind === "percent") {
      const f = field("discount.rate", `${formatDecimal(document.discount.rate)}%`, { path: ["discount", "rate"], type: "percent", value: document.discount.rate });
      rows.push({
        label: `${labels.discount} (${formatDecimal(document.discount.rate)}%)`,
        amount: money(-totals.discountAmount),
        ...(f ? { field: f } : {}),
      });
    } else {
      const f = field("discount.amount", formatAmount(document.discount.amount, currency), { path: ["discount", "amount"], type: "money", value: document.discount.amount });
      rows.push({ label: labels.discount, amount: money(-totals.discountAmount), ...(f ? { field: f } : {}) });
    }
  }
  if (showTax) rows.push({ label: labels.tax, amount: money(totals.taxAmount) });
  // The amount to pay is the one set large. With nothing paid it is the
  // total, so no separate Total row repeats it (v2's totals/A); with a
  // payment, the total and what was paid come first.
  if (isCredit) {
    rows.push({ label: labels.totalCredited, amount: money(totals.total), strong: true });
  } else {
    if (totals.paid !== 0) {
      rows.push({ label: labels.total, amount: money(totals.total) });
      rows.push({ label: labels.paid, amount: money(-totals.paid), muted: true });
    }
    rows.push({ label: labels.balanceDue, amount: money(totals.balanceDue), strong: true });
  }

  const bank: PageData["bank"] = [];
  const acc = document.paymentAccount;
  if (acc) {
    const add = (key: "holder" | "bankName" | "iban" | "bic" | "rib" | "accountNumber" | "routingCode", l: LabelKey) => {
      const v = acc[key];
      if (v === undefined || v === "") return;
      const target: FieldTarget = { path: ["paymentAccount", key], type: "text", value: v };
      if (key !== "holder") target.optional = true;
      const f = field(`paymentAccount.${key}`, v, target);
      if (f) bank.push({ label: labels[l], value: f });
    };
    add("holder", "accountHolder");
    add("bankName", "bank");
    add("iban", "iban");
    add("bic", "bic");
    add("rib", "rib");
    add("accountNumber", "accountNumber");
    add("routingCode", "routingCode");
  }

  const thankYou =
    document.thankYou === undefined
      ? field("thankYou", labels.thankYou, { path: ["thankYou"], type: "text", value: labels.thankYou })
      : field("thankYou", document.thankYou, { path: ["thankYou"], type: "text", value: document.thankYou }, { text: ph("thankYou"), group: "text" });

  // The payment QRs the design prints. Drawn in print too; the reason one
  // is missing only while editing, in its place.
  const wants = options.qr?.kinds ?? new Set<"transfer" | "link">();
  const draw = options.qr?.draw ?? (() => "");
  let transferQr: QrView | null = null;
  if (wants.has("transfer")) {
    const t = transferQrText({
      kind: document.kind,
      currency: document.currency,
      account: document.paymentAccount,
      amountDue: totals.balanceDue,
      reference: document.status === "issued" ? document.number : undefined,
    });
    transferQr = t.ok ? { svg: draw(t.text) } : { missing: QR_MISSING[t.reason][lang] };
  }
  const link = (document.paymentLink ?? "").trim();
  // The link is edited where it prints, under its QR: offered there while
  // empty (its room kept in print), never in "Add to the page".
  const paymentLink = wants.has("link")
    ? inline("paymentLink", document.paymentLink ?? "", { path: ["paymentLink"], type: "text", value: document.paymentLink ?? "", optional: true }, ph("paymentLink"))
    : null;
  const linkQr: QrView | null = !wants.has("link") ? null : link !== "" ? { svg: draw(link) } : { missing: QR_MISSING.link[lang] };

  const data: PageData = {
    lang,
    mode: edit ? "edit" : "print",
    kind: document.kind,
    status: document.status,
    label: labels,
    title: isCredit ? labels.creditNote : labels.invoice,
    meta,
    seller: party("seller", document.seller, labels.from),
    buyer: party("buyer", document.buyer, labels.billTo),
    showTax,
    columns,
    customColumns,
    lines,
    totals: rows,
    bank,
    notes: field("notes", document.notes ?? "", { path: ["notes"], type: "multiline", value: document.notes ?? "", optional: true }, { text: ph("notes"), group: "text" }),
    thankYou,
    footerText: field("footerText", document.footerText ?? "", { path: ["footerText"], type: "multiline", value: document.footerText ?? "", optional: true }, { text: ph("footerText"), group: "text" }),
    annexes: document.annexes.map((a, i) => ({ letter: annexLetter(i), title: a.title })),
    images: { ...options.images },
    imageNames: { logo: ph("logo"), signature: ph("signature"), picture: ph("picture") },
    qr: { transfer: transferQr, link: linkQr },
    paymentLink,
    paper: document.paperSize === "letter" ? "us-letter" : "a4",
  };
  return { data, fields, closed };
}

/** A custom cell as the page prints it. */
function cellText(type: ColumnType, v: CellValue, currency: CurrencyCode, lang: Language): string {
  return type === "money" && typeof v === "number"
    ? formatAmount(v, currency)
    : type === "date" && typeof v === "string"
      ? formatDate(v, lang)
      : type === "duration" && typeof v === "number"
        ? `${Math.floor(v / 3600)}:${String(Math.floor((v % 3600) / 60)).padStart(2, "0")}`
        : type === "percent" && typeof v === "string"
          ? `${formatDecimal(v)}%`
          : type === "number" && typeof v === "string"
            ? formatDecimal(v)
            : String(v);
}
