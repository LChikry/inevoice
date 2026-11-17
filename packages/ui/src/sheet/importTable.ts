import { COUNTRY_CODES, countryName, CURRENCY_CODES, NAMED_TAX_ID_SCHEMES, TAX_ID_SCHEMES, type ClientAddress, type ClientContact, type TaxId } from "@inevoice/core";
import type { ClientInput, DocumentEdit } from "@inevoice/engine";
import {
  cleanCell,
  decodeText,
  normalizeDate,
  normalizeNumber,
  parseCsv,
  sniffDateOrder,
  sniffDecimalMark,
  sniffDelimiter,
  type DateOrder,
  type DecimalMark,
  type Delimiter,
  type Encoding,
} from "@inevoice/formats/table";
import { fold } from "../app/register";
import type { SheetColumn } from "./columns";

/**
 * **Importing a table** (task SV4): a CSV or XLSX file, or a pasted range,
 * read into the lines of a document or into saved clients — what the import
 * dialog and the grid's paste show and send. Pure and DOM-free.
 *
 * A file is read in steps the user can correct: its text (encoding,
 * delimiter), how its numbers and dates are written (decimal mark, date
 * order), whether its first row names the columns, and which column fills
 * which field. Each is guessed first; a cell that cannot be read is never
 * guessed at — it is reported, and left as a new line or client has it.
 */

export interface ReadSettings {
  decimalMark: DecimalMark;
  dateOrder: DateOrder;
}

export interface FileSettings extends ReadSettings {
  /** Absent for a workbook, whose cells are not text. */
  delimiter?: Delimiter;
  encoding?: Encoding;
  header: boolean;
}

/** The most a file may bring in at once: what one command carries (`editLines`, `importClients`). */
export const MAX_IMPORT_ROWS = 10_000;
export const MAX_IMPORT_CELLS = 100_000;

/** A CSV's text and the settings that read it, each guessed unless given. */
export function readCsvBytes(bytes: Uint8Array, given: Partial<FileSettings> = {}): { rows: string[][]; settings: FileSettings } {
  const { text, encoding } = decodeText(bytes, given.encoding);
  const delimiter = given.delimiter ?? sniffDelimiter(text);
  const rows = parseCsv(text, delimiter);
  return { rows, settings: { ...guessReading(rows, delimiter, given), delimiter, encoding } };
}

/** How the cells' numbers and dates are written, and whether the first row is headings — each as given, or guessed. */
export function guessReading(rows: string[][], delimiter: Delimiter | undefined, given: Partial<FileSettings> = {}): FileSettings {
  const cells = rows.slice(0, 500).flat();
  // A semicolon file comes from a decimal-comma locale's spreadsheet when nothing else tells.
  const decimalMark = given.decimalMark ?? sniffDecimalMark(cells) ?? (delimiter === ";" ? "," : ".");
  const dateOrder = given.dateOrder ?? sniffDateOrder(cells) ?? (decimalMark === "," ? "dmy" : "mdy");
  return { decimalMark, dateOrder, header: given.header ?? looksLikeHeader(rows, decimalMark) };
}

/** A first row of words over rows with numbers in the same columns: headings. */
function looksLikeHeader(rows: string[][], mark: DecimalMark): boolean {
  const [first, ...rest] = rows;
  if (!first || rest.length === 0) return false;
  const isNum = (c: string) => c.trim() !== "" && normalizeNumber(c, mark) !== undefined;
  if (first.some(isNum)) return false;
  if (first.every((c) => c.trim() === "")) return false;
  return first.some((_, i) => rest.slice(0, 20).some((r) => isNum(r[i] ?? ""))) || new Set(first.map(fold)).size === first.length;
}

/** A field a column of the file can fill. */
export interface Target {
  id: string;
  label: string;
  /** Headings that mean it, folded (`fold`): the guess's dictionary. */
  names: readonly string[];
}

/**
 * For each column of the file, the target it fills (or `undefined`): a
 * heading that names a target exactly first, then one that contains a
 * target's name; each target filled once, by its first column.
 */
