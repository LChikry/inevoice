import { formatMoney, t } from "@invoice-maker/core";
import { color, font, space } from "../tokens";
import type { EditorApi } from "./api";
import { AddAffordance, MoneyField, NumField } from "./fields";
import { hairline } from "./micro";

/** totals/A — right-aligned: Subtotal, [Discount], [Tax], Balance Due, [Paid]. */
export function TotalsA({ api }: { api: EditorApi }) {
  const { invoice, totals, locked, showTax } = api;
  const lang = invoice.language;
  const currency = invoice.currency;
  const discount = invoice.discount;

  const row = (label: React.ReactNode, value: React.ReactNode, opts?: { big?: boolean }) => (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "baseline",
        gap: `${space.lg}pt`,
        padding: opts?.big ? "6pt 0" : "3pt 0",
        fontSize: opts?.big ? `${font.size.balance}pt` : `${font.size.body}pt`,
        fontWeight: opts?.big ? 700 : 400,
      }}
    >
      <div>{label}</div>
      <div style={{ fontVariantNumeric: "tabular-nums", textAlign: "right" }}>{value}</div>
    </div>
  );

  return (
    // Leads with the gap under the items table; the gap above the footer is
    // the footer's own. Mirrors the react-pdf implementation, where a trailing
    // margin makes a block jump to the next page.
    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: `${space.lg}pt` }}>
      <div style={{ minWidth: "200pt" }}>
        {row(t(lang, "subtotal"), formatMoney(totals.subtotal, currency))}

        {discount &&
          row(
            <span style={{ display: "inline-flex", alignItems: "baseline", gap: "3pt" }}>
              {t(lang, "discount")}
              {discount.kind === "pct" ? (
                <span style={{ color: color.muted }}>
                  (
                  <NumField
                    value={discount.value}
                    min={0}
                    max={100}
                    disabled={locked}
                    style={{ width: "2.2em", textAlign: "right" }}
                    onCommit={(v) =>
                      api.patch({ discount: { kind: "pct", value: v ?? 0 } })
                    }
                  />
                  %)
                </span>
              ) : (
                <span style={{ color: color.muted }}>
                  (
                  <MoneyField
                    value={discount.value}
                    currency={currency}
                    min={0}
                    disabled={locked}
                    style={{ width: "4em" }}
                    onCommit={(v) =>
                      api.patch({ discount: { kind: "fixed", value: v ?? 0 } })
                    }
                  />
                  )
                </span>
              )}
              {!locked && (
                <button
                  type="button"
                  className="inv-row-delete"
                  style={{ position: "static", opacity: 1, transform: "none" }}
                  title="Remove discount"
                  onClick={() => api.patch({ discount: undefined })}
                >
                  ×
                </button>
              )}
            </span>,
            `−${formatMoney(totals.discountAmt, currency)}`,
          )}

        {showTax && row(t(lang, "tax"), formatMoney(totals.taxAmt, currency))}

        <div style={{ borderTop: `1pt solid ${color.ink}`, marginTop: "4pt" }}>
          {row(t(lang, "balanceDue"), formatMoney(totals.balanceDue, currency), { big: true })}
        </div>

        {invoice.paid !== undefined &&
          row(
            <span style={{ display: "inline-flex", alignItems: "baseline", gap: "3pt", color: color.muted }}>
              {t(lang, "paid")}
              {!locked && (
                <button
                  type="button"
                  className="inv-row-delete"
                  style={{ position: "static", opacity: 1, transform: "none" }}
                  title="Remove paid"
                  onClick={() => api.patch({ paid: undefined })}
                >
                  ×
                </button>
              )}
            </span>,
            <span style={{ color: color.muted }}>
              <MoneyField
                value={invoice.paid}
                currency={currency}
                min={0}
                disabled={locked}
                onCommit={(paid) => api.patch({ paid: paid ?? 0 })}
              />
            </span>,
          )}

        <div style={{ display: "flex", gap: "4pt", justifyContent: "flex-end", marginTop: "6pt" }}>
          {!discount && (
            <AddAffordance
              label="discount"
              hidden={locked}
              onClick={() => api.patch({ discount: { kind: "pct", value: 10 } })}
            />
          )}
          {discount && !locked && (
            <AddAffordance
              label={discount.kind === "pct" ? "fixed discount" : "% discount"}
              onClick={() =>
                api.patch({
                  discount:
                    discount.kind === "pct"
                      ? { kind: "fixed", value: 0 }
                      : { kind: "pct", value: 10 },
                })
              }
            />
          )}
          {!showTax && (
            <AddAffordance label="tax" hidden={locked} onClick={() => api.setShowTax(true)} />
          )}
          {invoice.paid === undefined && (
            <AddAffordance label="paid" hidden={locked} onClick={() => api.patch({ paid: 0 })} />
          )}
        </div>
      </div>
    </div>
  );
}
