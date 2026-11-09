/**
 * **Formulas** (task SV2): a small language for a custom column's cells,
 * computed from the same line — `[Hours] * [Rate]`, `ROUND(quantity * 1.2, 2)`,
 * `IF([Km] > 100, 0.3, 0.35)`.
 *
 * - **Exact.** Every value is a rational (two bigints), so `1 / 3 * 3` is
 *   `1`; nothing is a float. A result is rounded only when it is stored in
 *   a cell or a line, half away from zero, to that place's scale
 *   (`toDecimal`, `toMinor`, `toSeconds`) — the only rounding there is.
 * - **Never throws.** A formula that does not parse, names a column that is
 *   not there, divides by zero or does arithmetic on text gives an error
 *   value (`#SYNTAX!`, `#REF!`, `#DIV/0!`, `#VALUE!`) the cell shows.
 * - **Small on purpose.** Numbers, `+ - * /`, comparisons
 *   (`< <= > >= = <>`, giving 1 or 0), parentheses, `quantity` and `price`
 *   (the line's own), `[Column name]` for a custom column, and `ROUND(x, n)`,
 *   `MIN(…)`, `MAX(…)`, `IF(c, a, b)`. Names are case-blind.
 */

export interface Rational {
  n: bigint;
  /** Always positive. */
  d: bigint;
}

export type FormulaError = "#SYNTAX!" | "#REF!" | "#DIV/0!" | "#VALUE!" | "#CYCLE!";

export type FormulaResult = { ok: true; value: Rational } | { ok: false; error: FormulaError; detail: string };

type Node =
  | { k: "num"; v: Rational }
  | { k: "ref"; name: string }
  | { k: "neg"; a: Node }
  | { k: "bin"; op: "+" | "-" | "*" | "/" | "<" | "<=" | ">" | ">=" | "=" | "<>"; a: Node; b: Node }
  | { k: "call"; fn: "ROUND" | "MIN" | "MAX" | "IF"; args: Node[] };

export type Formula = { ok: true; ast: Node; refs: string[] } | { ok: false; error: "#SYNTAX!"; detail: string };

/** The longest formula read: a cell's, not a program. */
export const MAX_FORMULA = 500;
const MAX_DEPTH = 40;
/** Past this, a value is too large to be a number anyone meant (and bigints grow without end). */
const MAX_DIGITS = 60n;

// ---- rationals ---------------------------------------------------------------

const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
};

export function rational(n: bigint, d = 1n): Rational {
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d) || 1n;
  return { n: n / g, d: d / g };
}

const add = (x: Rational, y: Rational) => rational(x.n * y.d + y.n * x.d, x.d * y.d);
const sub = (x: Rational, y: Rational) => rational(x.n * y.d - y.n * x.d, x.d * y.d);
const mul = (x: Rational, y: Rational) => rational(x.n * y.n, x.d * y.d);
const cmp = (x: Rational, y: Rational) => {
  const l = x.n * y.d;
  const r = y.n * x.d;
  return l < r ? -1 : l > r ? 1 : 0;
};
const ONE = rational(1n);
const ZERO = rational(0n);
const tooBig = (x: Rational) => {
  const lim = 10n ** MAX_DIGITS;
  return x.n > lim || x.n < -lim || x.d > lim;
};

/** A canonical decimal string (`"12.5"`, `"-3"`) as a rational; `undefined` when it is not one. */
export function fromDecimal(text: string): Rational | undefined {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) return undefined;
  const frac = m[3] ?? "";
  const n = BigInt(m[2]! + frac) * (m[1] ? -1n : 1n);
  return rational(n, 10n ** BigInt(frac.length));
}

/** `x` rounded half away from zero to a multiple of 10^-scale, as a scaled integer. */
export function roundScaled(x: Rational, scale: number): bigint {
  const f = 10n ** BigInt(scale);
  const num = x.n * f;
  const neg = num < 0n;
  const a = neg ? -num : num;
  const q = (a * 2n + x.d) / (x.d * 2n); // half away from zero
  return neg ? -q : q;
}

/** As a canonical decimal string with at most `scale` decimals (`"2.5"`, `"-1"`). */
export function toDecimal(x: Rational, scale = 6): string {
  const s = roundScaled(x, scale);
  const neg = s < 0n;
  let digits = (neg ? -s : s).toString().padStart(scale + 1, "0");
  let int = digits.slice(0, digits.length - scale);
  let frac = digits.slice(digits.length - scale).replace(/0+$/, "");
  if (scale === 0) {
    int = digits;
    frac = "";
  }
  const out = frac ? `${int}.${frac}` : int;
  return neg && out !== "0" ? `-${out}` : out;
}

