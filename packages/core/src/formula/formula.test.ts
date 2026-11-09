import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { evaluate, fromDecimal, parseFormula, rational, toDecimal, toMinor, toSeconds, type FormulaResult, type Lookup } from "./formula";

const r = (n: number | bigint, d: number | bigint = 1) => rational(BigInt(n), BigInt(d));
const vals: Record<string, string> = { quantity: "3", price: "45.5", "hours": "7.5", rate: "60", "km driven": "120" };
const lookup: Lookup = (name) =>
  name in vals ? { ok: true, value: fromDecimal(vals[name]!)! } : { ok: false, error: "#REF!", detail: `no ${name}` };
const calc = (src: string) => {
  const out = evaluate(parseFormula(src), lookup);
  return out.ok ? toDecimal(out.value) : out.error;
};

describe("formulas", () => {
  it("compute exactly, with the usual precedence", () => {
    expect(calc("1 + 2 * 3")).toBe("7");
    expect(calc("(1 + 2) * 3")).toBe("9");
    expect(calc("1 / 3 * 3")).toBe("1");
    expect(calc("0.1 + 0.2")).toBe("0.3");
    expect(calc("-2 * -3")).toBe("6");
    expect(calc("=quantity * price")).toBe("136.5");
    expect(calc("[Hours] * [Rate]")).toBe("450");
    expect(calc("[km driven] * 0.35")).toBe("42");
  });

  it("have ROUND, MIN, MAX, IF and comparisons", () => {
    expect(calc("ROUND(2 / 3, 2)")).toBe("0.67");
    expect(calc("round(-2.5, 0)")).toBe("-3"); // half away from zero
    expect(calc("MIN(3, 1, 2)")).toBe("1");
    expect(calc("MAX(quantity, 10)")).toBe("10");
    expect(calc("IF([km driven] > 100, 0.3, 0.35)")).toBe("0.3");
    expect(calc("IF(quantity <> 3, 1, 2)")).toBe("2");
    expect(calc("quantity >= 3")).toBe("1");
    expect(calc("IF(1; 2; 3)")).toBe("2"); // ; separates too
  });

  it("give an error value, never an exception, for what cannot be computed", () => {
    expect(calc("1 / 0")).toBe("#DIV/0!");
    expect(calc("[Nope] + 1")).toBe("#REF!");
    expect(calc("1 +")).toBe("#SYNTAX!");
    expect(calc("SUM(1, 2)")).toBe("#SYNTAX!");
    expect(calc("ROUND(1)")).toBe("#SYNTAX!");
    expect(calc("ROUND(1, 0.5)")).toBe("#VALUE!");
    expect(calc("(1 + 2")).toBe("#SYNTAX!");
    expect(calc("1 $ 2")).toBe("#SYNTAX!");
    expect(calc("")).toBe("#SYNTAX!");
    expect(calc("(".repeat(100) + "1" + ")".repeat(100))).toBe("#SYNTAX!");
    expect(calc("9".repeat(80))).toBe("#VALUE!");
    expect(parseFormula(5 as unknown as string).ok).toBe(false);
  });

  it("list the names a formula uses, case-blind", () => {
    const f = parseFormula("[Hours] * RATE + quantity");
    expect(f.ok && f.refs.sort()).toEqual(["hours", "quantity", "rate"]);
  });

  it("round only when stored, half away from zero, to the place's scale", () => {
    expect(toDecimal(r(2, 3), 6)).toBe("0.666667");
    expect(toDecimal(r(-1, 2), 0)).toBe("-1");
    expect(toDecimal(r(0))).toBe("0");
    expect(toDecimal(r(-1, 10 ** 7), 6)).toBe("0"); // no "-0"
    expect(toMinor(r(4505, 1000), 2)).toBe(451); // 4.505 → 4.51
    expect(toMinor(r(-4505, 1000), 2)).toBe(-451);
    expect(toMinor(r(1, 3), 0)).toBe(0);
    expect(toSeconds(r(15, 10))).toBe(5400); // 1.5 h
  });

  it("never throw, whatever is typed", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (src) => {
        const out: FormulaResult = evaluate(parseFormula(src), lookup);
        expect(typeof out.ok).toBe("boolean");
      }),
      { numRuns: 2000 },
    );
    const alphabet = fc.constantFrom(..."0123456789.+-*/()<>=,;[] quantityprice ROUNDMINMAXIF[Hours]".split(""));
    fc.assert(
      fc.property(fc.array(alphabet, { maxLength: 60 }), (chars) => {
        expect(() => evaluate(parseFormula(chars.join("")), lookup)).not.toThrow();
      }),
      { numRuns: 3000 },
    );
  });

  it("add, subtract and multiply exactly, as bigint arithmetic does", () => {
    const dec = fc.tuple(fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }), fc.integer({ min: 0, max: 6 }));
    const text = ([n, s]: [bigint, number]) => toDecimal(rational(n, 10n ** BigInt(s)), 6);
    fc.assert(
      fc.property(dec, dec, (a, b) => {
        const x = rational(a[0], 10n ** BigInt(a[1]));
        const y = rational(b[0], 10n ** BigInt(b[1]));
        const sum = evaluate(parseFormula(`(${text(a)}) + (${text(b)})`), lookup);
        const prod = evaluate(parseFormula(`(${text(a)}) * (${text(b)})`), lookup);
        expect(sum.ok && sum.value).toEqual(rational(x.n * y.d + y.n * x.d, x.d * y.d));
        expect(prod.ok && prod.value).toEqual(rational(x.n * y.n, x.d * y.d));
      }),
      { numRuns: 1000 },
    );
  });

  it("divide exactly: (a / b) * b is a", () => {
    fc.assert(
      fc.property(fc.integer({ min: -(10 ** 6), max: 10 ** 6 }), fc.integer({ min: 1, max: 10 ** 4 }), (a, b) => {
        const out = evaluate(parseFormula(`(${a} / ${b}) * ${b}`), lookup);
        expect(out.ok && out.value).toEqual(r(a));
      }),
    );
  });
});
