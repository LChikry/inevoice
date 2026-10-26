import { useRef, useState } from "react";

/*
 * The whole screen while stored data cannot be used. Every other screen reads
 * stored data, so none is shown: an empty Home would read as "your invoices
 * are gone" when they are not.
 *
 * Focus starts on the primary button, which is described by the heading and
 * the text — so a screen reader says what happened, not only "Try again".
 */

function TryAgain({ describedBy }: { describedBy: string }) {
  return (
    <button
      type="button"
      className="btn-primary"
      autoFocus
      aria-describedby={describedBy}
      onClick={() => window.location.reload()}
    >
      Try again
    </button>
  );
}

export function StorageError({ details }: { details: string }) {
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

  return (
    <main className="storage-state">
      <h1 id="storage-state-title">Inevoice could not open your data</h1>
      <p id="storage-state-body">
        Nothing was deleted. Try again — closing any other Inevoice tabs first can help. If it
        keeps happening, copy the details below into a bug report.
      </p>
      <pre className="storage-state-details" ref={detailsRef}>
        {details}
      </pre>
      <div className="storage-state-actions">
        <TryAgain describedBy="storage-state-title storage-state-body" />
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

/** Another tab or window holds the data open; the move waits for it, and so does this. */
export function StorageBlocked() {
  return (
    <main className="storage-state">
      <h1 id="storage-state-title">Waiting for another tab</h1>
      <p id="storage-state-body">
        Your data is open in another tab or window of this app, maybe an older version, and has
        to be updated before it can be used here. Close those tabs or windows; this page carries
        on by itself. Nothing has been changed or deleted.
      </p>
      <div className="storage-state-actions">
        <TryAgain describedBy="storage-state-title storage-state-body" />
      </div>
    </main>
  );
}
