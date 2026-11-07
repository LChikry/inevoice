import type { ImportReport } from "@inevoice/engine";
import { useEffect, useRef, useState } from "react";
import { useCommand } from "../engine";
import { saveFile } from "../save";

/**
 * **Back up and import** (task M5), on Home: "Back up" saves the whole
 * library as one file; "Import…" reads a backup or an `.invoice` package
 * back in and says what it did — records added, records already here, files
 * stored, and each part left out with why. Importing never fails as a whole
 * for one bad part.
 */
/**
 * A restore's report, handed from the first-run screen (which goes away as
 * soon as the restored business arrives) to Home, which shows it.
 */
let handedOn: ImportReport | undefined;
const handOnListeners = new Set<(r: ImportReport) => void>();
function handOn(r: ImportReport): void {
  // Home is usually there already: the restored records reach it before the import's answer does.
  if (handOnListeners.size > 0) for (const l of handOnListeners) l(r);
  else handedOn = r;
}

export function LibraryFiles({ restoreOnly = false }: { restoreOnly?: boolean }) {
  const run = useCommand({ ownsErrors: true });
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"backup" | "import" | undefined>();
  const [report, setReport] = useState<ImportReport | undefined>(() => {
    const r = restoreOnly ? undefined : handedOn;
    if (!restoreOnly) handedOn = undefined;
    return r;
  });
  useEffect(() => {
    if (restoreOnly) return;
    handOnListeners.add(setReport);
    return () => void handOnListeners.delete(setReport);
  }, [restoreOnly]);

  const backup = async () => {
    setBusy("backup");
    setRefusal(undefined);
    const r = await run({ type: "exportLibrary" });
    setBusy(undefined);
    if (!r.ok) setRefusal(`The backup could not be made: ${r.error.message}. Try again; nothing in the library was changed.`);
    if (r.ok) saveFile(r.value as Blob, `Inevoice backup ${new Date().toISOString().slice(0, 10)}.zip`);
  };

  const [refusal, setRefusal] = useState<string | undefined>();
  const importFile = async (file: File) => {
    setBusy("import");
    setReport(undefined);
    setRefusal(undefined);
    const r = await run({ type: "importArchive", file });
    setBusy(undefined);
    if (!r.ok) setRefusal(`“${file.name}” could not be imported: ${r.error.message}. Choose an Inevoice backup (.zip) or an .invoice file.`);
    if (r.ok) {
      if (restoreOnly) handOn(r.value as ImportReport);
      setReport(r.value as ImportReport);
    }
  };

  return (
    <>
      {restoreOnly ? null : (
        <button type="button" className="btn btn-quiet" disabled={busy !== undefined} onClick={() => void backup()}>
          {busy === "backup" ? "Backing up…" : "Back up"}
        </button>
      )}
      <button type="button" className="btn btn-quiet" disabled={busy !== undefined} onClick={() => input.current?.click()}>
        {busy === "import" ? "Importing…" : restoreOnly ? "Restore from a backup…" : "Import…"}
      </button>
      <input
        ref={input}
        type="file"
        accept=".zip,.invoice,application/zip"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importFile(file);
        }}
      />
      {report ? <ImportSummary report={report} onClose={() => setReport(undefined)} /> : null}
      {refusal ? (
        <p className="import-report" role="alert">
          {refusal}{" "}
          <button type="button" className="btn btn-quiet" onClick={() => setRefusal(undefined)}>
            Dismiss
          </button>
        </p>
      ) : null}
    </>
  );
}

function ImportSummary({ report, onClose }: { report: ImportReport; onClose: () => void }) {
  const what = report.kind === "backup" ? "backup" : "document";
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <section className="import-report" role="status" aria-label="Import result">
      <p>
        Read the {what}: {plural(report.added, "record", "records")} added or updated
        {report.files > 0 ? `, ${plural(report.files, "file", "files")} stored` : ""}
        {report.unchanged > 0 ? `; ${plural(report.unchanged, "record was", "records were")} already here` : ""}.
      </p>
      {report.notices.map((n) => (
        <p key={n}>{n}</p>
      ))}
      {report.problems.length > 0 ? (
        <>
          <p>{plural(report.problems.length, "part was", "parts were")} left out:</p>
          <ul>
            {report.problems.map((p, i) => (
              <li key={i}>
                <code>{p.entry}</code> — {p.message}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <button type="button" className="btn btn-quiet" onClick={onClose}>
        Dismiss
      </button>
    </section>
  );
}
