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

  return (
    <View wrap={false} style={{ marginTop: "auto" }}>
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

      {invoice.attachments.length > 0 ? (
        <View style={{ marginTop: space.md, paddingTop: space.sm, ...hairlineTop }}>
          <PdfMicro style={{ marginBottom: 4 }}>{t(lang, "annexes")}</PdfMicro>
          <Text style={{ fontSize: font.size.small, color: color.muted, lineHeight: 1.5 }}>
            {invoice.attachments.map((a, i) => (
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
