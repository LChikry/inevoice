import { computeTotals, type ColumnDefinition, type Line } from "@inevoice/core";
import { CSV_LAYOUTS, writeCsv } from "@inevoice/formats/table";
import { describe, expect, it } from "vitest";
import { sheetColumns } from "./columns";
import { linesTable } from "./exportTable";
import { guessMapping, lineTargets, planLines, readCsvBytes } from "./importTable";

const line = (id: string, l: Partial<Line>): Line => ({
  id, title: "", quantity: "1", unit: "C62", unitPrice: 0, tax: { category: "S", rate: "20" }, citations: [], custom: {}, ...l,
});

describe("a document's lines, exported and imported again", () => {
  const columns: ColumnDefinition[] = [
    { id: "c-ref", name: "PO reference", type: "text" },
    { id: "c-rate", name: "Day rate", type: "money" },
    { id: "c-days", name: "Days", type: "number", formula: "Qty * 2" },
  ];
  const doc = { currency: "EUR", language: "en", columns } as const;
  const lines = [
    line("a", { title: "Conseil, stratégie", description: "Two\nlines", quantity: "1.5", unit: "DAY", unitPrice: 120050, custom: { "c-ref": "000123456789012345678901", "c-rate": 45000 } }),
    line("b", { title: "=HYPERLINK(\"x\")", quantity: "3", unitPrice: -4510, tax: { category: "S", rate: "5.5" } }),
  ];

  it.each(["comma", "semicolon"] as const)("give back the same values (%s layout)", async (layout) => {
    const totals = computeTotals({ ...doc, lines } as never, [] as never);
    const sheet = sheetColumns(doc, totals);
    const blob = writeCsv(linesTable(doc, lines, totals, sheet), CSV_LAYOUTS[layout]);
    const { rows, settings } = readCsvBytes(new Uint8Array(await blob.arrayBuffer()));
    expect(settings).toMatchObject({ delimiter: CSV_LAYOUTS[layout].delimiter, header: true });
    const mapping = guessMapping(rows[0]!, lineTargets(sheet));
    expect(mapping).toEqual(["title", "description", "quantity", "unit", "unitPrice", "tax", "custom:c-ref", "custom:c-rate", undefined, undefined]);
    // A file whose numbers are all whole says nothing of its mark: the importer is told it, as the user would choose.
    const plan = planLines(rows.slice(1), mapping, sheet, { ...settings, decimalMark: CSV_LAYOUTS[layout].decimalMark }, 2);
    expect(plan.unread).toEqual([]);
    expect(plan.rows.map((r) => Object.fromEntries(r))).toEqual([
      { title: "Conseil, stratégie", description: "Two\nlines", quantity: "1.5", unit: "DAY", unitPrice: 120050, tax: "20", "custom:c-ref": "000123456789012345678901", "custom:c-rate": 45000 },
      { title: "=HYPERLINK(\"x\")", quantity: "3", unit: "C62", unitPrice: -4510, tax: "5.5" },
    ]);
  });
});
