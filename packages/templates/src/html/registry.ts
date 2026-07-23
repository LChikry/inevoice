import type { SlotName, VariantId } from "@invoice-maker/core";
import type { HtmlVariant } from "./api";
import { FooterA } from "./FooterA";
import { HeaderA } from "./HeaderA";
import { ItemsA } from "./ItemsA";
import { PartiesA } from "./PartiesA";
import { TotalsA } from "./TotalsA";

/** All HTML (editor) variant implementations, keyed by VariantId. */
export const htmlVariants: Record<VariantId, HtmlVariant> = {
  "header/A": HeaderA,
  "parties/A": PartiesA,
  "items/A": ItemsA,
  "totals/A": TotalsA,
  "footer/A": FooterA,
};

export const SLOT_ORDER: SlotName[] = ["header", "parties", "items", "totals", "footer"];

/** Variants available per slot (grows in M8). */
export const VARIANTS_BY_SLOT: Record<SlotName, VariantId[]> = {
  header: ["header/A"],
  parties: ["parties/A"],
  items: ["items/A"],
  totals: ["totals/A"],
  footer: ["footer/A"],
};
