import { useState } from "react";
import {
  AcronymTakenError,
  deriveAcronym,
  disambiguateAcronym,
  newId,
  normalizeAcronym,
  type Client,
} from "@invoice-maker/core";
import { saveClient } from "../data";

interface Props {
  /** Existing client to edit, or undefined to create a new one. */
  client?: Client;
  /** Acronyms other clients have, so the suggestion can steer around them. */
  takenAcronyms: string[];
  onClose: () => void;
  onSaved: () => void;
}

const FIELDS: Array<{ key: "email" | "phone" | "address" | "website"; label: string }> = [
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "address", label: "Address" },
  { key: "website", label: "Website" },
];

export function ClientEditor({ client, takenAcronyms, onClose, onSaved }: Props) {
  const [name, setName] = useState(client?.name ?? "");
  const [acronym, setAcronym] = useState(client?.acronym ?? "");
  const [acronymEdited, setAcronymEdited] = useState(Boolean(client));
  const [email, setEmail] = useState(client?.email ?? "");
  const [phone, setPhone] = useState(client?.phone ?? "");
  const [address, setAddress] = useState(client?.address ?? "");
  const [website, setWebsite] = useState(client?.website ?? "");
  const [error, setError] = useState<string>();

  const values = { email, phone, address, website };
  const setters = { email: setEmail, phone: setPhone, address: setAddress, website: setWebsite };

  const suggestedAcronym = acronymEdited
    ? acronym
    : disambiguateAcronym(deriveAcronym(name || " "), takenAcronyms);

  const save = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) return setError("Name is required.");
    const finalAcronym = normalizeAcronym(acronymEdited ? acronym : suggestedAcronym);
    if (!finalAcronym) return setError("Acronym is required.");

    const opt = (v: string) => (v.trim() === "" ? undefined : v.trim());
    const next: Client = {
      id: client?.id ?? newId(),
      name: trimmedName,
      acronym: finalAcronym,
      createdAt: client?.createdAt ?? new Date().toISOString(),
      ...(opt(email) ? { email: opt(email) } : {}),
      ...(opt(phone) ? { phone: opt(phone) } : {}),
      ...(opt(address) ? { address: opt(address) } : {}),
      ...(opt(website) ? { website: opt(website) } : {}),
    };
    try {
      await saveClient(next);
    } catch (err) {
      // Uniqueness is storage's rule, not this form's: it is the one place
      // that sees every client, including one created since this list loaded.
      if (err instanceof AcronymTakenError) return setError(err.message);
      throw err;
    }
    onSaved();
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>{client ? "Edit client" : "New client"}</h2>

        <label className="field">
          <span>Name</span>
          <input
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(undefined);
            }}
            placeholder="Acme Inc"
          />
        </label>

        <label className="field">
          <span>Acronym (invoice prefix)</span>
          <input
            value={acronymEdited ? acronym : suggestedAcronym}
            onChange={(e) => {
              setAcronymEdited(true);
              setAcronym(e.target.value.toUpperCase());
              setError(undefined);
            }}
            placeholder="AI"
          />
        </label>

        {FIELDS.map(({ key, label }) => (
          <label key={key} className="field">
            <span>{label}</span>
            <input
              value={values[key]}
              onChange={(e) => setters[key](e.target.value)}
              placeholder="optional"
            />
          </label>
        ))}

        {error && <div className="modal-error">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={() => void save()}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
