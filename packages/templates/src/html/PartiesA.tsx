import { t, type Party } from "@invoice-maker/core";
import { font, space } from "../tokens";
import type { EditorApi } from "./api";
import { ClientLink } from "./ClientLink";
import { AddAffordance, AreaField, TextField } from "./fields";
import { Micro, hairline } from "./micro";

const OPTIONAL_FIELDS: Array<{ key: keyof Party; label: string }> = [
  { key: "email", label: "email" },
  { key: "phone", label: "phone" },
  { key: "address", label: "address" },
  { key: "website", label: "website" },
];

function PartyBlock({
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
  const unset = OPTIONAL_FIELDS.filter(({ key }) => party[key] === undefined);

  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: `${space.sm}pt`,
          marginBottom: "6pt",
        }}
      >
        <Micro>{label}</Micro>
        {which === "billTo" && <ClientLink api={api} />}
      </div>
      <div style={{ fontSize: `${font.size.body}pt`, fontWeight: 600, marginBottom: "3pt" }}>
        <TextField
          value={party.name}
          placeholder={which === "billTo" ? "Client name" : "Your name"}
          disabled={locked}
          onCommit={(name) => api.patchParty(which, { name })}
        />
      </div>
      {OPTIONAL_FIELDS.map(({ key }) =>
        party[key] === undefined ? null : (
          <div key={key} style={{ fontSize: `${font.size.body}pt`, marginBottom: "2pt" }}>
            {key === "address" ? (
              <AreaField
                value={party[key]}
                placeholder="Address"
                disabled={locked}
                onCommit={(v) => api.patchParty(which, { [key]: v })}
              />
            ) : (
              <TextField
                value={party[key]}
                placeholder={key}
                disabled={locked}
                onCommit={(v) => api.patchParty(which, { [key]: v })}
              />
            )}
          </div>
        ),
      )}
      {unset.length > 0 && (
        <div style={{ display: "flex", gap: "4pt", marginTop: "4pt", flexWrap: "wrap" }}>
          {unset.map(({ key, label: fieldLabel }) => (
            <AddAffordance
              key={key}
              label={fieldLabel}
              hidden={locked}
              onClick={() => api.patchParty(which, { [key]: "" })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** parties/A — BILL TO left, FROM right. */
export function PartiesA({ api }: { api: EditorApi }) {
  const lang = api.invoice.language;
  return (
    <div
      style={{
        display: "flex",
        gap: `${space.xl}pt`,
        paddingTop: `${space.md}pt`,
        borderTop: hairline,
        // The gap above is this block's own, as in the react-pdf variant.
        marginTop: `${space.xl}pt`,
      }}
    >
      <PartyBlock api={api} which="billTo" label={t(lang, "billTo")} />
      <PartyBlock api={api} which="from" label={t(lang, "from")} />
    </div>
  );
}
