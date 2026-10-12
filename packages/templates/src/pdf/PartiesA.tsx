import { Text, View } from "@react-pdf/renderer";
import { t, type Party } from "@invoice-maker/core";
import { font, space } from "../tokens";
import { PdfMicro, hairlineTop, type PdfCtx } from "./common";

function PartyBlock({ party, label }: { party: Party; label: string }) {
  const lines = [party.email, party.phone, party.address, party.website].filter(
    (v): v is string => Boolean(v),
  );
  return (
    <View style={{ flex: 1 }}>
      <PdfMicro style={{ marginBottom: 6 }}>{label}</PdfMicro>
      {party.name ? (
        <Text style={{ fontSize: font.size.body, fontWeight: 600, marginBottom: 3 }}>
          {party.name}
        </Text>
      ) : null}
      {lines.map((line, i) => (
        <Text key={i} style={{ fontSize: font.size.body, marginBottom: 2 }}>
          {line}
        </Text>
      ))}
    </View>
  );
}

/** parties/A — BILL TO left, FROM right. */
export function PdfPartiesA({ ctx }: { ctx: PdfCtx }) {
  const { invoice } = ctx;
  const lang = invoice.language;
  return (
    <View
      style={{
        flexDirection: "row",
        gap: space.xl,
        // The gap above is this block's own; no block carries a bottom margin
        // (README invariant 11).
        marginTop: space.xl,
        paddingTop: space.md,
        ...hairlineTop,
      }}
    >
      <PartyBlock party={invoice.billTo} label={t(lang, "billTo")} />
      <PartyBlock party={invoice.from} label={t(lang, "from")} />
    </View>
  );
}