export function guessMapping(headings: readonly string[], targets: readonly Target[]): Array<string | undefined> {
  const taken = new Set<string>();
  const out: Array<string | undefined> = headings.map(() => undefined);
  const heads = headings.map((h) => fold(h).replace(/[^\p{L}\p{N}%]+/gu, " ").trim());
  const pass = (match: (h: string, n: string) => boolean) =>
    heads.forEach((h, i) => {
      if (out[i] !== undefined || h === "") return;
      const t = targets.find((t) => !taken.has(t.id) && t.names.some((n) => match(h, n)));
      if (t) {
        out[i] = t.id;
        taken.add(t.id);
      }
    });
  pass((h, n) => h === n);
  pass((h, n) => n.length >= 3 && new RegExp(`(^| )${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( |$)`).test(h));
  return out;
}

/** "A", "B", … "AA": a column with no heading is named as a spreadsheet names it. */
export function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// ---------------------------------------------------------------- lines

const LINE_NAMES: Record<string, readonly string[]> = {
  title: ["item", "items", "title", "titre", "designation", "libelle", "produit", "product", "service", "article", "prestation", "name", "nom", "item name"],
  description: ["description", "details", "detail", "note", "notes", "comment", "commentaire", "desc"],
  quantity: ["qty", "quantity", "quantite", "qte", "qt", "nb", "nombre", "units", "count"],
  unit: ["unit", "unite", "uom", "u", "unit of measure"],
  unitPrice: ["unit price", "price", "rate", "prix", "prix unitaire", "pu", "p u", "tarif", "unit cost", "prix ht", "pu ht", "prix unitaire ht", "cost"],
  tax: ["tax", "tax %", "vat", "vat %", "tva", "tva %", "taux tva", "tax rate", "vat rate", "taux"],
};

/** The line fields a file can fill: the Sheet view's typed columns (computed ones are never imported). */
export function lineTargets(columns: readonly SheetColumn[]): Target[] {
  return columns
    .filter((c) => c.edit && !c.note?.startsWith("Computed"))
    .map((c) => ({ id: c.id, label: c.label, names: LINE_NAMES[c.id] ?? [fold(c.label)] }));
}

/** A cell of `column` from text written by another program: numbers and dates read as `settings` say. */
export function readCell(column: SheetColumn, text: string, settings: ReadSettings): unknown | undefined {
  const edit = column.edit;
  if (!edit) return undefined;
  const t = cleanCell(text);
  if (t === "") return edit.read("");
  switch (edit.kind) {
    case "number": {
      const n = normalizeNumber(t, settings.decimalMark);
      return n === undefined ? undefined : edit.read(n);
    }
    case "date": {
      const d = normalizeDate(t, settings.dateOrder);
      return d === undefined ? undefined : edit.read(d);
    }
    default:
      return edit.read(t);
  }
}

export interface Unread {
  /** The row in the file (1-based, as a spreadsheet numbers it, headings counted). */
  row: number;
  column: string;
  text: string;
}

export interface LinesPlan {
  /** Per row of data: the cells it sets, by column id. */
  rows: Array<Map<string, unknown>>;
  unread: Unread[];
  /** Rows with nothing in a mapped column: left out. */
  empty: number;
}

/** The lines the rows make: each mapped cell read, an unreadable one reported and left as a new line has it. */
export function planLines(
  data: readonly string[][],
  mapping: ReadonlyArray<string | undefined>,
  columns: readonly SheetColumn[],
  settings: ReadSettings,
  firstRow: number,
): LinesPlan {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const rows: LinesPlan["rows"] = [];
  const unread: Unread[] = [];
  let empty = 0;
  data.forEach((cells, r) => {
    const set = new Map<string, unknown>();
    let any = false;
    mapping.forEach((id, i) => {
      const column = id ? byId.get(id) : undefined;
      const text = cells[i] ?? "";
      if (!column || text.trim() === "") return;
      any = true;
      const value = readCell(column, text, settings);
      if (value === undefined) unread.push({ row: firstRow + r, column: column.label, text });
      else set.set(column.id, value);
    });
    if (any) rows.push(set);
    else empty++;
  });
  return { rows, unread, empty };
}

// -------------------------------------------------------------- clients

