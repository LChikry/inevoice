import { Text, View } from "@react-pdf/renderer";
import { annexLetter, BANK_FIELDS, t } from "@invoice-maker/core";
import { bankGrid, color, font, space } from "../tokens";
import { PdfMicro, hairlineTop, type PdfCtx } from "./common";

/** footer/A — thank-you line, payment block, extra note. Sits at the page bottom. */
export function PdfFooterA({ ctx }: { ctx: PdfCtx }) {
  const { invoice } = ctx;
  const lang = invoice.language;
  const bank = invoice.footer.bank ?? {};
  const bankEntries = BANK_FIELDS.filter(({ key }) => bank[key]);
  const hasPayment = bankEntries.length > 0;

  // Three-state (ADR-0007): undefined → the localized default, "" → the user
  // removed it, anything else → their own text. The default never used to
  // reach the PDF at all — it was only ever an editor placeholder (F13).
  const note = invoice.footer.note ?? t(lang, "thankYou");
  const hasAnnexes = invoice.annexes.length > 0;

  // Nothing to print: emit no block at all. An empty block would still carry
  // the gap below, and a gap that does not fit gets a page to itself.
  if (!note && !hasPayment && !invoice.footer.extra && !hasAnnexes) return null;

  // The minimum gap above the footer is padding *inside* this unbreakable
  // block, not a margin under the totals: react-pdf moves a block whose bottom
  // margin does not fit, so a margin there would drag the totals along.
  return (
    <View wrap={false} style={{ marginTop: "auto", paddingTop: space.xl }}>
      {note ? (
        <Text style={{ fontSize: font.size.body, marginBottom: space.md }}>{note}</Text>
      ) : null}

      {hasPayment ? (
        <View style={{ paddingTop: space.sm, ...hairlineTop }}>
          <PdfMicro style={{ marginBottom: 6 }}>{t(lang, "paymentInfo")}</PdfMicro>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              rowGap: bankGrid.rowGap,
              columnGap: bankGrid.columnGap,
            }}
          >
            {bankEntries.map(({ key, labelKey }) => (
              // react-pdf has no grid; the width is derived in tokens from the
              // content width and gap so the column count matches the HTML.
              <View key={key} style={{ width: bankGrid.columnWidth }}>
                <Text style={{ fontSize: font.size.small, color: color.muted }}>
                  {t(lang, labelKey)}
                </Text>
                <Text style={{ fontSize: font.size.small, fontWeight: 500 }}>{bank[key]}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {invoice.footer.extra ? (
        <Text style={{ marginTop: space.md, fontSize: font.size.small, color: color.muted }}>
          {invoice.footer.extra}
        </Text>
      ) : null}

      {hasAnnexes ? (
        <View style={{ marginTop: space.md, paddingTop: space.sm, ...hairlineTop }}>
          <PdfMicro style={{ marginBottom: 4 }}>{t(lang, "annexes")}</PdfMicro>
          <Text style={{ fontSize: font.size.small, color: color.muted, lineHeight: 1.5 }}>
            {invoice.annexes.map((a, i) => (
              <Text key={a.id}>
                {i > 0 ? "    " : ""}
                <Text style={{ fontWeight: 600, color: color.ink }}>{annexLetter(i)}</Text>
                {` ${a.title || a.fileName}`}
              </Text>
            ))}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
