import { useRef, useState } from "react";
import { useSnapshotRecovery } from "./computer";

/*
 * The whole screen while stored data cannot be used. Every other screen reads
 * stored data, so none is shown: an empty Home would read as "your invoices
 * are gone" when they are not.
 *
 * Focus starts on the primary button, which is described by the heading and
 * the text — so a screen reader says what happened, not only "Try again".
 */

function TryAgain({ describedBy, primary, disabled }: { describedBy: string; primary: boolean; disabled: boolean }) {
  return (
    <button
      type="button"
      className={primary ? "btn-primary" : "btn-ghost"}
      autoFocus={primary}
      aria-describedby={primary ? describedBy : undefined}
      disabled={disabled}
      onClick={() => window.location.reload()}
    >
      Try again
    </button>
  );
}

/**
 * `hint`: what may help on this platform, before "Try again" (the web: other
 * tabs holding the library; desktop: nothing).
 */
export function StorageError({ details, hint }: { details: string; hint?: string }) {
  const detailsRef = useRef<HTMLPreElement>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "selected">("idle");
  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(details);
      setCopy("copied");
    } catch {
      // No clipboard (an insecure page, a denied permission): select the
      // text instead, so a copy shortcut takes it — and say so.
      const pre = detailsRef.current;
      if (pre) window.getSelection()?.selectAllChildren(pre);
      setCopy("selected");
    }
  };

  // Desktop, with a snapshot: restoring it is the way out ("Try again" cannot mend a damaged file).
  const recovery = useSnapshotRecovery();
  return (
    <main className="storage-state">
      <h1 id="storage-state-title">Inevoice could not open your data</h1>
      {recovery ? (
        <p id="storage-state-body">
          Nothing was deleted. Inevoice made a snapshot of your library on {recovery.taken}: restoring it opens your library as
          it was then, and the file that could not be opened is kept with the snapshots.
        </p>
      ) : (
        <p id="storage-state-body">
          Nothing was deleted. Try again{hint ? ` — ${hint}` : ""}. If it keeps happening, copy the details below into a bug report.
        </p>
      )}
      {recovery?.problem ? <p role="alert">{recovery.problem}</p> : null}
      <div className="storage-state-actions">
        {recovery ? (
          <button
            type="button"
            className="btn-primary"
            autoFocus
            aria-describedby="storage-state-title storage-state-body"
            disabled={recovery.busy}
            onClick={recovery.restore}
          >
            {recovery.busy ? "Restoring…" : "Restore this snapshot"}
          </button>
        ) : null}
        <TryAgain describedBy="storage-state-title storage-state-body" primary={!recovery} disabled={recovery?.busy ?? false} />
        {recovery ? (
          <button type="button" className="btn-ghost" aria-label={`${recovery.reveal.label}: the snapshots folder`} onClick={recovery.reveal.go}>
            {recovery.reveal.label}
          </button>
        ) : null}
      </div>
      <pre className="storage-state-details" ref={detailsRef}>
        {details}
      </pre>
      <div className="storage-state-actions">
        <button type="button" className="btn-ghost" onClick={() => void copyDetails()}>
          {copy === "copied"
            ? "Copied"
            : copy === "selected"
              ? "Selected — press Ctrl/Cmd+C"
              : "Copy details"}
        </button>
      </div>
    </main>
  );
}
