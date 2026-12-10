import {
  COUNTRY_CODES,
  countryName,
  CURRENCY_CODES,
  NAMED_TAX_ID_SCHEMES,
  TAX_ID_SCHEMES,
  TERMS_PRESETS,
  termsLabel,
  VAT_CATEGORIES,
  VAT_CATEGORY_CODES,
  defaultSeries,
  formatNumber,
  fiscalYearOf,
  seriesFor,
  PAYMENT_LINK_MAX,
  type Business,
} from "@inevoice/core";
import { STARTER_DESIGNS } from "@inevoice/document";
import { useCommand, useQuery } from "../engine";
import { ParsedInput, TextArea, TextInput } from "../fields";
import { ImageChooser } from "../page/images";
import { useComputer } from "./computer";
import { lazy, Suspense } from "react";

// Desktop only ("This computer"): never in the web's first screen.
const ThisComputer = lazy(() => import("./ThisComputer").then((m) => ({ default: m.ThisComputer })));
import { parseDecimal } from "@inevoice/core";

/**
 * The business: who invoices, how they are paid, what a new document starts
 * with, and how documents are numbered. Every field saves as it is typed and
 * undoes; what issuing needs is checked when issuing.
 */
export function SettingsScreen() {
  const library = useQuery({ type: "directory" });
  const computer = useComputer();
  // New drafts start in this design; a saved one (DS1) as well as a starter.
  const savedDesigns = useQuery({ type: "designs" })?.designs ?? [];
  const run = useCommand();
  const b = library?.businesses[0];
  if (!b) return null;
  const set = (path: Array<string | number | { id: string }>, value: unknown) =>
    void run({ type: "editBusiness", id: b.id, edit: { op: "set", path, value: value as never } });
  const text = (v: string) => (v.trim() === "" ? undefined : v);

  const today = new Date().toISOString().slice(0, 10);
  const fy = fiscalYearOf(today, b.fiscalYearStart) ?? new Date().getFullYear();
  const sample = (kind: "invoice" | "creditNote") => {
    const { series } = seriesFor(b, kind);
    const r = formatNumber(series.template, { code: b.numbering.code, letter: series.letter, fiscalYear: fy, sequence: 1 });
    return r.ok ? r.number : r.error;
  };

  return (
    <div className="settings">
      <h1>Business</h1>
      <section className="card" aria-labelledby="identity">
        <h2 id="identity">Who you are</h2>
        <label className="field">
          <span>Legal name</span>
          <TextInput value={b.legalName} onValue={(v) => set(["legalName"], v)} />
        </label>
        <label className="field">
          <span>Trading name (if different)</span>
          <TextInput value={b.displayName ?? ""} onValue={(v) => set(["displayName"], text(v))} />
        </label>
        <AddressFields business={b} set={set} />
        <div className="field-row">
          <label className="field">
            <span>Email</span>
            <TextInput type="email" value={b.contact?.email ?? ""} onValue={(v) => set(["contact"], contactWith(b, "email", v))} />
          </label>
          <label className="field">
            <span>Phone</span>
            <TextInput type="tel" value={b.contact?.phone ?? ""} onValue={(v) => set(["contact"], contactWith(b, "phone", v))} />
          </label>
        </div>
        <label className="field">
          <span>Website</span>
          <TextInput value={b.website ?? ""} onValue={(v) => set(["website"], text(v))} />
        </label>
        <TaxIds business={b} set={set} />
      </section>

      <section className="card" aria-labelledby="brand">
        <h2 id="brand">Logo and signature</h2>
        <p className="card-note">
          Printed wherever a design places them — add a logo or a signature block in a document’s Design tab, under Layout.
          Issued documents keep the ones they were issued with.
        </p>
        <div className="field-row brand-row">
          <div className="field">
            <span>Logo</span>
            <ImageChooser hash={b.logo} what="logo" onChosen={(h) => set(["logo"], h)} onRemove={() => set(["logo"], undefined)} />
          </div>
          <div className="field">
            <span>Signature</span>
            <ImageChooser hash={b.signature} what="signature" onChosen={(h) => set(["signature"], h)} onRemove={() => set(["signature"], undefined)} />
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="bank">
        <h2 id="bank">How you are paid</h2>
        {b.bankAccounts.map((a, i) => (
          <fieldset key={a.id} className="subcard">
            <legend>Account {i + 1}</legend>
            {(["holder", "bankName", "iban", "bic", "rib", "accountNumber", "routingCode"] as const).map((k) => (
              <label key={k} className="field">
                <span>{BANK_LABELS[k]}</span>
                <TextInput
                  value={a[k] ?? ""}
                  onValue={(v) => set(["bankAccounts", { id: a.id }, k], k === "holder" ? v : text(v))}
                />
              </label>
            ))}
            <div className="field-row">
              <label className="check">
                <input
                  type="radio"
                  name="default-account"
                  checked={b.defaults.bankAccountId === a.id}
                  onChange={() => set(["defaults", "bankAccountId"], a.id)}
                />
                <span>Print on new invoices</span>
              </label>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() =>
                  void run({
                    type: "editBusiness",
                    id: b.id,
                    edit: { op: "set", path: ["bankAccounts"], value: b.bankAccounts.filter((x) => x.id !== a.id) as never },
                  }).then(() => {
                    if (b.defaults.bankAccountId === a.id) set(["defaults", "bankAccountId"], undefined);
                  })
                }
              >
                Remove account
              </button>
            </div>
          </fieldset>
        ))}
        <button
          type="button"
          className="btn"
          onClick={() => set(["bankAccounts", b.bankAccounts.length], { id: crypto.randomUUID(), holder: b.legalName })}
        >
          Add a bank account
        </button>
      </section>

      <section className="card" aria-labelledby="defaults">
        <h2 id="defaults">New documents start with</h2>
        <div className="field-row">
          <label className="field">
            <span>Currency</span>
            <select value={b.defaults.currency} onChange={(e) => set(["defaults", "currency"], e.target.value)}>
              {CURRENCY_CODES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Language</span>
            <select value={b.defaults.language} onChange={(e) => set(["defaults", "language"], e.target.value)}>
              <option value="en">English</option>
              <option value="fr">Français</option>
            </select>
          </label>
          <label className="field">
            <span>Terms</span>
            <select
              value={b.defaults.terms?.kind === "preset" ? b.defaults.terms.preset : ""}
              onChange={(e) => set(["defaults", "terms"], e.target.value ? { kind: "preset", preset: e.target.value } : undefined)}
            >
              <option value="">None</option>
              {TERMS_PRESETS.map((p) => (
                <option key={p} value={p}>
                  {termsLabel("en", p)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="field-row">
          <label className="field">
            <span>Design</span>
            <select value={b.defaults.designId} onChange={(e) => set(["defaults", "designId"], e.target.value)}>
              <optgroup label="Starters">
                {STARTER_DESIGNS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </optgroup>
              {savedDesigns.length > 0 ? (
                <optgroup label="Your designs">
                  {savedDesigns.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
          <label className="field">
            <span>Paper</span>
            <select value={b.defaults.paperSize} onChange={(e) => set(["defaults", "paperSize"], e.target.value)}>
              <option value="a4">A4</option>
              <option value="letter">US Letter</option>
            </select>
          </label>
        </div>
        <div className="field-row">
          <label className="field">
            <span>VAT category of a new line</span>
            <select
              value={b.defaults.lineTax?.category ?? "S"}
              onChange={(e) => set(["defaults", "lineTax"], { category: e.target.value, rate: b.defaults.lineTax?.rate ?? "0" })}
            >
              {VAT_CATEGORY_CODES.map((c) => (
                <option key={c} value={c}>
                  {c} — {VAT_CATEGORIES[c].name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Its rate, %</span>
            <ParsedInput
              inputMode="decimal"
              value={b.defaults.lineTax?.rate ?? "0"}
              format={(v) => v}
              parse={(t) => parseDecimal(t, { maxScale: 4 })}
              onValue={(rate) => set(["defaults", "lineTax"], { category: b.defaults.lineTax?.category ?? "S", rate })}
            />
          </label>
        </div>
        <label className="field">
          <span>Footer text (legal mentions)</span>
          <TextInput value={b.defaults.footerText ?? ""} onValue={(v) => set(["defaults", "footerText"], text(v))} />
        </label>
        <label className="field">
          <span>Payment link (printed as a QR where a design has a payment link QR)</span>
          <TextInput
            type="url"
            maxLength={PAYMENT_LINK_MAX}
            placeholder="https://paypal.me/…"
            value={b.defaults.paymentLink ?? ""}
            onValue={(v) => set(["defaults", "paymentLink"], text(v))}
          />
        </label>
      </section>

      <section className="card" aria-labelledby="numbering">
        <h2 id="numbering">Numbering</h2>
        <p className="card-note">
          Invoices are numbered when they are issued, one continuous series per fiscal year. A draft has no number.
        </p>
        <div className="field-row">
          <label className="field">
            <span>Code (A–Z, 0–9)</span>
            <TextInput
              value={b.numbering.code ?? ""}
              onValue={(v) => set(["numbering", "code"], text(v.toUpperCase().replace(/[^A-Z0-9]/g, "")))}
            />
          </label>
          <label className="field">
            <span>Fiscal year starts</span>
            <select
              value={`${b.fiscalYearStart.month}-${b.fiscalYearStart.day}`}
              onChange={(e) => {
                const [month, day] = e.target.value.split("-").map(Number);
                set(["fiscalYearStart"], { month, day });
              }}
            >
              {[1, 4, 7, 10].map((m) => (
                <option key={m} value={`${m}-1`}>
                  1 {new Date(2026, m - 1, 1).toLocaleString("en-GB", { month: "long" })}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Issue rules</span>
            <select value={b.issueRules ?? "en16931"} onChange={(e) => set(["issueRules"], e.target.value)}>
              <option value="en16931">EU (EN 16931): parties, countries, VAT categories</option>
              <option value="basic">Basic: a number and a line</option>
            </select>
          </label>
        </div>
        <p className="card-note">
          Next invoice: <strong>{sample("invoice")}</strong> · next credit note: <strong>{sample("creditNote")}</strong>
          {b.numbering.series.length === 0 ? ` (series ${defaultSeries("invoice").template})` : null}
        </p>
      </section>
      {computer ? (
        <Suspense fallback={null}>
          <ThisComputer />
        </Suspense>
      ) : null}
    </div>
  );
}

const BANK_LABELS = {
  holder: "Account holder",
  bankName: "Bank",
  iban: "IBAN",
  bic: "BIC / SWIFT",
  rib: "RIB",
  accountNumber: "Account number",
  routingCode: "Routing code / sort code",
} as const;

function contactWith(b: Business, key: "email" | "phone", v: string) {
  const next = { ...b.contact, [key]: v.trim() === "" ? undefined : v };
  const clean = Object.fromEntries(Object.entries(next).filter(([, x]) => x !== undefined));
  return Object.keys(clean).length > 0 ? clean : undefined;
}

function AddressFields({ business: b, set }: { business: Business; set: (p: Array<string | number>, v: unknown) => void }) {
  const a = b.address;
  const text = (v: string) => (v.trim() === "" ? undefined : v);
  return (
    <>
      <label className="field">
        <span>Street address (one line per line)</span>
        <TextArea
          rows={2}
          value={a.lines.join("\n")}
          normalize={(v) => v.split("\n").filter((s) => s.trim() !== "").join("\n")}
          onValue={(v) => set(["address", "lines"], v.split("\n").filter((s) => s.trim() !== ""))}
        />
      </label>
      <div className="field-row">
        <label className="field">
          <span>Postal code</span>
          <TextInput value={a.postalCode ?? ""} onValue={(v) => set(["address", "postalCode"], text(v))} />
        </label>
        <label className="field">
          <span>City</span>
          <TextInput value={a.city ?? ""} onValue={(v) => set(["address", "city"], text(v))} />
        </label>
        <label className="field">
          <span>Country</span>
          <select value={a.country ?? ""} onChange={(e) => set(["address", "country"], e.target.value || undefined)}>
            <option value="">—</option>
            {[...COUNTRY_CODES]
              .map((c) => ({ c, n: countryName(c, "en") || c }))
              .sort((x, y) => x.n.localeCompare(y.n))
              .map(({ c, n }) => (
                <option key={c} value={c}>
                  {n}
                </option>
              ))}
          </select>
        </label>
      </div>
    </>
  );
}

function TaxIds({ business: b, set }: { business: Business; set: (p: Array<string | number>, v: unknown) => void }) {
  return (
    <fieldset className="subcard">
      <legend>Tax and registration numbers</legend>
      {b.taxIds.map((t, i) => (
        <div key={i} className="field-row">
          <label className="field">
            <span>Kind</span>
            <select value={t.scheme} disabled>
              <option value={t.scheme}>{t.scheme === "other" ? t.label : TAX_ID_SCHEMES[t.scheme].label}</option>
            </select>
          </label>
          <label className="field">
            <span>Number</span>
            <TextInput value={t.value} onValue={(v) => set(["taxIds", i, "value"], v)} />
          </label>
          <button type="button" className="btn btn-quiet" onClick={() => set(["taxIds"], b.taxIds.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <label className="field">
        <span>Add</span>
        <select
          value=""
          onChange={(e) => {
            const scheme = e.target.value;
            if (scheme) set(["taxIds", b.taxIds.length], { scheme, value: "—" });
          }}
        >
          <option value="">Choose a kind of number…</option>
          {NAMED_TAX_ID_SCHEMES.map((s) => (
            <option key={s} value={s}>
              {TAX_ID_SCHEMES[s].label}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}
