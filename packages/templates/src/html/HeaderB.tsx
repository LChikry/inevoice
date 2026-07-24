import { t, type Party } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import type { EditorApi } from "./api";
import { AddAffordance, AreaField, TextField } from "./fields";

const SENDER_FIELDS: Array<{ key: keyof Party; label: string }> = [
  { key: "address", label: "address" },
  { key: "email", label: "email" },
  { key: "phone", label: "phone" },
  { key: "website", label: "website" },
];

/** header/B — sender identity top-left; "Invoice" + number stacked top-right. */
export function HeaderB({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const lang = invoice.language;
  const from = invoice.from;
  const unset = SENDER_FIELDS.filter(({ key }) => from[key] === undefined);

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: `${space.xl}pt`,
        marginBottom: `${space.xl}pt`,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: `${font.size.heading}pt`, fontWeight: 700, marginBottom: "3pt" }}>
          <TextField
            value={from.name}
            placeholder="Your name / business"
            disabled={locked}
            onCommit={(name) => api.patchParty("from", { name })}
          />
        </div>
        {SENDER_FIELDS.map(({ key }) =>
          from[key] === undefined ? null : (
            <div key={key} style={{ fontSize: `${font.size.small}pt`, color: color.muted, marginBottom: "1pt" }}>
              {key === "address" ? (
                <AreaField
                  value={from[key]}
                  placeholder="Address"
                  disabled={locked}
                  onCommit={(v) => api.patchParty("from", { [key]: v })}
                />
              ) : (
                <TextField
                  value={from[key]}
                  placeholder={key}
                  disabled={locked}
                  onCommit={(v) => api.patchParty("from", { [key]: v })}
                />
              )}
            </div>
          ),
        )}
        {unset.length > 0 && (
          <div style={{ display: "flex", gap: "4pt", marginTop: "4pt", flexWrap: "wrap" }}>
            {unset.map(({ key, label }) => (
              <AddAffordance
                key={key}
                label={label}
                hidden={locked}
                onClick={() => api.patchParty("from", { [key]: "" })}
              />
            ))}
          </div>
        )}
      </div>

      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: `${font.size.title}pt`, fontWeight: 700, letterSpacing: "-0.5pt", lineHeight: 1 }}>
          {t(lang, "invoice")}
        </div>
        <div style={{ fontSize: `${font.size.heading}pt`, fontWeight: 600, marginTop: "2pt" }}>
          <TextField
            value={invoice.number}
            placeholder="MMC-001"
            disabled={locked}
            style={{ textAlign: "right" }}
            onCommit={(number) => api.patch({ number })}
          />
        </div>
      </div>
    </div>
  );
}
