import {
  formatDecimal,
  formatMoney,
  parseAmount,
  parseDecimal,
  type CurrencyCode,
  type DraftDocument,
  type Line,
} from "@inevoice/core/v3";
import type { DocumentSummary } from "@inevoice/engine";
import { useState } from "react";
import { useCommand, useQuery, useUndoShortcuts } from "../engine";
import { ParsedInput, TextArea, TextInput } from "../fields";

/**
 * The v3 app's first screen (task M4), behind `#/next` in development: the
 * least that shows the engine working — documents listed, a draft created,
 * its fields and lines edited, a client linked, everything undoable. The Page
 * view (PV1) replaces it.
 */
export function NextApp() {
  useUndoShortcuts();
  const library = useQuery({ type: "library" });
  const history = useQuery({ type: "history" });
  const run = useCommand();
  const [selected, setSelected] = useState<string | undefined>();

  if (!library) return <p className="nx-loading">Loading…</p>;
  const business = library.businesses[0];
  if (!business) return <CreateBusiness />;
  const docs = [...library.documents].sort((a, b) => b.changedAt - a.changedAt);
  const current = selected ?? docs[0]?.id;

  return (
    <div className="nx">
      <aside className="nx-side" aria-label="Documents">
        <header className="nx-side-head">
          <strong>{business.displayName ?? (business.legalName || "Your business")}</strong>
          <button
            type="button"
            className="nx-btn nx-btn-primary"
            onClick={async () => {
              const r = await run({ type: "createDraft", businessId: business.id });
              if (r.ok) setSelected(r.value as string);
            }}
          >
            New draft
          </button>
        </header>
        {docs.length === 0 ? (
          <p className="nx-empty">No documents yet. Start with “New draft”.</p>
        ) : (
          <ul className="nx-list">
            {docs.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className="nx-item"
                  aria-current={d.id === current ? "true" : undefined}
                  onClick={() => setSelected(d.id)}
                >
                  <DocLine summary={d} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="nx-history">
          <button type="button" className="nx-btn" disabled={!history?.canUndo} onClick={() => void run({ type: "undo" })}>
            Undo{history?.undoLabel ? ` ${history.undoLabel.toLowerCase()}` : ""}
          </button>
          <button type="button" className="nx-btn" disabled={!history?.canRedo} onClick={() => void run({ type: "redo" })}>
            Redo
          </button>
        </div>
      </aside>
      <main className="nx-main">{current ? <DocumentEditor key={current} id={current} /> : null}</main>
    </div>
  );
}

function DocLine({ summary: d }: { summary: DocumentSummary }) {
  return (
    <>
      <span className="nx-item-title">
        {d.number ?? (d.kind === "creditNote" ? "Credit note draft" : "Draft")}
        {d.buyerName ? ` · ${d.buyerName}` : ""}
      </span>
      <span className="nx-item-meta">
        {d.firstLine ?? "No items yet"} · {formatMoney(d.total, d.currency as CurrencyCode)}
      </span>
    </>
  );
}

function CreateBusiness() {
  const run = useCommand();
  const [name, setName] = useState("");
  return (
    <main className="nx-setup">
      <h1>Set up your business</h1>
      <p>The name your invoices are issued under. Everything else can be filled in later.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run({ type: "createBusiness", legalName: name });
        }}
      >
        <label className="nx-field">
          <span>Legal name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="nx-btn nx-btn-primary">
          Continue
        </button>
      </form>
    </main>
  );
}

function DocumentEditor({ id }: { id: string }) {
  const view = useQuery({ type: "document", id });
  const library = useQuery({ type: "library" });
  const run = useCommand();
  if (view === undefined) return <p className="nx-loading">Loading…</p>;
  if (view === null) return <p className="nx-empty">This document was deleted. Undo brings it back.</p>;
  const doc = view.document;
  const editable = doc.status === "draft";
  const currency = doc.currency;
  const set = (path: Array<string | number | { id: string }>, value: unknown) =>
    run({ type: "editDocument", id, edit: { op: "set", path, value: value as never } });
  const clients = library?.clients ?? [];

  return (
    <article className="nx-doc" aria-label="Document">
      <header className="nx-doc-head">
        <h1>{doc.status === "issued" ? doc.number : doc.kind === "creditNote" ? "Credit note draft" : "Draft invoice"}</h1>
        {editable ? (
          <button type="button" className="nx-btn" onClick={() => void run({ type: "deleteDraft", id })}>
            Delete draft
          </button>
        ) : null}
      </header>

      <section className="nx-grid">
        <label className="nx-field">
          <span>Client</span>
          <select
            disabled={!editable}
            value={doc.buyer?.clientId ?? ""}
            onChange={(e) =>
              void run({ type: "editDocument", id, edit: { op: "linkClient", clientId: e.target.value || null } })
            }
          >
            <option value="">No saved client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name || "Unnamed client"}
              </option>
            ))}
          </select>
        </label>
        <NewClient />
        <label className="nx-field">
          <span>Billed name</span>
          <TextInput
            disabled={!editable}
            value={doc.buyer?.name ?? ""}
            onValue={(v) =>
              doc.buyer
                ? set(["buyer", "name"], v)
                : set(["buyer"], { name: v, address: { lines: [] }, taxIds: [] })
            }
          />
        </label>
        <label className="nx-field">
          <span>Issue date</span>
          <input
            type="date"
            disabled={!editable}
            value={doc.issueDate}
            onChange={(e) => e.target.value && void run({ type: "editDocument", id, edit: { op: "setIssueDate", date: e.target.value } })}
          />
        </label>
      </section>

      <table className="nx-lines">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className="num">Qty</th>
            <th scope="col" className="num">Unit price</th>
            <th scope="col" className="num">Tax %</th>
            <th scope="col" className="num">Amount</th>
            <th scope="col"><span className="nx-sr">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((line, i) => (
            <LineRow
              key={line.id}
              line={line}
              amount={view.totals.lines[i]?.amount ?? 0}
              currency={currency}
              editable={editable}
              docId={id}
            />
          ))}
        </tbody>
      </table>
      {editable ? (
        <button type="button" className="nx-btn" onClick={() => void run({ type: "editDocument", id, edit: { op: "addLine" } })}>
          Add line
        </button>
      ) : null}

      <dl className="nx-totals">
        <dt>Subtotal</dt>
        <dd>{formatMoney(view.totals.subtotal, currency)}</dd>
        {view.totals.hasTax ? (
          <>
            <dt>Tax</dt>
            <dd>{formatMoney(view.totals.taxAmount, currency)}</dd>
          </>
        ) : null}
        <dt>Total</dt>
        <dd className="nx-total">{formatMoney(view.totals.total, currency)}</dd>
      </dl>

      <label className="nx-field">
        <span>Notes</span>
        <TextArea disabled={!editable} rows={3} value={doc.notes ?? ""} onValue={(v) => set(["notes"], v === "" ? undefined : v)} />
      </label>
    </article>
  );
}

