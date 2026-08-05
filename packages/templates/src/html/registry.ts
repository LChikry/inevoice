import type { SlotName, VariantId } from "@invoice-maker/core";
import type { VariantRegistry } from "../variantSpec";
import type { HtmlVariant } from "./api";
import { FooterA } from "./FooterA";
import { HeaderA } from "./HeaderA";
import { HeaderB } from "./HeaderB";
import { ItemsA } from "./ItemsA";
import { PartiesA } from "./PartiesA";
import { PartiesB } from "./PartiesB";
import { TotalsA } from "./TotalsA";

/** All HTML (editor) variant implementations, keyed by VariantId. */
export const htmlVariants: VariantRegistry<HtmlVariant> = {
  "header/A": HeaderA,
  "header/B": HeaderB,
  "parties/A": PartiesA,
  "parties/B": PartiesB,
  "items/A": ItemsA,
  "totals/A": TotalsA,
  "footer/A": FooterA,
};

/** Human labels for each variant, shown in the template switcher. */
export const VARIANT_LABELS: VariantRegistry<string> = {
  "header/A": "Title left, details right",
  "header/B": "Sender left, invoice right",
  "parties/A": "Bill-to / From",
  "parties/B": "Three columns",
  "items/A": "Standard table",
  "totals/A": "Right-aligned block",
  "footer/A": "Payment block",
};

/** Variants available per slot, derived from the labelled set. */
export const VARIANTS_BY_SLOT: Record<SlotName, VariantId[]> = (() => {
  const bySlot = {} as Record<SlotName, VariantId[]>;
  for (const id of Object.keys(VARIANT_LABELS) as VariantId[]) {
    const slot = id.slice(0, id.indexOf("/")) as SlotName;
    (bySlot[slot] ??= []).push(id);
  }
  return bySlot;
})();
