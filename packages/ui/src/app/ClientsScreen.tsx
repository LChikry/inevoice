import { COUNTRY_CODES, countryName, type Client } from "@inevoice/core";
import { lazy, Suspense, useState } from "react";
import { useCommand, useQuery } from "../engine";
import { ErrorBoundary } from "../errors";
import { TextInput } from "../fields";

// The import dialog and its readers load when it is opened: not on the first screen.
const ImportDialog = lazy(() => import("../sheet/ImportDialog").then((m) => ({ default: m.ImportDialog })));

/**
 * Saved clients. A document copies a client's details when it is linked, so
 * editing a client here never rewrites a document. Deleting one undoes, and
 * leaves its documents as they are (they show as Unregistered).
 */
export function ClientsScreen() {
  const library = useQuery({ type: "directory" });
  const run = useCommand();
  const [open, setOpen] = useState<string | undefined>();
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  if (!library) return null;
  const clients = [...library.clients].sort((a, b) => a.name.localeCompare(b.name));
  const counts = new Map(Object.entries(library.documentCounts));

  const add = async () => {
    const id = crypto.randomUUID();
    const r = await run({ type: "createClient", id, name: "" });
    if (r.ok) setOpen(id);
  };

  return (
    <div className="clients">
      <header className="home-head">
        <h1>Clients</h1>
        <button type="button" className="btn btn-quiet" aria-haspopup="dialog" onClick={() => setImporting(true)} title="Add clients from a CSV file or an Excel workbook">
          Import…
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void add()}>
          New client
        </button>
      </header>
      {importing ? (
        <ErrorBoundary region="the import" id="import-clients">
          <Suspense fallback={null}>
            <ImportDialog kind="clients" savedNames={clients.map((c) => c.name)} onDone={setNotice} onClose={() => setImporting(false)} />
          </Suspense>
        </ErrorBoundary>
      ) : null}
      {notice ? (
        <p className="import-report" role="status">
          {notice}{" "}
          <button type="button" className="btn btn-quiet" onClick={() => setNotice(undefined)}>
            Dismiss
          </button>
        </p>
      ) : null}
      {clients.length === 0 ? (
        <div className="screen-empty">
          <h2>No saved clients</h2>
          <p>Save the companies you bill, and a new invoice fills in their details in one step. Already have them in a spreadsheet? Import it.</p>
        </div>
      ) : (
        <ul className="client-list">
          {clients.map((c) => (
            <li key={c.id} className="card">
              <button
                type="button"
                className="client-row"
                aria-expanded={open === c.id}
                onClick={() => setOpen(open === c.id ? undefined : c.id)}
              >
                <strong>{c.name || "Unnamed client"}</strong>
                <span className="muted">
                  {[c.addresses[0]?.address.city, c.addresses[0]?.address.country && countryName(c.addresses[0].address.country, "en")]
                    .filter(Boolean)
                    .join(", ")}
                  {counts.get(c.id) ? ` · ${counts.get(c.id)} document${counts.get(c.id) === 1 ? "" : "s"}` : ""}
                </span>
              </button>
              {open === c.id ? <ClientEditor client={c} onDelete={() => void run({ type: "deleteClient", id: c.id })} /> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ClientEditor({ client: c, onDelete }: { client: Client; onDelete: () => void }) {
  const run = useCommand();
  const set = (path: Array<string | number | { id: string }>, value: unknown) =>
    void run({ type: "editClient", id: c.id, edit: { op: "set", path, value: value as never } });
  const text = (v: string) => (v.trim() === "" ? undefined : v);
  const addr = c.addresses[0];
  const contact = c.contacts[0];
  const setAddress = (patch: Record<string, unknown>) => {
    const base = addr ?? { id: "address-1", address: { lines: [] } };
    const address = Object.fromEntries(Object.entries({ ...base.address, ...patch }).filter(([, v]) => v !== undefined));
    set(["addresses"], [{ ...base, address }, ...c.addresses.slice(1)]);
  };
  const setContact = (key: "name" | "email" | "phone", v: string) => {
    const base = contact ?? { id: "contact-1" };
    const next = Object.fromEntries(Object.entries({ ...base, [key]: text(v) }).filter(([, x]) => x !== undefined));
    const hasAny = "name" in next || "email" in next || "phone" in next;
    set(["contacts"], hasAny ? [next, ...c.contacts.slice(1)] : c.contacts.slice(1));
  };
  return (
    <div className="client-editor">
      <label className="field">
        <span>Name</span>
        <TextInput autoFocus value={c.name} onValue={(v) => set(["name"], v)} />
      </label>
      <label className="field">
        <span>Street address</span>
        <TextInput
          value={addr?.address.lines.join(", ") ?? ""}
          normalize={(v) => v.split(",").map((s) => s.trim()).filter(Boolean).join(", ")}
          onValue={(v) => setAddress({ lines: v.split(",").map((s) => s.trim()).filter(Boolean) })}
        />
      </label>
      <div className="field-row">
        <label className="field">
          <span>Postal code</span>
          <TextInput value={addr?.address.postalCode ?? ""} onValue={(v) => setAddress({ postalCode: text(v) })} />
        </label>
        <label className="field">
          <span>City</span>
          <TextInput value={addr?.address.city ?? ""} onValue={(v) => setAddress({ city: text(v) })} />
        </label>
        <label className="field">
          <span>Country</span>
          <select value={addr?.address.country ?? ""} onChange={(e) => setAddress({ country: e.target.value || undefined })}>
            <option value="">—</option>
            {[...COUNTRY_CODES]
              .map((code) => ({ code, n: countryName(code, "en") || code }))
              .sort((x, y) => x.n.localeCompare(y.n))
              .map(({ code, n }) => (
                <option key={code} value={code}>
                  {n}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          <span>Contact email</span>
          <TextInput type="email" value={contact?.email ?? ""} onValue={(v) => setContact("email", v)} />
        </label>
        <label className="field">
          <span>Phone</span>
          <TextInput type="tel" value={contact?.phone ?? ""} onValue={(v) => setContact("phone", v)} />
        </label>
      </div>
      <label className="field">
        <span>VAT number</span>
        <TextInput
          value={c.taxIds.find((t) => t.scheme === "vat")?.value ?? ""}
          onValue={(v) =>
            set(["taxIds"], [...c.taxIds.filter((t) => t.scheme !== "vat"), ...(v.trim() ? [{ scheme: "vat", value: v }] : [])])
          }
        />
      </label>
      <button type="button" className="btn btn-quiet" onClick={onDelete}>
        Delete client
      </button>
    </div>
  );
}
