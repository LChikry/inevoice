import { Text, View } from "@react-pdf/renderer";
import { t } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import type { PdfCtx } from "./common";

/** header/B — sender identity top-left; "Invoice" + number stacked top-right. */
export function PdfHeaderB({ ctx }: { ctx: PdfCtx }) {
  const { invoice } = ctx;
  const lang = invoice.language;
  const from = invoice.from;
  const lines = [from.address, from.email, from.phone, from.website].filter(
    (v): v is string => Boolean(v),
  );

  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: space.xl,
        marginBottom: space.xl,
      }}
    >
      <View style={{ flex: 1 }}>
        {from.name ? (
          <Text style={{ fontSize: font.size.heading, fontWeight: 700, marginBottom: 3 }}>
            {from.name}
          </Text>
        ) : null}
        {lines.map((line, i) => (
          <Text key={i} style={{ fontSize: font.size.small, color: color.muted, marginBottom: 1 }}>
            {line}
          </Text>
        ))}
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={{ fontSize: font.size.title, fontWeight: 700, letterSpacing: -0.5 }}>
          {t(lang, "invoice")}
        </Text>
        {invoice.number ? (
          <Text style={{ fontSize: font.size.heading, fontWeight: 600, marginTop: 2 }}>
            {invoice.number}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
