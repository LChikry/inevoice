import { t, type BankDetails } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import type { EditorApi } from "./api";
import { AddAffordance, AreaField, TextField } from "./fields";
import { Micro, hairline } from "./micro";

const BANK_FIELDS: Array<{ key: keyof BankDetails; labelKey: "accountName" | "bankName" | "iban" | "rib" | "swift" | "accountNumber" }> = [
  { key: "accountName", labelKey: "accountName" },
  { key: "bankName", labelKey: "bankName" },
  { key: "iban", labelKey: "iban" },
  { key: "rib", labelKey: "rib" },
  { key: "swift", labelKey: "swift" },
  { key: "accountNumber", labelKey: "accountNumber" },
];

/** footer/A — payment block (label column + bank fields), thank-you line, annex index. */
export function FooterA({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const lang = invoice.language;
  const bank = invoice.footer.bank ?? {};
  const unset = BANK_FIELDS.filter(({ key }) => bank[key] === undefined);

  return (
    <div style={{ marginTop: "auto" }}>
      <div style={{ fontSize: `${font.size.body}pt`, marginBottom: `${space.md}pt` }}>
        <TextField
          value={invoice.footer.note}
          placeholder={t(lang, "thankYou")}
          disabled={locked}
          style={{ width: "100%" }}
          onCommit={(note) => api.patchFooter({ note })}
        />
      </div>

      <div style={{ borderTop: hairline, paddingTop: `${space.sm}pt` }}>
        <Micro style={{ marginBottom: "6pt" }}>{t(lang, "paymentInfo")}</Micro>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: `${space.sm}pt ${space.lg}pt`,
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

      {invoice.attachments.length > 0 && (
        <div style={{ marginTop: `${space.md}pt`, paddingTop: `${space.sm}pt`, borderTop: hairline }}>
          <Micro style={{ marginBottom: "4pt" }}>{t(lang, "annexes")}</Micro>
          <div style={{ fontSize: `${font.size.small}pt`, color: color.muted, lineHeight: 1.5 }}>
            {invoice.attachments.map((a) => (
              <span key={a.id} style={{ marginRight: `${space.md}pt`, whiteSpace: "nowrap" }}>
                <span style={{ fontWeight: 600, color: color.ink }}>{a.letter}</span>{" "}
                {a.title || a.fileName}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
