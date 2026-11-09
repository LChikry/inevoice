import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cellValueProblem, COLUMN_TYPES, type CellValue, type ColumnDefinition, type Line } from "../record/line";
import { applyDrivenFields, columnProblems, computedCells, convertCell } from "./columns";

const line = (custom: Line["custom"], over: Partial<Line> = {}): Line => ({
  id: "l1",
  title: "Work",
  quantity: "1",
  unit: "HUR",
  unitPrice: 0,
  tax: { category: "S", rate: "20" },
  citations: [],
  custom,
  ...over,
});

const hoursRate: ColumnDefinition[] = [
  { id: "h", name: "Hours", type: "number" },
  { id: "r", name: "Rate", type: "money" },
  { id: "fee", name: "Hours × Rate", type: "money", formula: "[Hours] * [Rate]", drives: "unitPrice" },
];

describe("computed columns", () => {
  it("compute a cell from the line's own cells, in the document's currency", () => {
    const cells = computedCells({ columns: hoursRate, currency: "EUR" }, line({ h: "7.5", r: 6000 }));
    expect(cells.get("fee")).toMatchObject({ ok: true, value: 45000 }); // 7.5 × 60.00 = 450.00
  });

  it("drive the line's price, so the amount follows", () => {
    const doc = { columns: hoursRate, currency: "EUR", lines: [line({ h: "2", r: 4550 }), line({ h: "", r: 100 }, { id: "l2" })] };
    expect(applyDrivenFields(doc)).toEqual([]);
    expect(doc.lines.map((l) => l.unitPrice)).toEqual([9100, 0]); // an empty cell counts as 0
  });

  it("drive a quantity from a duration, in hours, never negative", () => {
    const columns: ColumnDefinition[] = [
      { id: "t", name: "Time", type: "duration" },
      { id: "q", name: "Billed", type: "number", formula: "ROUND(Time, 2)", drives: "quantity" },
    ];
    const doc = { columns, currency: "USD", lines: [line({ t: 5400 }), line({ t: 0 }, { id: "l2" })] };
    applyDrivenFields(doc);
    expect(doc.lines.map((l) => l.quantity)).toEqual(["1.5", "0"]);
    const negative = { columns: [{ ...columns[1]!, formula: "-1" }], currency: "USD", lines: [line({})] };
    expect(applyDrivenFields(negative)).toMatchObject([{ lineId: "l1", column: "Billed", reason: "#VALUE! a quantity cannot be negative", drives: "quantity" }]);
    expect(negative.lines[0]!.quantity).toBe("1");
    // …and the cell says so, rather than showing a value the quantity does not hold.
    expect(computedCells(negative, negative.lines[0]!).get("q")).toMatchObject({ ok: false, error: { error: "#VALUE!" } });
  });

  it("show errors in the cell and leave the driven field as it was", () => {
    const columns: ColumnDefinition[] = [
      { id: "n", name: "Note", type: "text" },
      { id: "a", name: "A", type: "number", formula: "[B] + 1" },
      { id: "b", name: "B", type: "number", formula: "[A] + 1" },
      { id: "c", name: "C", type: "number", formula: "[Note] * 2" },
      { id: "d", name: "D", type: "money", formula: "[Nope]", drives: "unitPrice" },
      { id: "e", name: "E", type: "number", formula: "1 / (quantity - 1)" },
    ];
    const l = line({ n: "hello" }, { unitPrice: 777 });
    const cells = computedCells({ columns, currency: "EUR" }, l);
    expect(cells.get("a")).toMatchObject({ ok: false, error: { error: "#CYCLE!" } });
    expect(cells.get("c")).toMatchObject({ ok: false, error: { error: "#VALUE!" } });
    expect(cells.get("d")).toMatchObject({ ok: false, error: { error: "#REF!" } });
    expect(cells.get("e")).toMatchObject({ ok: false, error: { error: "#DIV/0!" } });
    const doc = { columns, currency: "EUR", lines: [l] };
    expect(applyDrivenFields(doc)).toMatchObject([{ lineId: "l1", column: "D", reason: "#REF! there is no column “nope”" }]);
    expect(l.unitPrice).toBe(777);
  });

  it("leave a line's field alone when none of the cells the formula reads is filled in", () => {
    const columns: ColumnDefinition[] = [
      ...hoursRate.slice(0, 2),
      { id: "sub", name: "Sub", type: "money", formula: "[Hours] * [Rate]" },
      { id: "fee", name: "Fee", type: "money", formula: "[Sub] + 0", drives: "unitPrice" },
    ];
    const doc = { columns, currency: "EUR", lines: [line({}, { unitPrice: 12345 }), line({ h: "1", r: 500 }, { id: "l2", unitPrice: 1 })] };
    expect(applyDrivenFields(doc)).toEqual([]);
    expect(doc.lines.map((l) => l.unitPrice)).toEqual([12345, 500]); // a fixed-price line keeps its price
    expect(computedCells(doc, doc.lines[0]!).has("fee")).toBe(false); // blank, not 0
    expect(computedCells({ columns: [{ id: "k", name: "K", type: "number", formula: "quantity * 2" }], currency: "EUR" }, line({})).get("k")).toMatchObject({ ok: true, value: "2" });
  });

  it("read a column before a built-in word of the same name, a percentage as a fraction, and × as times", () => {
    const columns: ColumnDefinition[] = [
      { id: "p", name: "Price", type: "money" },
      { id: "v", name: "VAT", type: "percent" },
      { id: "f", name: "F", type: "money", formula: "[Price] × 2" },
      { id: "t", name: "T", type: "money", formula: "[Price] * [VAT]" },
      { id: "r", name: "R", type: "percent", formula: "[Price] / 200" },
    ];
    const cells = computedCells({ columns, currency: "EUR" }, line({ p: 5000, v: "20" }, { unitPrice: 10000 }));
    expect(cells.get("f")).toMatchObject({ ok: true, value: 10000 }); // the column Price (50.00), not the unit price
    expect(cells.get("t")).toMatchObject({ ok: true, value: 1000 }); // 20 % of 50.00
    expect(cells.get("r")).toMatchObject({ ok: true, value: "25" }); // 0.25 is 25 %
  });

  it("list the errors issuing must refuse: a driving column's, and a printed column's", () => {
    const columns: ColumnDefinition[] = [
      { id: "h", name: "Hours", type: "number" },
      { id: "fee", name: "Fee", type: "money", formula: "[Hours] * [Rate]", drives: "unitPrice" },
      { id: "x", name: "X", type: "number", formula: "1 / 0", hidden: true },
      { id: "y", name: "Y", type: "number", formula: "1 / 0" },
    ];
    const doc = { columns, currency: "EUR", lines: [line({ h: "2" })] };
    expect(columnProblems(doc).map((p) => [p.column, p.reason.split(" ")[0], p.drives])).toEqual([
      ["Fee", "#REF!", "unitPrice"],
      ["Y", "#DIV/0!", undefined],
    ]);
  });

  it("refuse a value its field cannot hold", () => {
    const columns: ColumnDefinition[] = [{ id: "q", name: "Q", type: "number", formula: "10000000000", drives: "quantity" }];
    const doc = { columns, currency: "EUR", lines: [line({})] };
    expect(applyDrivenFields(doc)).toMatchObject([{ lineId: "l1", column: "Q", reason: "#VALUE! too large for a quantity" }]);
  });
});

