import { t, termsPresetLabel, type Party, type TermsPreset } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import type { EditorApi } from "./api";
import { ClientLink } from "./ClientLink";
import { AddAffordance, AreaField, DateField, TextField } from "./fields";
import { Micro, hairline } from "./micro";

const PRESETS: TermsPreset[] = ["receipt", "net15", "net30", "net45"];

const OPTIONAL: Array<{ key: keyof Party; label: string }> = [
  { key: "email", label: "email" },
  { key: "phone", label: "phone" },
  { key: "address", label: "address" },
  { key: "website", label: "website" },
];

function PartyCol({
  api,
  which,
  label,
}: {
  api: EditorApi;
  which: "from" | "billTo";
  label: string;
}) {
  const party = api.invoice[which];
  const { locked } = api;
  const unset = OPTIONAL.filter(({ key }) => party[key] === undefined);
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "6pt", marginBottom: "6pt" }}>
        <Micro>{label}</Micro>
        {which === "billTo" && <ClientLink api={api} />}
      </div>
      <div style={{ fontSize: `${font.size.body}pt`, fontWeight: 600, marginBottom: "2pt" }}>
        <TextField
          value={party.name}
          placeholder={which === "billTo" ? "Client name" : "Your name"}
          disabled={locked}
          onCommit={(name) => api.patchParty(which, { name })}
        />
      </div>
      {OPTIONAL.map(({ key }) =>
        party[key] === undefined ? null : (
          <div key={key} style={{ fontSize: `${font.size.small}pt`, color: color.muted, marginBottom: "1pt" }}>
            {key === "address" ? (
              <AreaField value={party[key]} placeholder="Address" disabled={locked} onCommit={(v) => api.patchParty(which, { [key]: v })} />
            ) : (
              <TextField value={party[key]} placeholder={key} disabled={locked} onCommit={(v) => api.patchParty(which, { [key]: v })} />
            )}
          </div>
        ),
      )}
      {unset.length > 0 && (
        <div style={{ display: "flex", gap: "4pt", marginTop: "4pt", flexWrap: "wrap" }}>
          {unset.map(({ key, label: l }) => (
            <AddAffordance key={key} label={l} hidden={locked} onClick={() => api.patchParty(which, { [key]: "" })} />
          ))}
        </div>
      )}
    </div>
  );
}

/** parties/B — Details (dates/terms) | FROM | BILL TO in three columns. */
export function PartiesB({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const lang = invoice.language;

  return (
    <div
      style={{
        display: "flex",
        gap: `${space.lg}pt`,
        paddingTop: `${space.md}pt`,
        borderTop: hairline,
        // The gap above is this block's own, as in the react-pdf variant.
        marginTop: `${space.xl}pt`,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <Micro style={{ marginBottom: "6pt" }}>{t(lang, "issueDate")}</Micro>
        <div style={{ fontSize: `${font.size.body}pt`, marginBottom: `${space.sm}pt` }}>
          <DateField required value={invoice.issueDate} lang={lang} disabled={locked} onCommit={(issueDate) => api.patch({ issueDate })} />
        </div>
        <Micro style={{ marginBottom: "6pt" }}>{t(lang, "dueDate")}</Micro>
        <div style={{ fontSize: `${font.size.body}pt`, marginBottom: `${space.sm}pt` }}>
          <DateField value={invoice.dueDate} lang={lang} placeholder="—" disabled={locked} onCommit={(dueDate) => api.patch({ dueDate })} />
        </div>
        <Micro style={{ marginBottom: "4pt" }}>{t(lang, "terms")}</Micro>
        <select
          className="inv-field"
          style={{ color: invoice.terms ? color.ink : color.faint, fontSize: `${font.size.body}pt` }}
          disabled={locked}
          value={invoice.terms?.preset ?? (invoice.terms?.text !== undefined ? "custom" : "")}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "") api.setTerms(undefined);
            else if (v === "custom") api.setTerms({ text: "" });
            else api.setTerms({ preset: v as TermsPreset });
          }}
        >
          <option value="">—</option>
          {PRESETS.map((p) => (
            <option key={p} value={p}>
              {termsPresetLabel(lang, p)}
            </option>
          ))}
          <option value="custom">…</option>
        </select>
      </div>

      <PartyCol api={api} which="from" label={t(lang, "from")} />
      <PartyCol api={api} which="billTo" label={t(lang, "billTo")} />
    </div>
  );
}
