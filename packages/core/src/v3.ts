// The v3 data model — record, design references, assets, the issued record and
// the operation log's shape — reachable as `@invoice-maker/core/v3`.
//
// A separate entry, not part of the root export, because v2 is still the model
// the running app uses and both define `Client`, `ClientSchema`,
// `computeTotals`… Kept apart, neither can shadow the other, and nothing in
// the app's bundle pulls v3 in until a task imports it on purpose. When the
// app has moved over (M3/M4) and v2 is deleted, the root export becomes this.
//
// Like the rest of the package: no React, no DOM, no I/O.

export * from "./record/scalars";
export * from "./record/decimal";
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
export * from "./record/document";
export * from "./issued/issued";
export * from "./operations/hlc";
export * from "./operations/operation";
export * from "./record/en16931";
