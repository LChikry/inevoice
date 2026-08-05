import { useMemo, useRef, useState } from "react";
import {
  computeTotals,
  formatDate,
  formatMoney,
  type Client,
  type Invoice,
} from "@invoice-maker/core";
import {
  countClientInvoices,
  createInvoice,
  deleteClient,
  deleteInvoice,
  exportAllJSONL,
  useClients,
  useInvoices,
} from "../data";
import { navigate } from "../router";
import { useUi } from "../ui/Dialogs";
import { useImportFiles } from "../useImportFiles";
import { ClientEditor } from "./ClientEditor";

const LARGE_BACKUP_BYTES = 25 * 1024 * 1024;

function InvoiceRow({ invoice, onDelete }: { invoice: Invoice; onDelete: () => void }) {
  const totals = computeTotals(invoice);
  return (
    <div className="inv-row">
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
      <button type="button" className="inv-row-del" title="Delete invoice" onClick={onDelete}>
        Delete
      </button>
    </div>
  );
}

export function HomePage() {
  const { clients, loading: clientsLoading } = useClients();
  const { invoices, loading: invoicesLoading } = useInvoices();
  const [editing, setEditing] = useState<{ client?: Client } | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const importFiles = useImportFiles();
  const ui = useUi();

  const onImportFiles = async (files: FileList | null) => {
    await importFiles(Array.from(files ?? []));
    if (importRef.current) importRef.current.value = "";
  };

  const onExportAll = async () => {
    const { sizeBytes } = await exportAllJSONL();
    if (sizeBytes > LARGE_BACKUP_BYTES) {
      ui.toast(
        `Backup is ${(sizeBytes / 1024 / 1024).toFixed(1)} MB — embedded PDF ` +
          "annexes make base64 backups about 33% larger than the originals.",
        8_000,
      );
    }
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

  const onDeleteInvoice = async (invoice: Invoice) => {
    const label = invoice.number ?? invoice.billTo.name ?? "this invoice";
    const ok = await ui.confirm({
      title: `Delete ${label}?`,
      body:
        "The invoice and its annexes are removed permanently. There is no undo — " +
        "export it first if you might need it.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    await deleteInvoice(invoice.id);
    ui.toast(`Deleted ${label}.`);
  };

  const onDeleteClient = async (client: Client) => {
    const owned = await countClientInvoices(client.id);
    const ok = await ui.confirm({
      title: `Delete client "${client.name}"?`,
      body: owned
        ? `Its ${owned} invoice${owned === 1 ? "" : "s"} move to Unregistered — they are not deleted.`
        : "This client has no invoices.",
      confirmLabel: "Delete client",
      danger: true,
    });
    if (!ok) return;
    await deleteClient(client.id);
  };

  if (clientsLoading || invoicesLoading) return <div className="loading">Loading…</div>;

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
            <button className="btn-ghost" onClick={() => void onExportAll()}>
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
                  <button className="btn-mini danger" onClick={() => void onDeleteClient(client)}>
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
                    <InvoiceRow
                      key={inv.id}
                      invoice={inv}
                      onDelete={() => void onDeleteInvoice(inv)}
                    />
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
                <InvoiceRow key={inv.id} invoice={inv} onDelete={() => void onDeleteInvoice(inv)} />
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
          onSaved={() => setEditing(null)}
        />
      )}
    </div>
  );
}