/** As minor units of a currency with `exponent` decimals. */
export function toMinor(x: Rational, exponent: number): number {
  return Number(roundScaled(x, exponent));
}

/** Hours as whole seconds (a duration cell). */
export function toSeconds(hours: Rational): number {
  return Number(roundScaled(mul(hours, rational(3600n)), 0));
}

// ---- parsing -----------------------------------------------------------------

type Token = { t: "num"; v: string } | { t: "name"; v: string } | { t: "ref"; v: string } | { t: "op"; v: string };

function tokenize(source: string): Token[] | string {
  // As people write them: × and ÷, and the minus sign U+2212 the app prints.
  const src = source.replace(/\u00d7/g, "*").replace(/\u00f7/g, "/").replace(/\u2212/g, "-");
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+(?:\.\d+)?|\.\d+)/.exec(src.slice(i));
      if (!m) return `a number cannot be read at “${src.slice(i, i + 6)}”`;
      out.push({ t: "num", v: m[1]!.startsWith(".") ? `0${m[1]}` : m[1]! });
      i += m[1]!.length;
      continue;
    }
    if (c === "[") {
      const end = src.indexOf("]", i);
      if (end < 0) return "a [column name] is not closed";
      const name = src.slice(i + 1, end).trim();
      if (!name) return "an empty [ ]";
      out.push({ t: "ref", v: name });
      i = end + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: "name", v: m[0] });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      out.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/()<>=,;".includes(c)) {
      out.push({ t: "op", v: c === ";" ? "," : c }); // ; separates arguments in some locales
      i++;
      continue;
    }
    return `“${c}” has no meaning here`;
  }
  return out;
}

const FUNCTIONS = { ROUND: [2, 2], MIN: [1, 50], MAX: [1, 50], IF: [3, 3] } as const;

/** A formula's syntax tree and the columns it names, or why it cannot be read. */
export function parseFormula(source: unknown): Formula {
  const fail = (detail: string): Formula => ({ ok: false, error: "#SYNTAX!", detail });
  if (typeof source !== "string") return fail("not text");
  const text = source.trim().replace(/^=/, "");
  if (text === "") return fail("empty");
  if (text.length > MAX_FORMULA) return fail(`longer than ${MAX_FORMULA} characters`);
  const tokens = tokenize(text);
  if (typeof tokens === "string") return fail(tokens);
  let p = 0;
  const refs = new Set<string>();
  const peek = () => tokens[p];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;

  const parseCompare = (depth: number): Node => {
    let a = parseSum(depth);
    const tok = peek();
    if (tok?.t === "op" && ["<", "<=", ">", ">=", "=", "<>"].includes(tok.v)) {
      p++;
      a = { k: "bin", op: tok.v as "<", a, b: parseSum(depth) };
    }
    return a;
  };
  const parseSum = (depth: number): Node => {
    let a = parseProduct(depth);
    while (isOp("+") || isOp("-")) {
      const op = peek()!.v as "+" | "-";
      p++;
      a = { k: "bin", op, a, b: parseProduct(depth) };
    }
    return a;
  };
  const parseProduct = (depth: number): Node => {
    let a = parseUnary(depth);
    while (isOp("*") || isOp("/")) {
      const op = peek()!.v as "*" | "/";
      p++;
      a = { k: "bin", op, a, b: parseUnary(depth) };
    }
    return a;
  };
  const parseUnary = (depth: number): Node => {
    if (depth > MAX_DEPTH) throw new SyntaxError("nested too deeply");
    if (isOp("-")) {
      p++;
      return { k: "neg", a: parseUnary(depth + 1) };
    }
    if (isOp("+")) {
      p++;
      return parseUnary(depth + 1);
    }
    return parseAtom(depth + 1);
  };
  const parseAtom = (depth: number): Node => {
    const tok = peek();
    if (!tok) throw new SyntaxError("it ends too soon");
    p++;
    if (tok.t === "num") return { k: "num", v: fromDecimal(tok.v)! };
    if (tok.t === "ref") {
      refs.add(tok.v.toLowerCase());
      return { k: "ref", name: tok.v.toLowerCase() };
    }
    if (tok.t === "op" && tok.v === "(") {
      const inner = parseCompare(depth);
      if (!isOp(")")) throw new SyntaxError("a ( is not closed");
      p++;
      return inner;
    }
    if (tok.t === "name") {
      const upper = tok.v.toUpperCase();
      if (isOp("(")) {
        if (!Object.hasOwn(FUNCTIONS, upper)) throw new SyntaxError(`there is no function ${tok.v}`);
        const fn = upper as keyof typeof FUNCTIONS;
        p++;
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(parseCompare(depth));
          while (isOp(",")) {
            p++;
            args.push(parseCompare(depth));
          }
        }
        if (!isOp(")")) throw new SyntaxError(`${fn}( is not closed`);
        p++;
        const [min, max] = FUNCTIONS[fn];
        if (args.length < min || args.length > max) {
          throw new SyntaxError(`${fn} takes ${min === max ? min : `${min} to ${max}`} values, not ${args.length}`);
        }
        return { k: "call", fn, args };
      }
      // A bare name: the line's own fields, or a one-word column name.
      const name = tok.v.toLowerCase();
      refs.add(name);
      return { k: "ref", name };
    }
    throw new SyntaxError(`“${tok.v}” is not expected here`);
  };

  try {
    const ast = parseCompare(0);
    if (p < tokens.length) return fail(`“${(tokens[p] as Token).v}” is not expected here`);
    return { ok: true, ast, refs: [...refs] };
  } catch (err) {
    return fail(err instanceof SyntaxError ? err.message : "cannot be read");
  }
}

