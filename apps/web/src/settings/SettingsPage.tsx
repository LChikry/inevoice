import { useEffect, useState } from "react";
import {
  BANK_FIELDS,
  patched,
  PINNED_CURRENCIES,
  t,
  type BankDetails,
  type Lang,
  type Party,
  type Profile,
  type TermsPreset,
} from "@invoice-maker/core";
import { saveProfile, useProfile } from "../data";
import { navigate } from "../router";

const EMPTY: Profile = { from: {}, footer: {} };

const PARTY_FIELDS: Array<{ key: keyof Party; label: string }> = [
  { key: "name", label: "Name" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "address", label: "Address" },
  { key: "website", label: "Website" },
];

const TERMS: Array<{ value: TermsPreset | ""; label: string }> = [
  { value: "", label: "None" },
  { value: "receipt", label: "Due on receipt" },
  { value: "net15", label: "Net 15" },
  { value: "net30", label: "Net 30" },
  { value: "net45", label: "Net 45" },
];

export function SettingsPage() {
  const { profile: stored, loading } = useProfile();
  const [profile, setProfile] = useState<Profile>();
  const [edited, setEdited] = useState(false);
  const [saved, setSaved] = useState(false);

  // Local working copy: the form edits freely and only writes on Save. It
  // follows the stored profile until the user touches something — otherwise an
  // import that replaces the profile would leave an open Settings page showing
  // the old one, which is exactly what the removed location.reload() used to
  // paper over (F7). Once edited, their typing wins.
  useEffect(() => {
    if (!loading && !edited) setProfile(stored ?? EMPTY);
  }, [loading, stored, edited]);

  if (!profile) return <div className="loading">Loading…</div>;

  const opt = (v: string) => (v.trim() === "" ? undefined : v.trim());

  /** Every edit pins the working copy, so it stops following the store. */
  const edit = (next: (p: Profile) => Profile) => {
    setEdited(true);
    setProfile((p) => next(p!));
  };

  // `patched` removes a cleared field rather than storing it as undefined.
  const setFrom = (key: keyof Party, v: string) =>
    edit((p) => ({ ...p, from: patched(p.from, { [key]: opt(v) }) }));
  const setBank = (key: keyof BankDetails, v: string) =>
    edit((p) => ({
      ...p,
      footer: { ...p.footer, bank: patched(p.footer.bank ?? {}, { [key]: opt(v) }) },
    }));
  const setFooter = (v: string) =>
    edit((p) => ({ ...p, footer: patched(p.footer, { note: opt(v) }) }));

  const save = async () => {
    await saveProfile(profile);
    setEdited(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };

  return (
    <div className="settings-root">
      <header className="home-header">
        <div className="topbar-left">
          <button className="topbar-back" onClick={() => navigate({ name: "home" })}>
            ← Home
          </button>
          <span className="home-title">Settings</span>
        </div>
        <div className="home-actions">
          {saved && <span className="saved-hint">Saved</span>}
          <button className="btn-primary" onClick={() => void save()}>
            Save
          </button>
        </div>
      </header>

      <div className="settings-body">
        <section className="settings-card">
          <h3>Sender (FROM)</h3>
          <p className="settings-hint">Pre-fills the FROM block on every new invoice.</p>
          {PARTY_FIELDS.map(({ key, label }) => (
            <label key={key} className="field">
              <span>{label}</span>
              <input
                value={profile.from[key] ?? ""}
                onChange={(e) => setFrom(key, e.target.value)}
                placeholder="optional"
              />
            </label>
          ))}
        </section>

        <section className="settings-card">
          <h3>Payment footer</h3>
          <p className="settings-hint">Bank details shown in the invoice footer.</p>
          {BANK_FIELDS.map(({ key, labelKey }) => (
            <label key={key} className="field">
              <span>{t("en", labelKey)}</span>
              <input
                value={profile.footer.bank?.[key] ?? ""}
                onChange={(e) => setBank(key, e.target.value)}
                placeholder="optional"
              />
            </label>
          ))}
          <label className="field">
            <span>Thank-you note</span>
            <input
              value={profile.footer.note ?? ""}
              onChange={(e) => setFooter(e.target.value)}
              placeholder="Thank you for your business."
            />
          </label>
        </section>

        <section className="settings-card">
          <h3>Defaults</h3>
          <p className="settings-hint">Applied when creating a new invoice.</p>
          <label className="field">
            <span>Currency</span>
            <select
              value={profile.defaultCurrency ?? "USD"}
              onChange={(e) =>
                edit((p) => ({ ...p, defaultCurrency: e.target.value }))
              }
            >
              {PINNED_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Language</span>
            <select
              value={profile.defaultLanguage ?? "en"}
              onChange={(e) =>
                edit((p) => ({ ...p, defaultLanguage: e.target.value as Lang }))
              }
            >
              <option value="en">English</option>
              <option value="fr">Français</option>
            </select>
          </label>
          <label className="field">
            <span>Terms</span>
            <select
              value={profile.defaultTerms?.preset ?? ""}
              onChange={(e) =>
                edit((p) =>
                  patched(p, {
                    defaultTerms: e.target.value
                      ? { preset: e.target.value as TermsPreset }
                      : undefined,
                  }),
                )
              }
            >
              {TERMS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </section>
      </div>
    </div>
  );
}