const SCHEME_NAMES: Partial<Record<string, readonly string[]>> = {
  vat: ["vat", "vat number", "vat id", "vat no", "tva", "n tva", "no tva", "numero de tva", "numero tva", "tva intracommunautaire", "tax id", "ust idnr"],
  "fr-siren": ["siren"],
  "fr-siret": ["siret"],
  "ma-ice": ["ice"],
  "ma-if": ["identifiant fiscal", "if"],
  "ma-rc": ["registre de commerce", "rc"],
  "ma-tp": ["taxe professionnelle", "tp"],
  "de-stnr": ["steuernummer", "stnr"],
  "gb-crn": ["company registration number", "company number", "crn"],
  "us-ein": ["ein"],
};

export const CLIENT_TARGETS: readonly Target[] = [
  { id: "name", label: "Name", names: ["name", "company", "client", "customer", "nom", "raison sociale", "societe", "entreprise", "organisation", "organization", "company name", "nom du client", "client name", "customer name"] },
  { id: "street", label: "Street address", names: ["address", "street", "adresse", "rue", "address line 1", "address 1", "adresse 1", "street address", "adresse ligne 1"] },
  { id: "street2", label: "Address, second line", names: ["address line 2", "address 2", "adresse 2", "complement", "complement d adresse", "adresse ligne 2"] },
  { id: "postalCode", label: "Postal code", names: ["postal code", "postcode", "zip", "zip code", "code postal", "cp", "post code"] },
  { id: "city", label: "City", names: ["city", "ville", "town", "localite", "commune"] },
  { id: "subdivision", label: "Region or state", names: ["state", "region", "province", "county", "departement"] },
  { id: "country", label: "Country", names: ["country", "pays", "country code", "code pays"] },
  { id: "contactName", label: "Contact name", names: ["contact", "contact name", "nom du contact", "attention", "attn", "interlocuteur"] },
  { id: "email", label: "Email", names: ["email", "e mail", "mail", "courriel", "adresse e mail", "email address"] },
  { id: "phone", label: "Phone", names: ["phone", "telephone", "tel", "mobile", "portable", "phone number", "numero de telephone"] },
  ...NAMED_TAX_ID_SCHEMES.map((s) => ({ id: `tax:${s}`, label: TAX_ID_SCHEMES[s].label, names: SCHEME_NAMES[s] ?? [fold(TAX_ID_SCHEMES[s].label)] })),
  { id: "website", label: "Website", names: ["website", "web", "site", "site web", "url", "site internet"] },
  { id: "currency", label: "Currency", names: ["currency", "devise", "monnaie"] },
  { id: "language", label: "Language", names: ["language", "langue"] },
];

/** A country from its code (`FR`) or its name in English or French (`France`, `Allemagne`), accents and case aside. */
export function readCountry(text: string): string | undefined {
  const t = text.trim();
  const upper = t.toUpperCase();
  if ((COUNTRY_CODES as readonly string[]).includes(upper)) return upper;
  const f = fold(t);
  return COUNTRY_CODES.find((c) => fold(countryName(c, "en")) === f || fold(countryName(c, "fr")) === f);
}

export interface ClientsPlan {
  clients: ClientInput[];
  /** Rows left out, and why: no name, a client of that name already saved or listed above. */
  skipped: Array<{ row: number; why: string }>;
  unread: Unread[];
}

/**
 * The clients the rows make. A row without a name is left out; so is one
 * whose name (accents and case aside) is a saved client's or an earlier
 * row's, when `skipSaved` — importing the same file twice adds nothing.
 */
