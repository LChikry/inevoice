import type { ColumnDefinition, DocumentTotals } from "@inevoice/core";
import { describe, expect, it } from "vitest";
import { sheetColumns } from "./columns";
import { guessMapping, lineTargets, linesEdit, planClients, planLines, readCountry, readCsvBytes, CLIENT_TARGETS } from "./importTable";

const NO_TOTALS = { lines: [] } as unknown as DocumentTotals;
const doc = (columns: ColumnDefinition[] = []) => ({ currency: "EUR", language: "fr", columns }) as const;
const enc = (s: string) => new TextEncoder().encode(s);
// Windows-1252, as French Excel saves "CSV (séparateur : point-virgule)".
const cp1252 = (s: string) => new Uint8Array([...s].map((c) => ({ é: 0xe9, è: 0xe8, "€": 0x80 })[c] ?? c.charCodeAt(0)));

function importLines(bytes: Uint8Array, columnsOfDoc: ColumnDefinition[] = []) {
  const columns = sheetColumns(doc(columnsOfDoc), NO_TOTALS);
  const { rows, settings } = readCsvBytes(bytes);
  const [head, ...data] = settings.header ? rows : [[], ...rows];
  const mapping = guessMapping(head!, lineTargets(columns));
  return { settings, mapping, plan: planLines(data, mapping, columns, settings, settings.header ? 2 : 1), columns };
}

describe("importing lines", () => {
  it("reads a French-locale CSV: semicolons, decimal commas, grouped thousands, Windows-1252", () => {
    const csv = cp1252("Désignation;Qté;Unité;Prix unitaire;TVA %;Montant\r\nConseil stratégie;1,5;jour;1 200,50 €;20;1 800,75\r\nFrais de déplacement;3;;45,10;5,5;135,30\r\n");
    const { settings, mapping, plan } = importLines(csv);
    expect(settings).toMatchObject({ delimiter: ";", decimalMark: ",", encoding: "windows-1252", header: true });
    expect(mapping).toEqual(["title", "quantity", "unit", "unitPrice", "tax", undefined]); // Montant is computed: never imported
    expect(plan.unread).toEqual([]);
    expect(plan.rows.map((r) => Object.fromEntries(r))).toEqual([
      { title: "Conseil stratégie", quantity: "1.5", unit: "DAY", unitPrice: 120050, tax: "20" },
      { title: "Frais de déplacement", quantity: "3", unitPrice: 4510, tax: "5.5" },
    ]);
  });

  it("reads a US CSV: commas, quoted thousands, a point", () => {
    const csv = enc('Item,Description,Qty,Price,Tax\nStrategy consulting,"Workshop, two days",1.5,"$1,200.50",20\nTravel,,3,45.10,0\n');
    const { settings, mapping, plan } = importLines(csv);
    expect(settings).toMatchObject({ delimiter: ",", decimalMark: ".", encoding: "utf-8", header: true });
    expect(mapping).toEqual(["title", "description", "quantity", "unitPrice", "tax"]);
    expect(plan.rows.map((r) => Object.fromEntries(r))).toEqual([
      { title: "Strategy consulting", description: "Workshop, two days", quantity: "1.5", unitPrice: 120050, tax: "20" },
      { title: "Travel", quantity: "3", unitPrice: 4510, tax: "0" },
    ]);
  });

  it("reports what it cannot read, by row and column, and reads the rest", () => {
    const { plan } = importLines(enc("Item,Qty,Price\nA,two,10\nB,-1,1.234\n\nC,1,abc\n"));
    expect(plan.rows).toHaveLength(3);
    expect(plan.unread).toEqual([
      { row: 2, column: "Qty", text: "two" },
      { row: 3, column: "Qty", text: "-1" }, // a quantity is never negative
      { row: 3, column: "Unit price", text: "1.234" }, // more decimals than euros have
      { row: 4, column: "Unit price", text: "abc" },
    ]);
  });

  it("fills custom columns by name, dates in the file's order", () => {
    const cols: ColumnDefinition[] = [
      { id: "c-date", name: "Date", type: "date" },
      { id: "c-hours", name: "Hours", type: "duration" },
    ];
    const { plan, mapping } = importLines(enc("Item;Date;Hours\nAudit;17/04/2026;1:30\nAudit;03/05/2026;2\n"), cols);
    expect(mapping).toEqual(["title", "custom:c-date", "custom:c-hours"]);
    expect(plan.rows.map((r) => Object.fromEntries(r))).toEqual([
      { title: "Audit", "custom:c-date": "2026-04-17", "custom:c-hours": 5400 },
      { title: "Audit", "custom:c-date": "2026-05-03", "custom:c-hours": 7200 },
    ]);
  });

  it("makes one editLines edit, filling a new draft's blank line first", () => {
    const { plan, columns } = importLines(enc("Item,Price\nA,1\nB,2\n"));
    let n = 0;
    const newId = () => `n${++n}`;
    const blank = [{ id: "l1", title: "", unitPrice: 0, custom: {} }];
    expect(linesEdit(plan, blank, columns, newId)).toEqual({
      op: "editLines",
      add: [{ id: "n1", after: "l1" }],
      cells: [
        { lineId: "l1", path: ["title"], value: "A" },
        { lineId: "l1", path: ["unitPrice"], value: 100 },
        { lineId: "n1", path: ["title"], value: "B" },
        { lineId: "n1", path: ["unitPrice"], value: 200 },
      ],
    });
    const used = [{ id: "l1", title: "Kept", unitPrice: 0, custom: {} }];
    expect(linesEdit(plan, used, columns, newId).add).toEqual([{ id: "n2", after: "l1" }, { id: "n3", after: "n2" }]);
  });
});

