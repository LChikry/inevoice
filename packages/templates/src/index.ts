// Slot/variant components: html/ (editor) and pdf/ (react-pdf) implementations.

export * as tokens from "./tokens";
export type { EditorApi, HtmlVariant } from "./html/api";
export type { VariantRegistry } from "./variantSpec";
export { htmlVariants, VARIANTS_BY_SLOT, VARIANT_LABELS } from "./html/registry";
// SLOT_ORDER is core's (it is part of the data model, not of the rendering):
// import it from @invoice-maker/core.
