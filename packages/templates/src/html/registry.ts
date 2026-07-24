import type { SlotName, VariantId } from "@invoice-maker/core";
import type { HtmlVariant } from "./api";
import { FooterA } from "./FooterA";
import { HeaderA } from "./HeaderA";
import { HeaderB } from "./HeaderB";
import { ItemsA } from "./ItemsA";
import { PartiesA } from "./PartiesA";
import { PartiesB } from "./PartiesB";
import { TotalsA } from "./TotalsA";

/** All HTML (editor) variant implementations, keyed by VariantId. */
export const htmlVariants: Record<VariantId, HtmlVariant> = {
  "header/A": HeaderA,
  "header/B": HeaderB,
  "parties/A": PartiesA,
  "parties/B": PartiesB,
  "items/A": ItemsA,
  "totals/A": TotalsA,
  "footer/A": FooterA,
};

export const SLOT_ORDER: SlotName[] = ["header", "parties", "items", "totals", "footer"];

/** Human labels for each variant, shown in the template switcher. */
export const VARIANT_LABELS: Record<VariantId, string> = {
  "header/A": "Title left, details right",
  "header/B": "Sender left, invoice right",
  "parties/A": "Bill-to / From",
  "parties/B": "Three columns",
  "items/A": "Standard table",
  "totals/A": "Right-aligned block",
  "footer/A": "Payment block",
};

/** Variants available per slot. */
export const VARIANTS_BY_SLOT: Record<SlotName, VariantId[]> = {
  header: ["header/A", "header/B"],
  parties: ["parties/A", "parties/B"],
  items: ["items/A"],
  totals: ["totals/A"],
  footer: ["footer/A"],
};