describe("importing clients", () => {
  it("maps French headings and reads a French client list", () => {
    const { rows, settings } = readCsvBytes(enc("Raison sociale;Adresse;Code postal;Ville;Pays;E-mail;N° TVA;SIRET\nAtelier Nord;12 rue de la Paix;75002;Paris;France;compta@nord.fr;FR12345678901;12345678901234\n;;;;;;;\nSans nom adresse;;;;Allemagne;;;\n"));
    expect(settings.header).toBe(true);
    const mapping = guessMapping(rows[0]!, CLIENT_TARGETS);
    expect(mapping).toEqual(["name", "street", "postalCode", "city", "country", "email", "tax:vat", "tax:fr-siret"]);
    let n = 0;
    const plan = planClients(rows.slice(1), mapping, { firstRow: 2, savedNames: ["ATELIER  nord"], skipSaved: false, newId: () => `c${++n}` });
    expect(plan.clients[0]).toEqual({
      id: "c1",
      name: "Atelier Nord",
      addresses: [{ id: "address-1", address: { lines: ["12 rue de la Paix"], postalCode: "75002", city: "Paris", country: "FR" } }],
      contacts: [{ id: "contact-1", email: "compta@nord.fr" }],
      taxIds: [{ scheme: "vat", value: "FR12345678901" }, { scheme: "fr-siret", value: "12345678901234" }],
    });
    expect(plan.clients[1]!.addresses[0]!.address.country).toBe("DE");
  });

  it("skips rows with no name, and names already saved or listed above when asked", () => {
    const rows = [["Acme", ""], ["", "Paris"], ["Globex", ""], ["acmé", ""], ["Initech", ""], ["", ""]];
    let n = 0;
    const plan = planClients(rows, ["name", "city"], { firstRow: 2, savedNames: ["Globex"], skipSaved: true, newId: () => `c${++n}` });
    expect(plan.clients.map((c) => c.name)).toEqual(["Acme", "Initech"]);
    expect(plan.skipped).toEqual([
      { row: 3, why: "no name" },
      { row: 4, why: "“Globex” is already saved" },
      { row: 5, why: "“acmé” is listed above" },
    ]);
  });

  it("reports a country, currency or language it cannot read", () => {
    const plan = planClients([["A", "Atlantis", "XYZ", "klingon"]], ["name", "country", "currency", "language"], {
      firstRow: 2, savedNames: [], skipSaved: true, newId: () => "c1",
    });
    expect(plan.clients[0]).toMatchObject({ name: "A", addresses: [] });
    expect(plan.unread.map((u) => u.column)).toEqual(["Country", "Currency", "Language"]);
    expect(readCountry("maroc")).toBe("MA");
    expect(readCountry("United States")).toBe("US");
    expect(readCountry("gb")).toBe("GB");
  });
});
