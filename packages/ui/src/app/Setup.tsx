import { useState } from "react";
import { useCommand } from "../engine";
import { LibraryFiles } from "./LibraryFiles";

/**
 * First run: the one thing the app cannot do without — the name invoices
 * are issued under. Everything else (address, tax ids, bank, numbering code)
 * is asked for where it is needed, or filled in under Business. Or a
 * backup restored, which brings the business with it.
 */
export function Setup() {
  const run = useCommand();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <main className="setup">
      <h1>Welcome to Inevoice</h1>
      <p>Your invoices stay on this device. Start with the name you invoice under — the rest can come later.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void run({ type: "createBusiness", legalName: name.trim(), id: crypto.randomUUID() }).finally(() => setBusy(false));
        }}
      >
        <label className="field">
          <span>Your business's legal name</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Atelier Nord SARL" />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || name.trim() === ""}>
          Continue
        </button>
      </form>
      <div className="setup-alt">
        Moving from another device? <LibraryFiles restoreOnly />
      </div>
    </main>
  );
}
