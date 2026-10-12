import { Text, View } from "@react-pdf/renderer";
import { citedLetters, formatMoney, formatMoneyPlain, lineAmount, t } from "@invoice-maker/core";
import { color, font, itemsTable, space } from "../tokens";
import { PdfMicro, hairlineBottom, hairlineTop, type PdfCtx } from "./common";

/** items/A — Item (title + gray description), Qty, Unit Price, [Tax %], Amount. */
export function PdfItemsA({ ctx }: { ctx: PdfCtx }) {
  const { invoice, showTax } = ctx;
  const lang = invoice.language;
  const currency = invoice.currency;

  // Column widths and row padding are shared with the HTML implementation of
  // items/A (F9); the item column flexes.
  const { col: num, padY } = itemsTable;

  // No bottom margin, deliberately. react-pdf moves a block to the next page
  // when it fits but its *bottom margin* does not — and for this block that
  // means the whole table: 15 rows that fit on page 1 were sent to page 2,
  // leaving the header alone on the first. Every gap is the leading space of
  // the block below it: this one's top margin is the gap under the parties,
  // and the gap under the table is the totals block's (pagination.test.ts).
  return (
    <View style={{ marginTop: space.xl }}>
      <View
        style={{
          flexDirection: "row",
          columnGap: space.md,
          paddingVertical: padY.head,
          ...hairlineTop,
          ...hairlineBottom,
        }}
      >
        <View style={{ flex: 1 }}>
          <PdfMicro>{t(lang, "item")}</PdfMicro>
        </View>
        <View style={{ width: num.qty }}>
          <PdfMicro style={{ textAlign: "right" }}>{t(lang, "qty")}</PdfMicro>
        </View>
        <View style={{ width: num.price }}>
          <PdfMicro style={{ textAlign: "right" }}>{t(lang, "unitPrice")}</PdfMicro>
        </View>
        {showTax ? (
          <View style={{ width: num.tax }}>
            <PdfMicro style={{ textAlign: "right" }}>{t(lang, "taxPct")}</PdfMicro>
          </View>
        ) : null}
        <View style={{ width: num.amount }}>
          <PdfMicro style={{ textAlign: "right" }}>{t(lang, "amount")}</PdfMicro>
        </View>
      </View>

      {invoice.items.map((item) => (
        <View
          key={item.id}
          wrap={false}
          style={{
            flexDirection: "row",
            columnGap: space.md,
            paddingVertical: padY.row,
            alignItems: "flex-start",
            ...hairlineBottom,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: font.size.body, fontWeight: 500 }}>
              {item.title}
              {citedLetters(item.annexRefs, invoice.annexes).map((letter) => (
                <Text
                  key={letter}
                  style={{ fontSize: font.size.micro, color: color.muted, verticalAlign: "super" }}
                >
                  {` [${letter}]`}
                </Text>
              ))}
            </Text>
            {item.description ? (
              <Text style={{ fontSize: font.size.small, color: color.muted, marginTop: 1 }}>
                {item.description}
              </Text>
            ) : null}
          </View>
          <Text style={{ width: num.qty, fontSize: font.size.body, textAlign: "right" }}>
            {String(item.qty)}
          </Text>
          <Text style={{ width: num.price, fontSize: font.size.body, textAlign: "right" }}>
            {formatMoneyPlain(item.unitPrice, currency)}
          </Text>
          {showTax ? (
            <Text style={{ width: num.tax, fontSize: font.size.body, textAlign: "right" }}>
              {item.taxPct ? `${item.taxPct}%` : "—"}
            </Text>
          ) : null}
          <Text style={{ width: num.amount, fontSize: font.size.body, textAlign: "right" }}>
            {formatMoney(lineAmount(item, currency), currency)}
          </Text>
        </View>
      ))}
    </View>
  );
}
