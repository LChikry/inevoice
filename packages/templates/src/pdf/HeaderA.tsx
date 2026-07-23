import { Text, View } from "@react-pdf/renderer";
import { formatDate, t, termsPresetLabel } from "@invoice-maker/core";
import { font, space } from "../tokens";
import { PdfMicro, type PdfCtx } from "./common";

/** header/A — "Invoice" top-left; Number / Issue / Due / Terms block top-right. */
export function PdfHeaderA({ ctx }: { ctx: PdfCtx }) {
  const { invoice } = ctx;
  const lang = invoice.language;

  const termsText = invoice.terms?.preset
    ? termsPresetLabel(lang, invoice.terms.preset)
    : invoice.terms?.text;

  const rows: Array<[string, string]> = [];
  if (invoice.number) rows.push([t(lang, "number"), invoice.number]);
  if (invoice.issueDate) rows.push([t(lang, "issueDate"), formatDate(invoice.issueDate, lang)]);
  if (invoice.dueDate) rows.push([t(lang, "dueDate"), formatDate(invoice.dueDate, lang)]);
  if (termsText) rows.push([t(lang, "terms"), termsText]);

  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        marginBottom: space.xl,
      }}
    >
      <Text style={{ fontSize: font.size.title, fontWeight: 600, letterSpacing: -0.5 }}>
        {t(lang, "invoice")}
      </Text>
      <View style={{ minWidth: 180, paddingTop: 6 }}>
        {rows.map(([label, value], i) => (
          <View
            key={label}
            style={{
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "flex-end",
              marginBottom: 3,
            }}
          >
            <PdfMicro>{label}</PdfMicro>
            <Text style={{ fontSize: font.size.body, fontWeight: i === 0 ? 600 : 400 }}>
              {value}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
