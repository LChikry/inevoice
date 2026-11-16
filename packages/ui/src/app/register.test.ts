import type { DocumentSummary } from "@inevoice/engine";
import { describe, expect, it } from "vitest";
import { filterRows, groupRows, registerRows, sortRows, statusOf, totalsOf, yearsOf, type RegisterFilter } from "./register";

const TODAY = "2026-11-16";
let n = 0;
const doc = (over: Partial<DocumentSummary>): DocumentSummary => ({
  id: `d${++n}`,
  kind: "invoice",
  status: "issued",
  businessId: "b",
  buyerName: "Acme",
  issueDate: "2026-10-01",
  currency: "EUR",
  lineCount: 1,
  total: 10000,
  paid: 0,
  balanceDue: 10000,
  createdAt: "2026-10-01T00:00:00.000Z",
  changedAt: 0,
  ...over,
});
const ALL: RegisterFilter = { search: "", status: "all", year: "all", client: "all" };

describe("statusOf", () => {
  it("names each document's state as the register shows it", () => {
    expect(statusOf(doc({ status: "draft" }), TODAY)).toBe("draft");
    expect(statusOf(doc({ status: "draft", kind: "creditNote" }), TODAY)).toBe("draft");
    expect(statusOf(doc({ kind: "creditNote", number: "C-1", credits: "A-1" }), TODAY)).toBe("creditNote");
    expect(statusOf(doc({ paid: 10000, balanceDue: 0 }), TODAY)).toBe("paid");
    expect(statusOf(doc({ paid: 15000, balanceDue: -5000 }), TODAY)).toBe("paid");
    expect(statusOf(doc({ paid: 4000, balanceDue: 6000, dueDate: "2026-12-01" }), TODAY)).toBe("partlyPaid");
    expect(statusOf(doc({ dueDate: "2026-12-01" }), TODAY)).toBe("unpaid");
    expect(statusOf(doc({}), TODAY)).toBe("unpaid"); // no due date: never overdue
    // Due today is not overdue; due yesterday is, paid in part or not.
    expect(statusOf(doc({ dueDate: TODAY }), TODAY)).toBe("unpaid");
    expect(statusOf(doc({ dueDate: "2026-11-15" }), TODAY)).toBe("overdue");
    expect(statusOf(doc({ dueDate: "2026-11-15", paid: 1, balanceDue: 9999 }), TODAY)).toBe("overdue");
  });
});