function LineRow({
  line,
  amount,
  currency,
  editable,
  docId,
}: {
  line: Line;
  amount: number;
  currency: DraftDocument["currency"];
  editable: boolean;
  docId: string;
}) {
  const run = useCommand();
  const set = (field: string, value: unknown) =>
    run({ type: "editDocument", id: docId, edit: { op: "set", path: ["lines", { id: line.id }, field], value: value as never } });
  return (
    <tr>
      <td>
        <TextInput aria-label="Item" disabled={!editable} value={line.title} onValue={(v) => set("title", v)} />
      </td>
      <td className="num">
        <ParsedInput
          aria-label="Quantity"
          inputMode="decimal"
          disabled={!editable}
          value={line.quantity}
          format={formatDecimal}
          parse={(t) => parseDecimal(t)}
          onValue={(v) => set("quantity", v)}
        />
      </td>
      <td className="num">
        <ParsedInput
          aria-label="Unit price"
          inputMode="decimal"
          disabled={!editable}
          value={line.unitPrice}
          format={(v) => formatMoney(v, currency).replace(/^[^\d-]+/, "")}
          parse={(t) => parseAmount(t, currency)}
          onValue={(v) => set("unitPrice", v)}
        />
      </td>
      <td className="num">
        <ParsedInput
          aria-label="Tax rate"
          inputMode="decimal"
          disabled={!editable}
          value={line.tax.rate}
          format={formatDecimal}
          parse={(t) => parseDecimal(t, { maxScale: 4 })}
          onValue={(v) => set("tax", { category: v === "0" ? line.tax.category : "S", rate: v })}
        />
      </td>
      <td className="num">{formatMoney(amount, currency)}</td>
      <td>
        {editable ? (
          <button
            type="button"
            className="nx-btn nx-btn-quiet"
            aria-label={`Delete line ${line.title || "(untitled)"}`}
            onClick={() => void run({ type: "editDocument", id: docId, edit: { op: "removeLine", lineId: line.id } })}
          >
            ✕
          </button>
        ) : null}
      </td>
    </tr>
  );
}

function NewClient() {
  const run = useCommand();
  const [name, setName] = useState("");
  return (
    <form
      className="nx-field nx-inline"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void run({ type: "createClient", name: name.trim() }).then(() => setName(""));
      }}
    >
      <label>
        <span>New client</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
      </label>
      <button type="submit" className="nx-btn">
        Save
      </button>
    </form>
  );
}
