import { Text, View } from "@react-pdf/renderer";
import { formatDate, t, termsPresetLabel, type Party } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import { PdfMicro, hairlineTop, type PdfCtx } from "./common";

function PartyCol({ party, label }: { party: Party; label: string }) {
  const lines = [party.email, party.phone, party.address, party.website].filter(
    (v): v is string => Boolean(v),
  );
  return (
    <View style={{ flex: 1 }}>
      <PdfMicro style={{ marginBottom: 6 }}>{label}</PdfMicro>
      {party.name ? (
        <Text style={{ fontSize: font.size.body, fontWeight: 600, marginBottom: 2 }}>
          {party.name}
        </Text>
      ) : null}
      {lines.map((line, i) => (
        <Text key={i} style={{ fontSize: font.size.small, color: color.muted, marginBottom: 1 }}>
          {line}
        </Text>
      ))}
    </View>
  );
}

/** parties/B — Details (dates/terms) | FROM | BILL TO in three columns. */
export function PdfPartiesB({ ctx }: { ctx: PdfCtx }) {
  const { invoice } = ctx;
  const lang = invoice.language;

  const termsText = invoice.terms?.preset
    ? termsPresetLabel(lang, invoice.terms.preset)
    : invoice.terms?.text;

  return (
    <View
      style={{
        flexDirection: "row",
        gap: space.lg,
        // The gap above is this block's own; no block carries a bottom margin
        // (README invariant 11).
        marginTop: space.xl,
        paddingTop: space.md,
        ...hairlineTop,
      }}
    >
      <View style={{ flex: 1 }}>
        <PdfMicro style={{ marginBottom: 4 }}>{t(lang, "issueDate")}</PdfMicro>
        <Text style={{ fontSize: font.size.body, marginBottom: space.sm }}>
          {formatDate(invoice.issueDate, lang)}
        </Text>
        {invoice.dueDate ? (
          <>
            <PdfMicro style={{ marginBottom: 4 }}>{t(lang, "dueDate")}</PdfMicro>
            <Text style={{ fontSize: font.size.body, marginBottom: space.sm }}>
              {formatDate(invoice.dueDate, lang)}
            </Text>
          </>
        ) : null}
        {termsText ? (
          <>
            <PdfMicro style={{ marginBottom: 4 }}>{t(lang, "terms")}</PdfMicro>
            <Text style={{ fontSize: font.size.body, color: color.ink }}>{termsText}</Text>
          </>
        ) : null}
      </View>

      <PartyCol party={invoice.from} label={t(lang, "from")} />
      <PartyCol party={invoice.billTo} label={t(lang, "billTo")} />
    </View>
  );
}
