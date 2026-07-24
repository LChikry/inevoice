import { Document, Page } from "@react-pdf/renderer";
import { computeTotals, type Invoice, type VariantId } from "@invoice-maker/core";
import { color, font, page } from "../tokens";
import { registerFonts } from "./fonts";
import { PdfFooterA } from "./FooterA";
import { PdfHeaderA } from "./HeaderA";
import { PdfHeaderB } from "./HeaderB";
import { PdfItemsA } from "./ItemsA";
import { PdfPartiesA } from "./PartiesA";
import { PdfPartiesB } from "./PartiesB";
import { PdfTotalsA } from "./TotalsA";
import type { PdfCtx, PdfVariant } from "./common";

export const pdfVariants: Record<VariantId, PdfVariant> = {
  "header/A": PdfHeaderA,
  "header/B": PdfHeaderB,
  "parties/A": PdfPartiesA,
  "parties/B": PdfPartiesB,
  "items/A": PdfItemsA,
  "totals/A": PdfTotalsA,
  "footer/A": PdfFooterA,
};

const SLOT_ORDER = ["header", "parties", "items", "totals", "footer"] as const;

export function InvoiceDocument({ invoice }: { invoice: Invoice }) {
  registerFonts();
  const totals = computeTotals(invoice);
  const ctx: PdfCtx = { invoice, totals, showTax: totals.hasTax };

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
          const Variant = pdfVariants[invoice.slots[slot]];
          return Variant ? <Variant key={slot} ctx={ctx} /> : null;
        })}
      </Page>
    </Document>
  );
}
