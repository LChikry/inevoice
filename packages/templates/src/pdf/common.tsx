import { Text, View } from "@react-pdf/renderer";
import type { Style } from "@react-pdf/types";
import type { Invoice, InvoiceTotals } from "@invoice-maker/core";
import type { ComponentType } from "react";
import { color, font, rule } from "../tokens";

/** Display-only render context for PDF variants. */
export interface PdfCtx {
  invoice: Invoice;
  totals: InvoiceTotals;
  showTax: boolean;
}

export type PdfVariant = ComponentType<{ ctx: PdfCtx }>;

export const microStyle = {
  fontSize: font.size.micro,
  letterSpacing: font.letterSpacing.micro,
  textTransform: "uppercase",
  color: color.muted,
  fontWeight: 600,
} as const;

export function PdfMicro({ children, style }: { children: string; style?: Style }) {
  return <Text style={[microStyle as Style, style ?? {}]}>{children}</Text>;
}

export const hairlineTop = {
  borderTopWidth: rule.hairline,
  borderTopColor: color.hairline,
  borderTopStyle: "solid",
} as const;

export const hairlineBottom = {
  borderBottomWidth: rule.hairline,
  borderBottomColor: color.hairline,
  borderBottomStyle: "solid",
} as const;

export function Hairline() {
  return <View style={hairlineBottom} />;
}
