// Export pipeline: react-pdf render → (M5: pdf-lib merge/stamp). Runs in a Web Worker.

import { pdf, type DocumentProps } from "@react-pdf/renderer";
import { createElement, type ReactElement } from "react";
import type { Invoice } from "@invoice-maker/core";
import { InvoiceDocument } from "@invoice-maker/templates/pdf";

/** Render the invoice pages (no annexes) to PDF bytes. */
export async function renderInvoicePdf(invoice: Invoice): Promise<Uint8Array> {
  const element = createElement(InvoiceDocument, {
    invoice,
  }) as unknown as ReactElement<DocumentProps>;
  const blob = await pdf(element).toBlob();
  return new Uint8Array(await blob.arrayBuffer());
}

export function invoiceFileName(invoice: Invoice): string {
  return `INV ${invoice.number ?? invoice.id.slice(0, 8)}.pdf`;
}