// ---- evaluation --------------------------------------------------------------

/** What a name means on a line: a value, or an error to pass on. */
export type Lookup = (name: string) => FormulaResult;

/** The value of `ast` with names looked up by `lookup`. Never throws. */
export function evaluate(formula: Formula, lookup: Lookup): FormulaResult {
  if (typeof formula !== "object" || formula === null || typeof lookup !== "function") {
    return { ok: false, error: "#VALUE!", detail: "not a formula" };
  }
  if (!formula.ok) return { ok: false, error: "#SYNTAX!", detail: String(formula.detail) };
  try {
    return run(formula.ast, lookup);
  } catch {
    return { ok: false, error: "#VALUE!", detail: "cannot be computed" };
  }
}

function run(node: Node, lookup: Lookup): FormulaResult {
  const ok = (value: Rational): FormulaResult =>
    tooBig(value) ? { ok: false, error: "#VALUE!", detail: "too large" } : { ok: true, value };
  switch (node.k) {
    case "num":
      return ok(node.v);
    case "ref":
      return lookup(node.name);
    case "neg": {
      const a = run(node.a, lookup);
      return a.ok ? ok(rational(-a.value.n, a.value.d)) : a;
    }
    case "bin": {
      const a = run(node.a, lookup);
      if (!a.ok) return a;
      const b = run(node.b, lookup);
      if (!b.ok) return b;
      const x = a.value;
      const y = b.value;
      switch (node.op) {
        case "+":
          return ok(add(x, y));
        case "-":
          return ok(sub(x, y));
        case "*":
          return ok(mul(x, y));
        case "/":
          return y.n === 0n ? { ok: false, error: "#DIV/0!", detail: "division by zero" } : ok(rational(x.n * y.d, x.d * y.n));
        default: {
          const c = cmp(x, y);
          const truth = { "<": c < 0, "<=": c <= 0, ">": c > 0, ">=": c >= 0, "=": c === 0, "<>": c !== 0 }[node.op];
          return ok(truth ? ONE : ZERO);
        }
      }
    }
    case "call": {
      if (node.fn === "IF") {
        const c = run(node.args[0]!, lookup);
        if (!c.ok) return c;
        return run(node.args[c.value.n !== 0n ? 1 : 2]!, lookup);
      }
      const values: Rational[] = [];
      for (const arg of node.args) {
        const r = run(arg, lookup);
        if (!r.ok) return r;
        values.push(r.value);
      }
      if (node.fn === "ROUND") {
        const digits = values[1]!;
        if (digits.d !== 1n || digits.n < 0n || digits.n > 12n) {
          return { ok: false, error: "#VALUE!", detail: "ROUND takes 0 to 12 decimals" };
        }
        const scale = Number(digits.n);
        return ok(rational(roundScaled(values[0]!, scale), 10n ** BigInt(scale)));
      }
      const pick = node.fn === "MIN" ? -1 : 1;
      return ok(values.reduce((best, v) => (cmp(v, best) === pick ? v : best)));
    }
  }
}
