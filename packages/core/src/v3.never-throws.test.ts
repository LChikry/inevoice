import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as v3 from "./v3";

// Every exported pure function of the v3 model returns, whatever it is given:
// the totals run on every render, and the rest run on data that crossed a
// boundary. The property feeds each argument fc.anything() — primitives,
// NaN, -0, bigints, nested and null-prototype objects, sparse arrays, dates,
// maps, sets, typed arrays, boxed values.
//
// Not listed: the schemas (`safeParse` is their total form); `reachable`,
// which builds a schema; and `assetHash`, which is async — given something
// that is not bytes it rejects its promise, its error channel, and never
// throws (checked below).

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
  pow10: v3.pow10,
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
};

describe("no exported pure function throws, for any input (R3)", () => {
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
