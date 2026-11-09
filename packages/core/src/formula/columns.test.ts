import { describe, expect, it } from "vitest";
import type { ColumnDefinition, Line } from "../record/line";
import { applyDrivenFields, computedCells } from "./columns";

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
    expect(applyDrivenFields(negative)).toEqual([{ lineId: "l1", column: "Billed", reason: "a quantity cannot be negative" }]);
    expect(negative.lines[0]!.quantity).toBe("1");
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
    expect(applyDrivenFields(doc)).toEqual([{ lineId: "l1", column: "D", reason: "#REF!" }]);
    expect(l.unitPrice).toBe(777);
  });

  it("refuse a value its field cannot hold", () => {
    const columns: ColumnDefinition[] = [{ id: "q", name: "Q", type: "number", formula: "10000000000", drives: "quantity" }];
    const doc = { columns, currency: "EUR", lines: [line({})] };
    expect(applyDrivenFields(doc)).toEqual([{ lineId: "l1", column: "Q", reason: "too large for a quantity" }]);
  });
});
