import type { VariantId } from "@invoice-maker/core";

/**
 * The contract both variant registries satisfy: every `VariantId` in core has
 * an implementation. Adding an id to core's union fails the build here until
 * both the HTML and the react-pdf registry implement it — which is what stops
 * an invoice from referencing a variant one path cannot render.
 *
 * **This module must stay type-only.** `@invoice-maker/templates`'s root export
 * is HTML-only and `@invoice-maker/templates/pdf` is a separate entry point;
 * that split is the only thing keeping react-pdf out of the app's main chunk
 * (it lives in the export worker's chunk instead). A *value* module that
 * imported both registries would pull react-pdf back in and roughly double the
 * main bundle. Nothing here may become a value.
 */
export type VariantRegistry<Component> = Record<VariantId, Component>;
