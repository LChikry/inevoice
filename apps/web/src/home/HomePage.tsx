import { useMemo, useRef, useState } from "react";
import {
  computeTotals,
  formatDate,
  formatMoney,
  type Client,
  type Invoice,
} from "@invoice-maker/core";
import { exportAllJSONL, importFromFile } from "../backup";
import { createInvoice } from "../data";
import { navigate } from "../router";
import { storage } from "../data/storage";
import { ClientEditor } from "./ClientEditor";
import { useHomeData } from "./useHomeData";

function InvoiceRow({ invoice }: { invoice: Invoice }) {
  const totals = computeTotals(invoice);
  return (
    <button
      type="button"
      className="inv-row-card"
      onClick={() => navigate({ name: "editor", invoiceId: invoice.id })}
    >
      <span className="ir-number">{invoice.number ?? "—"}</span>
      <span className="ir-billto">{invoice.billTo.name ?? "No client name"}</span>
      <span className={`ir-status ${invoice.status}`}>{invoice.status}</span>
      <span className="ir-total">{formatMoney(totals.balanceDue, invoice.currency)}</span>
      <span className="ir-date">{formatDate(invoice.updatedAt.slice(0, 10), "en")}</span>
    </button>
  );
}

export function HomePage() {
  const { clients, invoices, loading, refresh } = useHomeData();
  const [editing, setEditing] = useState<{ client?: Client } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const onImportFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      let total = 0;
      let dup = 0;
      for (const file of Array.from(files)) {
        const r = await importFromFile(file, {
          onCollision: (inv) =>
            confirm(
              `Invoice ${inv.number ?? inv.id.slice(0, 8)} already exists. ` +
                `Import as a duplicate with a new id? (Cancel to skip.)`,
            )
              ? "duplicate"
              : "skip",
        });
        total += r.invoices;
        dup += r.duplicated;
      }
      await refresh();
      alert(`Imported ${total} invoice(s).${dup ? ` ${dup} duplicated (id collision).` : ""}`);
    } catch (err) {
      alert(`Import failed: ${err instanceof Error ? err.message : err}`);
    }
    if (importRef.current) importRef.current.value = "";
  };

  const byClient = useMemo(() => {
    const map = new Map<string, Invoice[]>();
    const unregistered: Invoice[] = [];
    for (const inv of invoices) {
      if (inv.clientId && clients.some((c) => c.id === inv.clientId)) {
        const list = map.get(inv.clientId) ?? [];
        list.push(inv);
        map.set(inv.clientId, list);
      } else {
        unregistered.push(inv);
      }
    }
    return { map, unregistered };
  }, [invoices, clients]);

  const newInvoice = async (clientId?: string) => {
    const inv = await createInvoice(clientId);
    navigate({ name: "editor", invoiceId: inv.id });
  };

  const deleteClient = async (client: Client) => {
    const owned = byClient.map.get(client.id) ?? [];
    const msg = owned.length
      ? `Delete client "${client.name}"? Its ${owned.length} invoice(s) move to Unregistered.`
      : `Delete client "${client.name}"?`;
    if (!confirm(msg)) return;
    for (const inv of owned) {
      const { clientId, ...rest } = inv;
      void clientId;
      await storage.putInvoice(rest);
    }
    await storage.deleteClient(client.id);
    await refresh();
  };

  if (loading) return <div className="loading">Loading…</div>;

  const takenFor = (excludeId?: string) =>
    clients.filter((c) => c.id !== excludeId).map((c) => c.acronym);

  return (
    <div className="home-root">
      <header className="home-header">
        <span className="home-title">Invoice Maker</span>
        <div className="home-actions">
          <button className="btn-ghost" onClick={() => importRef.current?.click()}>
            Import
          </button>
          {invoices.length > 0 && (
            <button className="btn-ghost" onClick={() => void exportAllJSONL()}>
              Export all
            </button>
          )}
          <button className="btn-ghost" onClick={() => setEditing({})}>
            + New client
          </button>
          <button className="btn-primary" onClick={() => void newInvoice()}>
            + New invoice
          </button>
          <button className="btn-ghost" onClick={() => navigate({ name: "settings" })}>
            Settings
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,.jsonl,application/json"
            multiple
            hidden
            onChange={(e) => void onImportFiles(e.target.files)}
          />
        </div>
      </header>

      <div className="home-body">
        {clients.length === 0 && byClient.unregistered.length === 0 && (
          <div className="home-empty">
            No invoices yet. Create a client, or start a one-off invoice.
          </div>
        )}

        {clients.map((client) => {
          const list = byClient.map.get(client.id) ?? [];
          return (
            <section key={client.id} className="client-group">
              <div className="group-head">
                <div className="group-id">
                  <span className="group-acr">{client.acronym}</span>
                  <span className="group-name">{client.name}</span>
                  <span className="group-count">{list.length}</span>
                </div>
                <div className="group-actions">
                  <button className="btn-mini" onClick={() => setEditing({ client })}>
                    Edit
                  </button>
                  <button className="btn-mini danger" onClick={() => void deleteClient(client)}>
                    Delete
                  </button>
                  <button className="btn-mini primary" onClick={() => void newInvoice(client.id)}>
                    + Invoice
                  </button>
                </div>
              </div>
              {list.length > 0 ? (
                <div className="inv-list">
                  {list.map((inv) => (
                    <InvoiceRow key={inv.id} invoice={inv} />
                  ))}
                </div>
              ) : (
                <div className="group-empty">No invoices for this client yet.</div>
              )}
            </section>
          );
        })}

        {byClient.unregistered.length > 0 && (
          <section className="client-group">
            <div className="group-head">
              <div className="group-id">
                <span className="group-acr muted">—</span>
                <span className="group-name">Unregistered</span>
                <span className="group-count">{byClient.unregistered.length}</span>
              </div>
            </div>
            <div className="inv-list">
              {byClient.unregistered.map((inv) => (
                <InvoiceRow key={inv.id} invoice={inv} />
              ))}
            </div>
          </section>
        )}
      </div>

      {editing && (
        <ClientEditor
          client={editing.client}
          takenAcronyms={takenFor(editing.client?.id)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
}
