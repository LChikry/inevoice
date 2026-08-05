import { Document, Page } from "@react-pdf/renderer";
import {
  computeTotals,
  DEFAULT_SLOTS,
  showTaxColumn,
  SLOT_ORDER,
  type Invoice,
} from "@invoice-maker/core";
import type { VariantRegistry } from "../variantSpec";
import { color, font, page } from "../tokens";
import { PdfFooterA } from "./FooterA";
import { PdfHeaderA } from "./HeaderA";
import { PdfHeaderB } from "./HeaderB";
import { PdfItemsA } from "./ItemsA";
import { PdfPartiesA } from "./PartiesA";
import { PdfPartiesB } from "./PartiesB";
import { PdfTotalsA } from "./TotalsA";
import type { PdfCtx, PdfVariant } from "./common";

export const pdfVariants: VariantRegistry<PdfVariant> = {
  "header/A": PdfHeaderA,
  "header/B": PdfHeaderB,
  "parties/A": PdfPartiesA,
  "parties/B": PdfPartiesB,
  "items/A": PdfItemsA,
  "totals/A": PdfTotalsA,
  "footer/A": PdfFooterA,
};

/**
 * Precondition: `registerFonts()` must have resolved. Registration is async
 * (the font source is resolved per environment) and a render cannot await, so
 * it belongs to whoever drives the renderer — `renderInvoicePdf`, the one
 * caller. An unregistered family falls back to Helvetica silently.
 */
export function InvoiceDocument({ invoice }: { invoice: Invoice }) {
  const totals = computeTotals(invoice);
  const ctx: PdfCtx = { invoice, totals, showTax: showTaxColumn(invoice, totals) };

  return (
    <Document title={invoice.number ?? "Invoice"} creator="Invoice Maker">
      <Page
        size="A4"
        style={{
          paddingTop: page.margin.top,
          paddingRight: page.margin.right,
          paddingBottom: page.margin.bottom,
          paddingLeft: page.margin.left,
          fontFamily: "Inter",
          fontSize: font.size.body,
          color: color.ink,
          backgroundColor: color.paper,
        }}
      >
        {SLOT_ORDER.map((slot) => {
          // Fall back rather than render nothing (F8): an unrecognised id used
          // to drop the whole slot, so an invoice could export with no items
          // table and no error anywhere.
          const Variant = pdfVariants[invoice.slots[slot]] ?? pdfVariants[DEFAULT_SLOTS[slot]];
          return <Variant key={slot} ctx={ctx} />;
        })}
      </Page>
    </Document>
  );
}
