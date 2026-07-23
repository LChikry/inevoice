import { Text, View } from "@react-pdf/renderer";
import { t, type BankDetails, type LabelKey } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import { PdfMicro, hairlineTop, type PdfCtx } from "./common";

const BANK_FIELDS: Array<{ key: keyof BankDetails; labelKey: LabelKey }> = [
  { key: "accountName", labelKey: "accountName" },
  { key: "bankName", labelKey: "bankName" },
  { key: "iban", labelKey: "iban" },
  { key: "rib", labelKey: "rib" },
  { key: "swift", labelKey: "swift" },
  { key: "accountNumber", labelKey: "accountNumber" },
];

/** footer/A — thank-you line, payment block, extra note. Sits at the page bottom. */
export function PdfFooterA({ ctx }: { ctx: PdfCtx }) {
  const { invoice } = ctx;
  const lang = invoice.language;
  const bank = invoice.footer.bank ?? {};
  const bankEntries = BANK_FIELDS.filter(({ key }) => bank[key]);
  const hasPayment = bankEntries.length > 0;

  return (
    <View wrap={false} style={{ marginTop: "auto" }}>
      {invoice.footer.note ? (
        <Text style={{ fontSize: font.size.body, marginBottom: space.md }}>
          {invoice.footer.note}
        </Text>
      ) : null}

      {hasPayment ? (
        <View style={{ paddingTop: space.sm, ...hairlineTop }}>
          <PdfMicro style={{ marginBottom: 6 }}>{t(lang, "paymentInfo")}</PdfMicro>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            {bankEntries.map(({ key, labelKey }) => (
              <View key={key} style={{ width: "31%" }}>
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
                <Text style={{ fontWeight: 600, color: color.ink }}>{a.letter}</Text>
                {` ${a.title || a.fileName}`}
              </Text>
            ))}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
