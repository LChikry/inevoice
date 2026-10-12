import { useEffect, useRef, useState } from "react";
import { annexLetter } from "@invoice-maker/core";
import type { EditorApi } from "./api";

/** Small "cite" affordance opening a multi-select of the invoice's annexes. */
export function CitationPicker({ api, itemId }: { api: EditorApi; itemId: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const item = api.invoice.items.find((i) => i.id === itemId);
  if (!item) return null;

  return (
    <span ref={rootRef} className="cite-picker">
      <button
        type="button"
        className="cite-btn"
        title="Cite annexes"
        onClick={() => setOpen((v) => !v)}
      >
        cite
      </button>
      {open && (
        <span className="cite-menu">
          {api.invoice.attachments.map((a, i) => {
            const checked = item.annexRefs.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                className={`cite-option ${checked ? "on" : ""}`}
                onClick={() => api.toggleCitation(itemId, a.id)}
              >
                <span className="cite-check">{checked ? "✓" : ""}</span>
                <span className="cite-letter">{annexLetter(i)}</span>
                <span className="cite-title">{a.title || a.fileName}</span>
              </button>
            );
          })}
        </span>
      )}
    </span>
  );
}
