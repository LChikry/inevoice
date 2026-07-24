// Slot/variant components: html/ (editor) and pdf/ (react-pdf) implementations.

export * as tokens from "./tokens";
export type { EditorApi, HtmlVariant } from "./html/api";
export {
  htmlVariants,
  SLOT_ORDER,
  VARIANTS_BY_SLOT,
  VARIANT_LABELS,
} from "./html/registry";
