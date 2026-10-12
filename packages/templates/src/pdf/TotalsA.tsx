import { Text, View } from "@react-pdf/renderer";
import { formatMoney, t } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import type { PdfCtx } from "./common";

/** totals/A — right-aligned: Subtotal, [Discount], [Tax], Balance Due, [Paid]. */
export function PdfTotalsA({ ctx }: { ctx: PdfCtx }) {
  const { invoice, totals, showTax } = ctx;
  const lang = invoice.language;
  const currency = invoice.currency;

  const row = (label: string, value: string, big = false, muted = false) => (
    <View
      key={label}
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-end",
        gap: space.lg,
        paddingVertical: big ? 6 : 3,
      }}
    >
      <Text
        style={{
          fontSize: big ? font.size.balance : font.size.body,
          fontWeight: big ? 700 : 400,
          color: muted ? color.muted : color.ink,
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          fontSize: big ? font.size.balance : font.size.body,
          fontWeight: big ? 700 : 400,
          color: muted ? color.muted : color.ink,
        }}
      >
        {value}
      </Text>
    </View>
  );

  const discountLabel =
    invoice.discount?.kind === "pct"
      ? `${t(lang, "discount")} (${invoice.discount.value}%)`
      : t(lang, "discount");

  return (
    // The gap above belongs to this block (see items/A); the gap below belongs
    // to the footer. A bottom margin here would send the totals to a page of
    // their own whenever they fit but the margin did not.
    <View wrap={false} style={{ flexDirection: "row", justifyContent: "flex-end", marginTop: space.lg }}>
      <View style={{ minWidth: 200 }}>
        {row(t(lang, "subtotal"), formatMoney(totals.subtotal, currency))}
        {invoice.discount
          ? row(discountLabel, `−${formatMoney(totals.discountAmt, currency)}`)
          : null}
        {showTax ? row(t(lang, "tax"), formatMoney(totals.taxAmt, currency)) : null}
        <View style={{ borderTopWidth: 1, borderTopColor: color.ink, borderTopStyle: "solid", marginTop: 4 }}>
          {row(t(lang, "balanceDue"), formatMoney(totals.balanceDue, currency), true)}
        </View>
        {invoice.paid !== undefined
          ? row(t(lang, "paid"), formatMoney(invoice.paid, currency), false, true)
          : null}
      </View>
    </View>
  );
}
