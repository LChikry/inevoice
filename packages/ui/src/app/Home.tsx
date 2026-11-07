import { formatDate, formatMoney, type CurrencyCode } from "@inevoice/core/v3";
import type { DocumentSummary } from "@inevoice/engine";
import { useMemo, useState } from "react";
import { useCommand, useQuery } from "../engine";
import { LibraryFiles } from "./LibraryFiles";

/**
 * **Home**: every document, newest change first — drafts (no number yet),
 * then issued invoices and credit notes — grouped by client or listed whole,
 * with a search. "New invoice" makes a draft from the business's defaults and
 * opens it.
 */
export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const library = useQuery({ type: "library" });
  const run = useCommand();
  const [query, setQuery] = useState("");
  const [grouped, setGrouped] = useState(false);
  const business = library?.businesses[0];
  const clientName = useMemo(() => new Map(library?.clients.map((c) => [c.id, c.name]) ?? []), [library]);

  if (!library || !business) return null;
  const q = query.trim().toLowerCase();
  const docs = library.documents
    .filter(
      (d) =>
        !q ||
        [d.number, d.buyerName, d.firstLine, d.credits].some((s) => s?.toLowerCase().includes(q)),
    )
    .sort((a, b) => b.changedAt - a.changedAt);
  const drafts = docs.filter((d) => d.status === "draft");
  const issued = docs.filter((d) => d.status === "issued");

  const create = async () => {
    const id = crypto.randomUUID();
    const r = await run({ type: "createDraft", businessId: business.id, id });
    if (r.ok) onOpen(id);
  };

  return (
    <div className="home">
      <header className="home-head">
        <h1>Documents</h1>
        <input
          type="search"
          className="home-search"
          placeholder="Search number, client, item"
          aria-label="Search documents"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="check">
          <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
          <span>Group by client</span>
        </label>
        <LibraryFiles />
        <button type="button" className="btn btn-primary" onClick={() => void create()}>
          New invoice
        </button>
      </header>

      {library.documents.length === 0 ? (
        <div className="screen-empty">
          <h2>No invoices yet</h2>
          <p>
            Start one: it opens as a page you edit in place. It gets its number only when you issue it, so a draft
            can be thrown away without leaving a gap.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void create()}>
            New invoice
          </button>
        </div>
      ) : docs.length === 0 ? (
        <p className="screen-note">Nothing matches “{query}”.</p>
      ) : grouped ? (
        groupByClient(docs, clientName).map(([name, list]) => (
          <DocTable key={name} caption={name} docs={list} onOpen={onOpen} />
        ))
      ) : (
        <>
          {drafts.length > 0 ? <DocTable caption="Drafts" docs={drafts} onOpen={onOpen} /> : null}
          {issued.length > 0 ? <DocTable caption="Issued" docs={issued} onOpen={onOpen} /> : null}
        </>
      )}
    </div>
  );
}

function groupByClient(docs: DocumentSummary[], names: Map<string, string>): Array<[string, DocumentSummary[]]> {
  const groups = new Map<string, DocumentSummary[]>();
  for (const d of docs) {
    const key = d.clientId ? (names.get(d.clientId) ?? d.buyerName) || "Unnamed client" : "Unregistered";
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.entries()].sort(([a], [b]) => (a === "Unregistered" ? 1 : b === "Unregistered" ? -1 : a.localeCompare(b)));
}

function DocTable({ caption, docs, onOpen }: { caption: string; docs: DocumentSummary[]; onOpen: (id: string) => void }) {
  return (
    <table className="doc-table">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Number</th>
          <th scope="col">Client</th>
          <th scope="col">About</th>
          <th scope="col">Issue date</th>
          <th scope="col" className="num">
            Total
          </th>
          <th scope="col" className="num">
            Due
          </th>
        </tr>
      </thead>
      <tbody>
        {docs.map((d) => {
          const currency = d.currency as CurrencyCode;
          const overdue = d.status === "issued" && d.balanceDue > 0 && d.dueDate !== undefined && d.dueDate < new Date().toISOString().slice(0, 10);
          return (
            <tr key={d.id}>
              <td>
                <a
                  href={`#open-${d.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpen(d.id);
                  }}
                >
                  {d.number ?? (d.kind === "creditNote" ? "Credit note draft" : "Draft")}
                </a>
                {d.kind === "creditNote" ? <span className="tag">Credit note{d.credits ? ` · ${d.credits}` : ""}</span> : null}
              </td>
              <td>{d.buyerName || <span className="muted">No client</span>}</td>
              <td className="muted">{d.firstLine ?? (d.lineCount === 0 ? "No lines" : "")}</td>
              <td>{formatDate(d.issueDate, "en")}</td>
              <td className="num">{formatMoney(d.kind === "creditNote" ? -d.total : d.total, currency)}</td>
              <td className={`num${overdue ? " overdue" : ""}`}>
                {d.kind === "creditNote" ? "" : formatMoney(d.balanceDue, currency)}
                {overdue ? <span className="tag tag-warn">Overdue</span> : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
