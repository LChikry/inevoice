import { useEffect, useRef, useState } from "react";
import {
  annexLetter,
  base64Size,
  oversizeWarning,
  type AnnexBytes,
} from "@invoice-maker/core";
import type { EditorApi } from "@invoice-maker/templates";
import { useAnnexBytes } from "../data";
import { useUi } from "../ui/Dialogs";
import { firstPageThumbnail } from "./thumbnail";

/**
 * First-page thumbnails, by annex id. An annex's bytes never change, so each
 * is rendered once however often the bytes map is refetched.
 */
function useThumbnails(annexBytes: AnnexBytes): Record<string, string> {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const requested = useRef(new Set<string>());
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    for (const [id, blob] of annexBytes) {
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      void blob
        .arrayBuffer()
        .then((buf) => firstPageThumbnail(new Uint8Array(buf)))
        .then((url) => {
          if (alive.current) setThumbs((t) => ({ ...t, [id]: url }));
        })
        .catch(() => {
          /* leave the placeholder */
        });
    }
  }, [annexBytes]);

  return thumbs;
}

export function AnnexPanel({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const annexes = invoice.annexes;
  const fileRef = useRef<HTMLInputElement>(null);
  const ui = useUi();

  // The PDFs are stored apart from the invoice; only this panel needs them.
  const { annexBytes } = useAnnexBytes(invoice.id);
  const thumbs = useThumbnails(annexBytes);

  // Sizes are on the record, so the warning needs no PDF. They are raw bytes;
  // the limit is on the backup they turn into.
  const totalBytes = annexes.reduce((n, a) => n + a.sizeBytes, 0);
  const sizeWarning = oversizeWarning(
    "A JSON backup of this invoice would be",
    base64Size(totalBytes),
  );

  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    const rejected: string[] = [];
    for (const file of Array.from(files)) {
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        rejected.push(file.name);
        continue;
      }
      const buf = await file.arrayBuffer();
      api.addAnnex({
        title: file.name.replace(/\.pdf$/i, ""),
        fileName: file.name,
        data: new Blob([buf], { type: "application/pdf" }),
      });
    }
    // One message for the whole selection: dropping six images used to mean
    // dismissing six blocking alerts before seeing the PDFs that did attach.
    if (rejected.length > 0) {
      ui.toast(
        `Only PDF annexes are supported — skipped ${rejected.join(", ")}.`,
        6_000,
      );
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <aside className="annex-panel">
      <div className="annex-head">
        <span className="annex-title">Annexes</span>
        <span className="annex-count">{annexes.length}</span>
      </div>

      <div className="annex-list">
        {annexes.map((a, i) => (
          <div key={a.id} className="annex-card">
            <div className="annex-thumb">
              {thumbs[a.id] ? (
                <img src={thumbs[a.id]} alt={`Annex ${annexLetter(i)}`} />
              ) : (
                <span className="annex-thumb-ph">PDF</span>
              )}
              <span className="annex-letter">{annexLetter(i)}</span>
            </div>
            <div className="annex-meta">
              <input
                className="annex-name"
                value={a.title}
                disabled={locked}
                placeholder={a.fileName}
                onChange={(e) => api.retitleAnnex(a.id, e.target.value)}
              />
              <div className="annex-file">{a.fileName}</div>
              {!locked && (
                <div className="annex-actions">
                  <button
                    type="button"
                    disabled={i === 0}
                    title="Move up"
                    onClick={() => api.moveAnnex(a.id, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={i === annexes.length - 1}
                    title="Move down"
                    onClick={() => api.moveAnnex(a.id, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="annex-del"
                    title="Remove annex"
                    onClick={() => api.removeAnnex(a.id)}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}

        {annexes.length === 0 && (
          <div className="annex-empty">
            No annexes yet. Add PDF attachments and cite them from line items.
          </div>
        )}
      </div>

      {sizeWarning && <div className="annex-warn">{sizeWarning}</div>}

      {!locked && (
        <button
          type="button"
          className="annex-add"
          onClick={() => fileRef.current?.click()}
        >
          + annex
        </button>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        onChange={(e) => void onFiles(e.target.files)}
      />
    </aside>
  );
}