describe("the register's rows", () => {
  const docs = [
    doc({ id: "a", number: "KESTREL-26-0002", buyerName: "Łódź Systems", clientId: "c1", issueDate: "2026-03-02", total: 30000, balanceDue: 30000, dueDate: "2026-04-01" }),
    doc({ id: "b", number: "KESTREL-25-0007", buyerName: "Acme", clientId: "c2", issueDate: "2025-06-10", paid: 20000, balanceDue: 0, total: 20000 }),
    doc({ id: "c", status: "draft", buyerName: "", issueDate: "2026-11-10", firstLine: "Site survey", total: 5000, balanceDue: 5000 }),
    doc({ id: "d", kind: "creditNote", number: "KESTREL-26-C001", credits: "KESTREL-26-0002", clientId: "c1", buyerName: "Łódź Systems", issueDate: "2026-03-05", total: 30000, balanceDue: 30000 }),
    doc({ id: "e", number: "KESTREL-26-0003", currency: "MAD", clientId: "c2", buyerName: "Acme Old Name", issueDate: "2026-09-01", total: 99900, paid: 900, balanceDue: 99000, dueDate: "2026-12-31" }),
  ];
  const rows = registerRows(docs, new Map([["c1", "Łódź Systems"], ["c2", "Acme Industries"]]), TODAY);
  const ids = (rs: ReturnType<typeof registerRows>) => rs.map((r) => r.doc.id);

  it("finds by number, client (saved name or as printed), item, the invoice a credit note corrects — case and accents aside", () => {
    expect(ids(filterRows(rows, { ...ALL, search: "0007" }))).toEqual(["b"]);
    expect(ids(filterRows(rows, { ...ALL, search: "lodz" }))).toEqual(["a", "d"]);
    expect(ids(filterRows(rows, { ...ALL, search: "industries" }))).toEqual(["b", "e"]);
    expect(ids(filterRows(rows, { ...ALL, search: "old name" }))).toEqual(["e"]);
    expect(ids(filterRows(rows, { ...ALL, search: "SURVEY" }))).toEqual(["c"]);
    expect(ids(filterRows(rows, { ...ALL, search: "  26-0002 " }))).toEqual(["a", "d"]);
  });

  it("filters by state, year and client, together", () => {
    expect(ids(filterRows(rows, { ...ALL, status: "drafts" }))).toEqual(["c"]);
    expect(ids(filterRows(rows, { ...ALL, status: "open" }))).toEqual(["a", "e"]);
    expect(ids(filterRows(rows, { ...ALL, status: "overdue" }))).toEqual(["a"]);
    expect(ids(filterRows(rows, { ...ALL, status: "paid" }))).toEqual(["b"]);
    expect(ids(filterRows(rows, { ...ALL, status: "creditNotes" }))).toEqual(["d"]);
    expect(ids(filterRows(rows, { ...ALL, year: 2025 }))).toEqual(["b"]);
    expect(ids(filterRows(rows, { ...ALL, client: "c1" }))).toEqual(["a", "d"]);
    expect(ids(filterRows(rows, { ...ALL, client: "none" }))).toEqual(["c"]);
    expect(ids(filterRows(rows, { ...ALL, client: "c2", year: 2026 }))).toEqual(["e"]);
  });

  it("sorts by any column both ways, ties by issue date then number, newest first by default", () => {
    expect(ids(sortRows(rows, { key: "issueDate", dir: "desc" }))).toEqual(["c", "e", "d", "a", "b"]);
    expect(ids(sortRows(rows, { key: "issueDate", dir: "asc" }))).toEqual(["b", "a", "d", "e", "c"]);
    // Drafts have no number: they sort after every number either way.
    expect(ids(sortRows(rows, { key: "number", dir: "asc" }))).toEqual(["b", "a", "e", "d", "c"]);
    expect(ids(sortRows(rows, { key: "number", dir: "desc" }))).toEqual(["d", "e", "a", "b", "c"]);
    expect(ids(sortRows(rows, { key: "balance", dir: "desc" })).slice(0, 2)).toEqual(["e", "a"]);
    expect(ids(sortRows(rows, { key: "client", dir: "asc" }))).toEqual(["e", "b", "d", "a", "c"]);
    // The input is not reordered.
    expect(ids(rows)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("totals what is shown, per currency: invoiced, credited, paid, outstanding, overdue; drafts counted apart", () => {
    expect(totalsOf(rows)).toEqual({
      drafts: 1,
      byCurrency: [
        { currency: "EUR", invoices: 2, invoiced: 50000, credited: 30000, paid: 20000, outstanding: 30000, overdue: 30000 },
        { currency: "MAD", invoices: 1, invoiced: 99900, credited: 0, paid: 900, outstanding: 99000, overdue: 0 },
      ],
    });
    expect(totalsOf([])).toEqual({ drafts: 0, byCurrency: [] });
  });

  it("groups by client, by the saved client's name, the unregistered last", () => {
    expect(groupRows(sortRows(rows, { key: "issueDate", dir: "desc" })).map((g) => [g.name, g.rows.map((r) => r.doc.id)])).toEqual([
      ["Acme Industries", ["e", "b"]],
      ["Łódź Systems", ["d", "a"]],
      ["Unregistered", ["c"]],
    ]);
  });

  it("lists the years that have documents, newest first", () => {
    expect(yearsOf(rows)).toEqual([2026, 2025]);
  });
});

describe("at 10,000 documents", () => {
  it("builds rows, filters, sorts and totals well inside the 100 ms a filter may take (Node)", () => {
    const clients = new Map(Array.from({ length: 60 }, (_, i) => [`c${i}`, `Client ${i} Łódź`]));
    const docs = Array.from({ length: 10_000 }, (_, i) =>
      doc({
        id: `x${i}`,
        ...(i % 4 === 0 ? {} : { number: `KESTREL-${24 + (i % 3)}-${String(i).padStart(4, "0")}` }),
        status: i % 4 === 0 ? "draft" : "issued",
        clientId: `c${i % 60}`,
        buyerName: `Client ${i % 60}`,
        firstLine: `Instrumentation run ${i % 26}`,
        issueDate: `202${4 + (i % 3)}-0${1 + (i % 9)}-1${i % 10}`,
        dueDate: `202${4 + (i % 3)}-1${i % 3}-01`,
        total: 1000 + i,
        paid: i % 2 ? 1000 + i : 0,
        balanceDue: i % 2 ? 0 : 1000 + i,
        currency: i % 5 ? "MAD" : "EUR",
      }),
    );
    const time = (f: () => unknown) => {
      const t = performance.now();
      f();
      return performance.now() - t;
    };
    let rows: ReturnType<typeof registerRows> = [];
    const build = time(() => (rows = registerRows(docs, clients, TODAY)));
    const filter = Math.max(
      time(() => filterRows(rows, { ...ALL, search: "lodz 7" })),
      time(() => filterRows(rows, { search: "run 1", status: "open", year: 2025, client: "c7" })),
    );
    const sort = time(() => sortRows(rows, { key: "client", dir: "asc" }));
    const totals = time(() => totalsOf(rows));
    console.log(`10,000 rows: build ${build.toFixed(1)} ms, filter ${filter.toFixed(1)} ms, sort ${sort.toFixed(1)} ms, totals ${totals.toFixed(1)} ms`);
    expect(filter + sort + totals).toBeLessThan(100);
  });
});
