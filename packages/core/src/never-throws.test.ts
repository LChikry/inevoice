import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as v3 from "./index";

// Every exported pure function of the v3 model returns, never throws, when
// given **plain data**, of any shape: values the structured-clone algorithm
// can copy — everything JSON.parse, structuredClone and IndexedDB hand back.
// That is primitives (NaN, -0 and bigints too), plain and prototype-less
// objects, arrays (sparse ones too), dates, maps, sets, typed arrays and boxed
// values, nested any way: what fc.anything() generates below, for each
// argument. The totals run on every render, and the rest on data that crossed
// a boundary.
//
// Not promised: a revoked proxy, or an object whose getter throws. Reading one
// throws by the rules of the language, guarding every read against it would
// cost every caller, and no record arrives that way (a live immer draft is a
// proxy, but reads normally).
//
// Not listed: the schemas (`safeParse` is their total form); `reachable`,
// which builds a schema; and `assetHash`, `blobHash` and `blobChunks`,
// which are async — given something that is not bytes or a Blob they reject,
// their error channel, and never throw (checked below).

const anything = fc.anything({
  withBigInt: true,
  withBoxedValues: true,
  withDate: true,
  withMap: true,
  withNullPrototype: true,
  withSet: true,
  withSparseArray: true,
  withTypedArray: true,
});

const functions: Record<string, (...args: never[]) => unknown> = {
  toScaled: v3.toScaled,
  currencyExponent: v3.currencyExponent,
  vatRateProblem: v3.vatRateProblem,
  schemesWithRole: v3.schemesWithRole,
  cellValueProblem: v3.cellValueProblem,
  computeTotals: v3.computeTotals,
  lineAmount: v3.lineAmount,
  amountBoundProblem: v3.amountBoundProblem,
  showsTax: v3.showsTax,
  sellerSnapshot: v3.sellerSnapshot,
  buyerSnapshot: v3.buyerSnapshot,
  freezeIssuedRecord: v3.freezeIssuedRecord,
  parseIssuedRecord: v3.parseIssuedRecord,
  compareHlc: v3.compareHlc,
  tickHlc: v3.tickHlc,
  receiveHlc: v3.receiveHlc,
  compareStamps: v3.compareStamps,
  compareText: v3.compareText,
  compareOperations: v3.compareOperations,
  en16931Values: v3.en16931Values,
  defaultSeries: v3.defaultSeries,
  seriesFor: v3.seriesFor,
  fiscalYearOf: v3.fiscalYearOf,
  parseTemplate: v3.parseTemplate,
  formatNumber: v3.formatNumber,
  seriesProblem: v3.seriesProblem,
  nextSequence: v3.nextSequence,
  checkIssue: v3.checkIssue,
  allocateNumber: v3.allocateNumber,
  planIssue: v3.planIssue,
  creditNoteDraft: v3.creditNoteDraft,
  seriesReport: v3.seriesReport,
  formatAmount: v3.formatAmount,
  transferQrText: v3.transferQrText,
  formatMoney: v3.formatMoney,
  parseAmount: v3.parseAmount,
  formatDecimal: v3.formatDecimal,
  parseDecimal: v3.parseDecimal,
  formatDate: v3.formatDate,
  label: v3.label,
  termsLabel: v3.termsLabel,
  annexLetter: v3.annexLetter,
  unitLabel: v3.unitLabel,
  countryName: v3.countryName,
  parseFormula: v3.parseFormula,
  evaluate: v3.evaluate,
  computedCells: v3.computedCells,
  convertCell: v3.convertCell,
  columnProblems: v3.columnProblems,
  applyDrivenFields: v3.applyDrivenFields,
};

describe("no exported pure function throws, on any plain data (R3)", () => {
  it("covers every exported function but those it names", () => {
    const exported = Object.entries(v3)
      .filter(([, value]) => typeof value === "function" && !("_zod" in value))
      .map(([name]) => name)
      .filter((name) => !["reachable", "assetHash", "blobHash", "blobChunks"].includes(name))
      .sort();
    expect(Object.keys(functions).sort()).toEqual(exported);
  });

  for (const [name, f] of Object.entries(functions)) {
    it(name, () => {
      fc.assert(
        fc.property(anything, anything, anything, (a, b, c) => {
          const call = f as (...args: unknown[]) => unknown;
          expect(() => call(a, b, c)).not.toThrow();
        }),
        { numRuns: 300 },
      );
    });
  }

  it("computeTotals, on the shapes a caller is likeliest to get wrong", () => {
    const line = (quantity: unknown, unitPrice: unknown, rate: unknown = "0") => ({
      quantity,
      unitPrice,
      tax: { rate },
    });
    const shapes: unknown[][] = [
      [{ lines: [line(2, 100)] }, []], // a v2 quantity: a number
      [{ lines: [line("1", 100, 20)] }, []], // a rate as a number
      [{ lines: [line("1", 100)], discount: { kind: "percent", rate: 10 } }, []],
      [{ lines: [{ quantity: "1", unitPrice: 1 }] }, []], // no tax
      [{ lines: [] }], // no payments
      [{ lines: [null] }, []],
      [{ lines: "nope" }, "nope"],
      [null, null],
      [undefined, [{ amount: "5" }, null, 7]],
    ];
    const call = v3.computeTotals as (...args: unknown[]) => unknown;
    for (const args of shapes) expect(() => call(...args), JSON.stringify(args)).not.toThrow();
  });

  it("blobHash and blobChunks reject, never throw, given something that is not a Blob", async () => {
    const hash = v3.blobHash as (x: unknown) => Promise<unknown>;
    const chunks = v3.blobChunks as (x: unknown) => AsyncGenerator<unknown>;
    for (const x of [null, 5, "abc", {}, [1, 2]]) {
      let promise: Promise<unknown> | undefined;
      expect(() => {
        promise = hash(x);
      }).not.toThrow();
      await expect(promise).rejects.toBeDefined();
      let gen: AsyncGenerator<unknown> | undefined;
      expect(() => {
        gen = chunks(x);
      }).not.toThrow();
      await expect(gen!.next()).rejects.toBeDefined();
    }
  });

  it("assetHash rejects, never throws, given something that is not bytes", async () => {
    const call = v3.assetHash as (x: unknown) => Promise<string>;
    for (const x of [null, 5, "abc", {}, [1, 2]]) {
      let promise: Promise<string> | undefined;
      expect(() => {
        promise = call(x);
      }).not.toThrow();
      await expect(promise).rejects.toBeDefined();
    }
  });
});
