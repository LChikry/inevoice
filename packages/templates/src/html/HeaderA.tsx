import { t, termsPresetLabel, type TermsPreset } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import type { EditorApi } from "./api";
import { DateField, TextField } from "./fields";
import { Micro } from "./micro";

const PRESETS: TermsPreset[] = ["receipt", "net15", "net30", "net45"];

/** header/A — "Invoice" top-left; Number / Issue / Due / Terms block top-right. */
export function HeaderA({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const lang = invoice.language;

  const detailRow = (label: string, control: React.ReactNode) => (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "baseline",
        gap: `${space.md}pt`,
        marginBottom: "3pt",
      }}
    >
      <Micro>{label}</Micro>
      <div style={{ textAlign: "right", fontSize: `${font.size.body}pt` }}>{control}</div>
    </div>
  );

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        marginBottom: `${space.xl}pt`,
      }}
    >
      <div style={{ fontSize: `${font.size.title}pt`, fontWeight: 600, letterSpacing: "-0.5pt" }}>
        {t(lang, "invoice")}
      </div>

      <div style={{ minWidth: "180pt", paddingTop: "6pt" }}>
        {detailRow(
          t(lang, "number"),
          <TextField
            value={invoice.number}
            placeholder="MMC-001"
            disabled={locked}
            style={{ textAlign: "right", fontWeight: 600 }}
            onCommit={(number) => api.patch({ number })}
          />,
        )}
        {detailRow(
          t(lang, "issueDate"),
          <DateField
            value={invoice.issueDate}
            lang={lang}
            placeholder="17 April 2026"
            disabled={locked}
            style={{ textAlign: "right" }}
            onCommit={(issueDate) => api.patch({ issueDate })}
          />,
        )}
        {detailRow(
          t(lang, "dueDate"),
          <DateField
            value={invoice.dueDate}
            lang={lang}
            placeholder="—"
            disabled={locked}
            style={{ textAlign: "right" }}
            onCommit={(dueDate) => api.patch({ dueDate })}
          />,
        )}
        {detailRow(
          t(lang, "terms"),
          <select
            className="inv-field"
            style={{ textAlign: "right", color: invoice.terms ? color.ink : color.faint }}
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
          </select>,
        )}
        {invoice.terms !== undefined && invoice.terms.preset === undefined && (
          <div style={{ textAlign: "right", fontSize: `${font.size.small}pt` }}>
            <TextField
              value={invoice.terms.text}
              placeholder="e.g. 50% upfront"
              disabled={locked}
              style={{ textAlign: "right" }}
              onCommit={(text) => api.setTerms({ text: text ?? "" })}
            />
          </div>
        )}
      </div>
    </div>
  );
}
