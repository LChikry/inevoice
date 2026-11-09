import { COLUMN_TYPES, computedCells, parseFormula, type ColumnDefinition, type ColumnType, type CurrencyCode, type Document } from "@inevoice/core";
import type { FieldTarget } from "@inevoice/document";
import type { DocumentEdit } from "@inevoice/engine";
import { useEffect, useRef, useState } from "react";
import { useCommand } from "../engine";
import { TextInput } from "../fields";
import { codec } from "../page/codec";

const TYPE_LABELS: Record<ColumnType, string> = {
  number: "Number",
  money: "Money",
  percent: "Percentage",
  text: "Text",
  date: "Date",
  duration: "Duration (h:mm)",
};

type Changes = Extract<DocumentEdit, { op: "editColumn" }>["changes"];

/**
 * **The document's custom columns** (task SV2), edited beside the Sheet
 * view: add, name, type, formula, the line field a formula sets, whether
 * the page prints the column, remove. Every control is a command as it
 * changes — names and formulas keystroke by keystroke, one undo step each
 * — so nothing typed waits for a "Save", and Ctrl/Cmd+Z takes any of it
 * back (removing a column included: it asks nothing, it can be undone).
 */
export function ColumnsPanel({ documentId, doc, onStatus }: { documentId: string; doc: Pick<Document, "columns" | "lines" | "currency">; onStatus: (text: string) => void }) {
  const run = useCommand();
  const [focusNew, setFocusNew] = useState<string | undefined>();
  const addRef = useRef<HTMLButtonElement>(null);
  // Names given by "Add column" and not yet seen back: two quick clicks never pick the same one.
  const pendingNames = useRef(new Set<string>());
  const send = (edit: DocumentEdit) => run({ type: "editDocument", id: documentId, edit });
  const change = (column: ColumnDefinition, changes: Changes) => send({ op: "editColumn", columnId: column.id, changes });

  const add = () => {
    const id = crypto.randomUUID();
    const taken = new Set([...doc.columns.map((c) => c.name.trim().toLowerCase()), ...pendingNames.current]);
    let n = doc.columns.length + 1;
    while (taken.has(`column ${n}`)) n++;
    const name = `Column ${n}`;
    pendingNames.current.add(name.toLowerCase());
    void send({ op: "addColumn", column: { id, name, type: "number" } }).then((r) => {
      pendingNames.current.delete(name.toLowerCase());
      if (r.ok) setFocusNew(id);
    });
  };

  return (
    <section className="columns-panel" aria-label="Columns">
      <p className="columns-help">
        A formula uses other columns by name in brackets, and the line&rsquo;s <code>quantity</code>, <code>price</code>, <code>amount</code>, with{" "}
        <code>+ - * /</code>, <code>ROUND</code>, <code>MIN</code>, <code>MAX</code>, <code>IF</code>. A percentage counts as a fraction (20% is 0.2).
        Example: <code>[Hours] * [Rate]</code>.
      </p>
      {doc.columns.length === 0 ? <p className="columns-empty">No columns of your own yet — hours, a rate, a reference, a date.</p> : null}
      <ul className="columns-list">
        {doc.columns.map((c) => (
          <ColumnRow
            key={c.id}
            column={c}
            doc={doc}
            autoFocus={focusNew === c.id}
            onChange={(changes) => void change(c, changes)}
            onRemove={() => {
              // The row and its button go: focus moves to "Add column", never to nothing.
              addRef.current?.focus();
              void send({ op: "removeColumn", columnId: c.id }).then((r) => {
                if (r.ok) onStatus(`Removed the column “${c.name || "Untitled"}”. Ctrl/Cmd+Z brings it back with its cells.`);
              });
            }}
          />
        ))}
      </ul>
      <button ref={addRef} type="button" className="btn" onClick={add}>
        Add column
      </button>
    </section>
  );
}

