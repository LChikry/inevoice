import { annexLetter, BANK_FIELDS, t } from "@invoice-maker/core";
import { bankGrid, color, font, space } from "../tokens";
import type { EditorApi } from "./api";
import { AddAffordance, AreaField, TextField } from "./fields";
import { Micro, hairline } from "./micro";

/** footer/A — payment block (label column + bank fields), thank-you line, annex index. */
export function FooterA({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const lang = invoice.language;
  const bank = invoice.footer.bank ?? {};
  const unset = BANK_FIELDS.filter(({ key }) => bank[key] === undefined);

  // `note` is a three-state field:
  //   undefined → the localized default          "" → suppressed
  //   anything else → the user's own text
  // `""` is not "empty": normalising it to undefined would silently bring the
  // line back for everyone who removed it.
  // Shown as real text rather than a ghost placeholder, because a placeholder
  // reads as "nothing here" while the PDF prints it.
  const note = invoice.footer.note;
  const suppressed = note === "";

  return (
    <div style={{ marginTop: "auto", paddingTop: `${space.xl}pt` }}>
      <div style={{ fontSize: `${font.size.body}pt`, marginBottom: `${space.md}pt` }}>
        {suppressed ? (
          <AddAffordance
            label="thank-you line"
            hidden={locked}
            onClick={() => api.patchFooter({ note: undefined })}
          />
        ) : (
          <div style={{ display: "flex", alignItems: "baseline", gap: "4pt" }}>
            <TextField
              value={note ?? t(lang, "thankYou")}
              disabled={locked}
              style={{ flex: 1 }}
              // Clearing the text restores the default; the × removes the line.
              onCommit={(v) => api.patchFooter({ note: v })}
            />
            {!locked && (
              <button
                type="button"
                className="inv-note-remove"
                title="Remove the thank-you line"
                onClick={() => api.patchFooter({ note: "" })}
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>

      <div style={{ borderTop: hairline, paddingTop: `${space.sm}pt` }}>
        <Micro style={{ marginBottom: "6pt" }}>{t(lang, "paymentInfo")}</Micro>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${bankGrid.columns}, 1fr)`,
            gap: `${bankGrid.rowGap}pt ${bankGrid.columnGap}pt`,
          }}
        >
          {BANK_FIELDS.map(({ key, labelKey }) =>
            bank[key] === undefined ? null : (
              <div key={key}>
                <div style={{ fontSize: `${font.size.small}pt`, color: color.muted }}>
                  {t(lang, labelKey)}
                </div>
                <div style={{ fontSize: `${font.size.small}pt`, fontWeight: 500 }}>
                  <TextField
                    value={bank[key]}
                    placeholder="—"
                    disabled={locked}
                    style={{ width: "100%" }}
                    onCommit={(v) => api.patchBank({ [key]: v })}
                  />
                </div>
              </div>
            ),
          )}
        </div>
        {unset.length > 0 && (
          <div style={{ display: "flex", gap: "4pt", marginTop: "6pt", flexWrap: "wrap" }}>
            {unset.map(({ key, labelKey }) => (
              <AddAffordance
                key={key}
                label={t("en", labelKey)}
                hidden={locked}
                onClick={() => api.patchBank({ [key]: "" })}
              />
            ))}
          </div>
        )}
      </div>

      {(invoice.footer.extra !== undefined || !locked) && (
        <div style={{ marginTop: `${space.md}pt`, fontSize: `${font.size.small}pt`, color: color.muted }}>
          <AreaField
            value={invoice.footer.extra}
            placeholder="Additional note (payment deadline, late fees, …)"
            disabled={locked}
            onCommit={(extra) => api.patchFooter({ extra })}
          />
        </div>
      )}

      {invoice.annexes.length > 0 && (
        <div style={{ marginTop: `${space.md}pt`, paddingTop: `${space.sm}pt`, borderTop: hairline }}>
          <Micro style={{ marginBottom: "4pt" }}>{t(lang, "annexes")}</Micro>
          <div style={{ fontSize: `${font.size.small}pt`, color: color.muted, lineHeight: 1.5 }}>
            {invoice.annexes.map((a, i) => (
              <span key={a.id} style={{ marginRight: `${space.md}pt`, whiteSpace: "nowrap" }}>
                <span style={{ fontWeight: 600, color: color.ink }}>{annexLetter(i)}</span>{" "}
                {a.title || a.fileName}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