describe("a cell through a change of type", () => {
  it("keeps a number's value between number, percent, money and hours", () => {
    expect(convertCell("20", "percent", "number", "EUR")).toBe("20");
    expect(convertCell(4550, "money", "number", "EUR")).toBe("45.5");
    expect(convertCell("45.555", "number", "money", "EUR")).toBe(4556); // rounded half away from zero
    expect(convertCell("1.5", "number", "duration", "EUR")).toBe(5400);
    expect(convertCell(5400, "duration", "number", "EUR")).toBe("1.5");
    expect(convertCell(4550, "money", "number", "JPY")).toBe("4550"); // a currency without decimals
  });

  it("reads as text, and back from text that reads as the new type", () => {
    expect(convertCell(4550, "money", "text", "EUR")).toBe("45.50");
    expect(convertCell("20", "percent", "text", "EUR")).toBe("20%");
    expect(convertCell("12,5", "text", "number", "EUR")).toBe("12.5");
    expect(convertCell("€ 1,234.50", "text", "money", "EUR")).toBe(123450);
    expect(convertCell("1:75", "text", "duration", "EUR")).toBeUndefined();
    expect(convertCell(5400, "duration", "text", "EUR")).toBe("1:30");
    expect(convertCell("2026-11-09", "date", "text", "EUR")).toBe("2026-11-09");
    expect(convertCell(" 12.5 ", "text", "number", "EUR")).toBe("12.5");
    expect(convertCell("1:45", "text", "duration", "EUR")).toBe(6300);
    expect(convertCell("2026-11-09", "text", "date", "EUR")).toBe("2026-11-09");
  });

  it("drops what has no meaning in the new type", () => {
    expect(convertCell("design work", "text", "money", "EUR")).toBeUndefined();
    expect(convertCell("2026-11-09", "date", "number", "EUR")).toBeUndefined();
    expect(convertCell("12", "number", "date", "EUR")).toBeUndefined();
    expect(convertCell("-1", "number", "duration", "EUR")).toBeUndefined(); // a duration is never negative
  });

  it("never throws, and keeps only a valid cell of the new type", () => {
    const value = fc.oneof(fc.string({ maxLength: 20 }), fc.integer(), fc.double(), fc.constantFrom("1.5", "-3", "0", "2026-02-30", "1:99"));
    const type = fc.constantFrom(...COLUMN_TYPES);
    fc.assert(
      fc.property(value, type, type, fc.constantFrom("EUR", "JPY", "BHD"), (v, from, to, currency) => {
        const out = convertCell(v as CellValue, from, to, currency);
        if (out !== undefined) expect(cellValueProblem(to, out)).toBeUndefined();
      }),
    );
  });
});
