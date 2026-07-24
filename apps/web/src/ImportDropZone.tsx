import { useEffect, useState } from "react";
import type { Invoice } from "@invoice-maker/core";
import { importFromFile, type ImportResult } from "./backup";

function summarize(r: ImportResult): string {
  const parts: string[] = [];
  if (r.invoices) parts.push(`${r.invoices} invoice${r.invoices === 1 ? "" : "s"}`);
  if (r.clients) parts.push(`${r.clients} client${r.clients === 1 ? "" : "s"}`);
  if (r.profile) parts.push("profile");
  let msg = parts.length ? `Imported ${parts.join(", ")}.` : "Nothing imported.";
  if (r.duplicated) msg += ` ${r.duplicated} duplicated with a new id (id collision).`;
  if (r.skipped) msg += ` ${r.skipped} skipped.`;
  return msg;
}

/** Whole-window drag-and-drop import of .json / .jsonl backups. */
export function ImportDropZone() {
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string>();

  useEffect(() => {
    let depth = 0;

    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []).filter((f) =>
        /\.(json|jsonl)$/i.test(f.name),
      );
      if (files.length === 0) {
        setToast("Drop a .json or .jsonl backup file.");
        setTimeout(() => setToast(undefined), 3000);
        return;
      }
      try {
        const totals: ImportResult = {
          invoices: 0,
          clients: 0,
          profile: false,
          duplicated: 0,
          skipped: 0,
        };
        for (const file of files) {
          const r = await importFromFile(file, {
            onCollision: (inv: Invoice) =>
              confirm(
                `Invoice ${inv.number ?? inv.id.slice(0, 8)} already exists. ` +
                  `Import as a duplicate with a new id? (Cancel to skip.)`,
              )
                ? "duplicate"
                : "skip",
          });
          totals.invoices += r.invoices;
          totals.clients += r.clients;
          totals.profile ||= r.profile;
          totals.duplicated += r.duplicated;
          totals.skipped += r.skipped;
        }
        setToast(summarize(totals));
        setTimeout(() => location.reload(), 900);
      } catch (err) {
        setToast(`Import failed: ${err instanceof Error ? err.message : err}`);
        setTimeout(() => setToast(undefined), 4000);
      }
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return (
    <>
      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card">Drop a .json or .jsonl backup to import</div>
        </div>
      )}
      {toast && <div className="import-toast">{toast}</div>}
    </>
  );
}
