import { useEffect, useRef, useState } from "react";
import { color, font } from "../tokens";
import type { EditorApi } from "./api";

/** Compact control in the BILL TO block: link/switch/unlink a client. */
export function ClientLink({ api }: { api: EditorApi }) {
  const { invoice, clients, locked } = api;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  if (locked) return null;

  const linked = invoice.clientId
    ? clients.find((c) => c.id === invoice.clientId)
    : undefined;

  if (clients.length === 0) return null;

  return (
    <div ref={rootRef} className="clientlink">
      {linked ? (
        <span className="clientlink-chip">
          <span style={{ color: color.muted }}>Client:</span> {linked.name}
          <button
            type="button"
            title="Unlink client"
            onClick={() => api.unlinkClient()}
          >
            ✕
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="clientlink-open"
          style={{ fontSize: `${font.size.micro}pt` }}
          onClick={() => setOpen((v) => !v)}
        >
          link client
        </button>
      )}
      {open && !linked && (
        <div className="clientlink-menu">
          {clients.map((c) => (
            <button
              key={c.id}
              type="button"
              className="clientlink-item"
              onClick={() => {
                api.linkClient(c.id);
                setOpen(false);
              }}
            >
              <span className="clientlink-acr">{c.acronym}</span>
              {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
