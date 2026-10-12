import { citedLetters, formatMoney, lineAmount, t } from "@invoice-maker/core";
import { color, font, itemsTable, space } from "../tokens";
import type { EditorApi } from "./api";
import { CitationPicker } from "./CitationPicker";
import { AddAffordance, AreaField, MoneyField, NumField, TextField } from "./fields";
import { Micro, hairline } from "./micro";

/** items/A — Item (title + gray description), Qty, Unit Price, [Tax %], Amount. */
export function ItemsA({ api }: { api: EditorApi }) {
  const { invoice, locked, showTax } = api;
  const lang = invoice.language;
  const currency = invoice.currency;

  // Column widths and row padding come from tokens so the react-pdf
  // implementation of items/A stays dimensionally identical (F9).
  const { col, padY } = itemsTable;
  const cols = showTax
    ? `1fr ${col.qty}pt ${col.price}pt ${col.tax}pt ${col.amount}pt`
    : `1fr ${col.qty}pt ${col.price}pt ${col.amount}pt`;

  const headCell = (label: string, align: "left" | "right" = "right") => (
    <Micro style={{ textAlign: align, padding: `${padY.head}pt 0` }}>{label}</Micro>
  );

  // Leads with the gap under the parties and has no bottom margin: the gap
  // below the table is the totals block's top margin, as in the react-pdf
  // implementation, where it has to be.
  return (
    <div style={{ marginTop: `${space.xl}pt` }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: cols,
          columnGap: `${space.md}pt`,
          borderTop: hairline,
          borderBottom: hairline,
        }}
      >
        {headCell(t(lang, "item"), "left")}
        {headCell(t(lang, "qty"))}
        {headCell(t(lang, "unitPrice"))}
        {showTax && headCell(t(lang, "taxPct"))}
        {headCell(t(lang, "amount"))}
      </div>

      {invoice.items.map((item) => (
        <div
          key={item.id}
          className="inv-item-row"
          style={{
            position: "relative",
            display: "grid",
            gridTemplateColumns: cols,
            columnGap: `${space.md}pt`,
            padding: `${padY.row}pt 0`,
            borderBottom: hairline,
            fontSize: `${font.size.body}pt`,
            alignItems: "start",
          }}
        >
          {!locked && (
            <button
              type="button"
              className="inv-row-delete"
              title="Remove item"
              onClick={() => api.removeItem(item.id)}
            >
              ×
            </button>
          )}
          <div>
            <div style={{ fontWeight: 500, display: "flex", alignItems: "baseline" }}>
              <TextField
                value={item.title}
                placeholder="Item title"
                disabled={locked}
                style={{ flex: "0 1 auto", minWidth: "4em", maxWidth: "100%" }}
                onCommit={(title) => api.patchItem(item.id, { title: title ?? "" })}
              />
              {citedLetters(item.annexRefs, invoice.annexes).map((letter) => (
                <sup
                  key={letter}
                  style={{ fontSize: "0.65em", color: color.muted, marginLeft: "1pt" }}
                >
                  [{letter}]
                </sup>
              ))}
              {invoice.annexes.length > 0 && !locked && (
                <CitationPicker api={api} itemId={item.id} />
              )}
            </div>
            {(item.description !== undefined || !locked) && (
              <div style={{ color: color.muted, fontSize: `${font.size.small}pt`, marginTop: "1pt" }}>
                <AreaField
                  value={item.description}
                  placeholder="Description"
                  disabled={locked}
                  onCommit={(description) => api.patchItem(item.id, { description })}
                />
              </div>
            )}
          </div>
          <NumField
            value={item.qty}
            min={0}
            disabled={locked}
            onCommit={(qty) => api.patchItem(item.id, { qty: qty ?? 1 })}
          />
          <MoneyField
            value={item.unitPrice}
            currency={currency}
            placeholder="0.00"
            disabled={locked}
            onCommit={(unitPrice) => api.patchItem(item.id, { unitPrice: unitPrice ?? 0 })}
          />
          {showTax && (
            <NumField
              value={item.taxPct === 0 ? undefined : item.taxPct}
              placeholder="0"
              min={0}
              max={100}
              disabled={locked}
              onCommit={(taxPct) => api.patchItem(item.id, { taxPct: taxPct ?? 0 })}
            />
          )}
          <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
            {formatMoney(lineAmount(item, currency), currency)}
          </div>
        </div>
      ))}

      <div style={{ paddingTop: `${space.sm}pt` }}>
        <AddAffordance label="item" hidden={locked} onClick={() => api.addItem()} />
      </div>
    </div>
  );
}