export function planClients(
  data: readonly string[][],
  mapping: ReadonlyArray<string | undefined>,
  options: { firstRow: number; savedNames: readonly string[]; skipSaved: boolean; newId: () => string },
): ClientsPlan {
  const seen = new Map(options.savedNames.map((n) => [fold(n.trim()), "already saved"]));
  const clients: ClientInput[] = [];
  const skipped: ClientsPlan["skipped"] = [];
  const unread: Unread[] = [];
  const label = (id: string) => CLIENT_TARGETS.find((t) => t.id === id)?.label ?? id;
  data.forEach((cells, r) => {
    const row = options.firstRow + r;
    const get = (id: string) => {
      const i = mapping.indexOf(id);
      return i < 0 ? "" : cleanCell(cells[i] ?? "");
    };
    if (mapping.every((id, i) => !id || (cells[i] ?? "").trim() === "")) return; // a blank row
    const name = get("name");
    if (name === "") {
      skipped.push({ row, why: "no name" });
      return;
    }
    const key = fold(name);
    if (options.skipSaved && seen.has(key)) {
      skipped.push({ row, why: `“${name}” is ${seen.get(key)}` });
      return;
    }
    seen.set(key, "listed above");
    const bad = (id: string, text: string) => unread.push({ row, column: label(id), text });

    const address: ClientAddress["address"] = { lines: [get("street"), get("street2")].filter((l) => l !== "") };
    if (get("city")) address.city = get("city");
    if (get("postalCode")) address.postalCode = get("postalCode");
    if (get("subdivision")) address.subdivision = get("subdivision");
    if (get("country")) {
      const c = readCountry(get("country"));
      if (c) address.country = c as never;
      else bad("country", get("country"));
    }
    const hasAddress = address.lines.length > 0 || Object.keys(address).length > 1;

    const contact: Omit<ClientContact, "id"> = {};
    if (get("contactName")) contact.name = get("contactName");
    if (get("email")) contact.email = get("email");
    if (get("phone")) contact.phone = get("phone");

    const taxIds: TaxId[] = [];
    for (const s of NAMED_TAX_ID_SCHEMES) {
      const v = get(`tax:${s}`);
      if (v && !taxIds.some((t) => t.scheme === s && t.value === v)) taxIds.push({ scheme: s, value: v });
    }

    const client: ClientInput = {
      id: options.newId(),
      name,
      addresses: hasAddress ? [{ id: "address-1", address }] : [],
      contacts: Object.keys(contact).length > 0 ? [{ id: "contact-1", ...contact }] : [],
      taxIds,
    };
    if (get("website")) client.website = get("website");
    const currency = get("currency").toUpperCase();
    if (currency) {
      if ((CURRENCY_CODES as readonly string[]).includes(currency)) client.defaultCurrency = currency as never;
      else bad("currency", get("currency"));
    }
    const language = fold(get("language"));
    if (language) {
      const lang = ["en", "english", "anglais"].includes(language) ? "en" : ["fr", "french", "francais"].includes(language) ? "fr" : undefined;
      if (lang) client.defaultLanguage = lang;
      else bad("language", get("language"));
    }
    clients.push(client);
  });
  return { clients, skipped, unread };
}

/**
 * The `editLines` edit that adds the planned lines after the last one —
 * one command, one undo step; the engine sets driven fields after it. A
 * document whose only line is still blank (a new draft's) has that line
 * filled first rather than left empty above the import.
 */
export function linesEdit(
  plan: LinesPlan,
  lines: ReadonlyArray<{ id: string; title: string; description?: string; unitPrice: number; custom: Record<string, unknown> }>,
  columns: readonly SheetColumn[],
  newId: () => string,
): Extract<DocumentEdit, { op: "editLines" }> {
  const only = lines.length === 1 ? lines[0]! : undefined;
  const blank = only && only.title === "" && !only.description && only.unitPrice === 0 && Object.keys(only.custom).length === 0;
  const ids: string[] = [];
  const add: Array<{ id: string; after?: string }> = [];
  let after = lines[lines.length - 1]?.id;
  plan.rows.forEach((_, i) => {
    if (i === 0 && blank) {
      ids.push(only.id);
      return;
    }
    const id = newId();
    add.push(after ? { id, after } : { id });
    ids.push(id);
    after = id;
  });
  const byId = new Map(columns.map((c) => [c.id, c]));
  const cells = plan.rows.flatMap((set, i) =>
    [...set].flatMap(([colId, value]) => {
      const column = byId.get(colId);
      if (!column?.edit) return [];
      return [{ lineId: ids[i]!, path: column.edit.path, ...(value === null ? {} : { value: value as never }) }];
    }),
  );
  return { op: "editLines", add, cells };
}
