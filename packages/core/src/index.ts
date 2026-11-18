// The data model — record, design references, assets, the issued record and
// the operation log's shape — and the domain functions on it: totals,
// formatting, issuing, numbering. (Task V1 made it the root export, when
// the v2 model it grew beside was deleted.)
//
// Like the rest of the package: no React, no DOM, no I/O.

export * from "./record/scalars";
// Not `pow10`: an arithmetic helper of the totals, whose every caller passes a
// scale `toScaled` produced (a whole number from 0 to 64). Outside them, a
// NaN or negative exponent would be clamped to 0 and scale amounts wrongly.
export {
  PercentSchema,
  QuantitySchema,
  SignedDecimalSchema,
  toScaled,
  type Decimal,
  type Scaled,
} from "./record/decimal";
export * from "./record/currency";
export * from "./record/country";
export * from "./record/units";
export * from "./record/tax";
export * from "./record/terms";
export * from "./record/party";
export * from "./record/business";
export * from "./record/client";
export * from "./design/design";
export * from "./record/line";
export * from "./record/payment";
export * from "./record/totals";
export * from "./assets/asset";
export * from "./format/epc";
export * from "./record/document";
export * from "./issued/issued";
export * from "./operations/hlc";
export * from "./operations/operation";
export * from "./record/en16931";
export * from "./issuing/series";
export * from "./issuing/issue";
export * from "./issuing/creditNote";
export * from "./issuing/report";
export * from "./format/format";
export { evaluate, parseFormula, MAX_FORMULA, type Formula, type FormulaError, type FormulaResult, type Lookup, type Rational } from "./formula/formula";
export { applyDrivenFields, columnProblems, computedCells, convertCell, type ColumnProblem, type ComputedCell } from "./formula/columns";