function ColumnRow({
  column: c,
  doc,
  autoFocus,
  onChange,
  onRemove,
}: {
  column: ColumnDefinition;
  doc: Pick<Document, "columns" | "lines" | "currency">;
  autoFocus: boolean;
  onChange: (changes: Changes) => void;
  onRemove: () => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) nameRef.current?.select();
  }, [autoFocus]);
  const id = `col-${c.id}`;
  const [nameClash, setNameClash] = useState<string | undefined>();
  const [nameKey, setNameKey] = useState(0);
  const otherNames = new Set(doc.columns.filter((o) => o.id !== c.id).map((o) => o.name.trim().toLowerCase()));
  const computable = c.type !== "text" && c.type !== "date";
  const hint = formulaHint(c, doc);
  return (
    <li className="columns-row">
      <fieldset>
        <legend className="visually-hidden">{c.name || "Untitled column"}</legend>
        <label className="columns-field columns-name">
          <span>Name</span>
          <TextInput
            key={nameKey}
            ref={nameRef}
            value={c.name}
            maxLength={200}
            onValue={(name) => {
              const clash = otherNames.has(name.trim().toLowerCase()) && name.trim() !== "";
              setNameClash(clash ? name.trim() : undefined);
              // Formulas name columns, so a name another column has is not sent (the document would refuse it).
              if (!clash) onChange({ name });
            }}
            onBlur={() => {
              // Leaving a refused name: the field shows the stored one again.
              if (nameClash) setNameKey((k) => k + 1);
              setNameClash(undefined);
            }}
            placeholder="Untitled"
            aria-invalid={nameClash ? true : undefined}
            aria-describedby={nameClash ? `${id}-name` : undefined}
          />
        </label>
        <label className="columns-field">
          <span>Type</span>
          <select value={c.type} onChange={(e) => onChange({ type: e.target.value as ColumnType })}>
            {COLUMN_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="columns-field columns-formula">
          <span>Formula</span>
          <TextInput
            value={c.formula ?? ""}
            onValue={(formula) => onChange({ formula: formula.trim() === "" ? null : formula })}
            normalize={(t) => (t.trim() === "" ? "" : t)}
            disabled={!computable}
            placeholder={computable ? "None: typed in each cell" : "Text and dates are typed"}
            aria-describedby={hint ? `${id}-hint` : undefined}
            aria-invalid={hint?.error || undefined}
            maxLength={500}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label className="columns-field">
          <span>Sets</span>
          <select
            value={c.drives ?? ""}
            disabled={c.formula === undefined}
            title={c.formula === undefined ? "Only a column with a formula can set a line's quantity or price" : undefined}
            onChange={(e) => onChange({ drives: e.target.value === "" ? null : (e.target.value as "quantity" | "unitPrice") })}
          >
            <option value="">Nothing</option>
            <option value="quantity">Quantity</option>
            <option value="unitPrice">Unit price</option>
          </select>
        </label>
        <label className="columns-check">
          <input type="checkbox" checked={!c.hidden} onChange={(e) => onChange({ hidden: !e.target.checked })} />
          <span>On the page</span>
        </label>
        <button type="button" className="btn btn-quiet columns-remove" onClick={onRemove} aria-label={`Remove the column “${c.name || "Untitled"}”`}>
          Remove
        </button>
        {nameClash ? (
          <p id={`${id}-name`} className="columns-hint is-error" role="alert">
            Another column is called “{nameClash}”: formulas name columns, so this name is not kept. Choose another.
          </p>
        ) : null}
        <p id={`${id}-hint`} className={`columns-hint${hint?.error ? " is-error" : ""}`} aria-live="polite" hidden={!hint}>
          {hint?.text}
        </p>
      </fieldset>
    </li>
  );
}

/** What a formula gives on the first line, or why it cannot: shown as it is typed. */
function formulaHint(c: ColumnDefinition, doc: Pick<Document, "columns" | "lines" | "currency">): { text: string; error: boolean } | undefined {
  if (c.formula === undefined) return undefined;
  const parsed = parseFormula(c.formula);
  if (!parsed.ok) return { text: `${parsed.error} The formula cannot be read: ${parsed.detail}.`, error: true };
  const first = doc.lines[0];
  if (!first) return { text: "Computed on each line once there are lines.", error: false };
  const cell = computedCells(doc, first).get(c.id);
  if (!cell) return { text: "On line 1: blank — none of the cells it reads is filled in.", error: false };
  if (!cell.ok) return { text: `${cell.error.error} On line 1: ${cell.error.detail}.`, error: true };
  const shown = codec({ path: [], type: "custom", value: undefined, columnType: c.type } as FieldTarget, doc.currency as CurrencyCode).show(cell.value);
  return { text: `On line 1: ${shown}`, error: false };
}
