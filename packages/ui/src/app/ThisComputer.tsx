import { useRef, useState } from "react";
import { revealLabel, taken as when, useComputer, useLibraryStatus, type ComputerLibrary, type LibraryStatus, type Outcome, type SnapshotInfo } from "./computer";

/**
 * **This computer** (desktop, PLAN DT2), at the end of Settings: the
 * library's snapshots — a copy a day, kept a week — with Restore, and the
 * issued-PDF folder. Renders nothing on the web.
 *
 * Restoring replaces the whole library, so it asks once, in the row (it is
 * undone by restoring the "before restoring" snapshot it makes, but that is
 * not an undo the user would find). Every other action here is immediate.
 */
export function ThisComputer() {
  const computer = useComputer();
  const status = useLibraryStatus();
  if (!computer) return null;
  return (
    <section className="card" aria-labelledby="this-computer">
      <h2 id="this-computer">This computer</h2>
      {status ? (
        <>
          <PdfFolderSettings computer={computer} status={status} />
          <SnapshotList computer={computer} status={status} />
        </>
      ) : (
        <p className="card-note">Reading the snapshots…</p>
      )}
    </section>
  );
}

function PdfFolderSettings({ computer, status }: { computer: ComputerLibrary; status: LibraryStatus }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const folder = status.pdfFolder;
  const act = async (go: () => Promise<Outcome>) => {
    setBusy(true);
    setProblem(undefined);
    const r = await go();
    setBusy(false);
    if (!r.ok) setProblem(r.message);
  };
  return (
    <fieldset className="subcard">
      <legend>Issued PDFs</legend>
      {folder.path === null ? (
        <p className="card-note">
          Inevoice keeps every issued invoice's PDF in your library. It can also save a copy of each in a folder you choose, by
          year — for your files or your accountant.
        </p>
      ) : (
        <p className="card-note">
          A copy of each issued invoice's PDF is saved in <span className="computer-path">{folder.path}</span>, in a folder per
          year{folder.last ? <>; the last one saved: {folder.last}</> : null}.
        </p>
      )}
      {folder.problem ? (
        <p className="computer-problem" role="alert">
          {folder.problem}
        </p>
      ) : null}
      {problem ? (
        <p className="computer-problem" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="computer-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void act(() => computer.choosePdfFolder())}>
          {folder.path === null ? "Choose a folder…" : "Change folder…"}
        </button>
        {folder.path !== null ? (
          <>
            <button type="button" className="btn btn-quiet" aria-label={`${revealLabel(computer.platform)}: the issued-PDF folder`} onClick={() => computer.showFolder("pdf")}>
              {revealLabel(computer.platform)}
            </button>
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void act(() => computer.stopPdfFolder())}>
              Stop saving copies
            </button>
          </>
        ) : null}
      </div>
    </fieldset>
  );
}

const KIND: Record<SnapshotInfo["kind"], string> = {
  daily: "Daily",
  manual: "Taken by you",
  "before-restore": "Before restoring",
};

function SnapshotList({ computer, status }: { computer: ComputerLibrary; status: LibraryStatus }) {
  const [busy, setBusy] = useState<"take" | string | undefined>();
  const [asking, setAsking] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [taken, setTaken] = useState<string | undefined>();
  // Each row's "Restore…", so focus goes back to it when its question is cancelled.
  const openers = useRef(new Map<string, HTMLButtonElement>());
  const take = async () => {
    setBusy("take");
    setProblem(undefined);
    setTaken(undefined);
    // A failure is the status's `snapshotProblem`, shown below: not said twice.
    const r = await computer.takeSnapshot();
    setBusy(undefined);
    if (r.ok) setTaken("Snapshot taken.");
  };
  const cancel = (id: string) => {
    setAsking(undefined);
    requestAnimationFrame(() => openers.current.get(id)?.focus());
  };
  const restore = async (s: SnapshotInfo) => {
    setBusy(s.id);
    setProblem(undefined);
    const r = await computer.restoreSnapshot(s.id);
    // On success the window reloads on the restored library.
    setBusy(undefined);
    setAsking(undefined);
    if (!r.ok) setProblem(r.message);
  };
  return (
    <fieldset className="subcard">
      <legend>Snapshots</legend>
      <p className="card-note">
        Once a day Inevoice copies your whole library into a folder on this computer and keeps the last week. Restoring one puts
        your library back as it was then. Snapshots stay on this computer: to keep a copy elsewhere, use Back up on Documents.
      </p>
      {status.restoreProblem ? (
        <p className="computer-problem" role="alert">
          {status.restoreProblem}
        </p>
      ) : null}
      {status.snapshotProblem ? (
        <p className="computer-problem" role="alert">
          {status.snapshotProblem}
        </p>
      ) : null}
      {problem ? (
        <p className="computer-problem" role="alert">
          {problem}
        </p>
      ) : null}
      {status.snapshots.length === 0 ? (
        <p className="card-note">No snapshot yet: the first is made a few seconds after Inevoice starts.</p>
      ) : (
        <ul className="snapshot-list" aria-label="Snapshots, newest first">
          {status.snapshots.map((s) => (
            <li key={s.id} className="snapshot-row">
              <span className="snapshot-when">{when(s.takenAt)}</span>
              <span className="snapshot-meta">
                {KIND[s.kind]} · {size(s.bytes)}
              </span>
              {asking === s.id ? (
                <span
                  className="snapshot-confirm"
                  role="group"
                  aria-label={`Restore the snapshot of ${when(s.takenAt)}`}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && busy === undefined) {
                      e.preventDefault();
                      cancel(s.id);
                    }
                  }}
                >
                  <span className="snapshot-question" id={`ask-${s.id}`}>
                    Put your library back as it was on {when(s.takenAt)}? Drafts, clients and settings changed since go back too.
                    Invoices issued since are kept, and your library as it is now is saved as a “Before restoring” snapshot.
                  </span>
                  <button type="button" className="btn btn-primary" disabled={busy !== undefined} onClick={() => void restore(s)}>
                    {busy === s.id ? "Restoring…" : "Restore"}
                  </button>
                  {/* The safe answer has the focus: a reflexive Enter does not replace the library. */}
                  <button type="button" className="btn" autoFocus aria-describedby={`ask-${s.id}`} disabled={busy !== undefined} onClick={() => cancel(s.id)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-quiet"
                  ref={(el) => void (el ? openers.current.set(s.id, el) : openers.current.delete(s.id))}
                  aria-label={`Restore the snapshot of ${when(s.takenAt)} (${KIND[s.kind].toLowerCase()})…`}
                  disabled={busy !== undefined}
                  onClick={() => setAsking(s.id)}
                >
                  Restore…
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="computer-actions">
        <button type="button" className="btn" disabled={busy !== undefined} onClick={() => void take()}>
          {busy === "take" ? "Taking a snapshot…" : "Take a snapshot now"}
        </button>
        <button type="button" className="btn btn-quiet" aria-label={`${revealLabel(computer.platform)}: the snapshots folder`} onClick={() => computer.showFolder("snapshots")}>
          {revealLabel(computer.platform)}
        </button>
        <span className="card-note" role="status">
          {taken}
        </span>
      </div>
    </fieldset>
  );
}

/**
 * After a restore (the window has reloaded on the restored library): what
 * happened, on whatever screen the user is, with the way back — restoring
 * the "Before restoring" snapshot the restore made. Until dismissed (per
 * restore, for this window's session).
 */
export function RestoredNotice() {
  const computer = useComputer();
  const status = useLibraryStatus();
  const restored = status?.restored;
  const key = restored ? `inevoice:restored-seen:${restored.at}` : undefined;
  const [dismissed, setDismissed] = useState(() => (key ? sessionStorage.getItem(key) !== null : false));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  if (!computer || !restored || !key || dismissed || sessionStorage.getItem(key) !== null) return null;
  const before = status.snapshots.find((s) => s.kind === "before-restore" && s.takenAt >= restored.at);
  const undo = async () => {
    if (!before) return;
    setBusy(true);
    setProblem(undefined);
    const r = await computer.restoreSnapshot(before.id);
    setBusy(false);
    if (!r.ok) setProblem(r.message);
  };
  const n = restored.carried;
  return (
    <section className="restored-notice" aria-label="Library restored">
      <p>
        Your library was put back as it was on {when(restored.takenAt)}.
        {n > 0 ? ` ${n} ${n === 1 ? "document" : "documents"} issued since ${n === 1 ? "was" : "were"} kept.` : ""}
      </p>
      {restored.problems.length > 0 ? (
        <>
          <p>Some of what was issued since could not be kept; it is still in the “Before restoring” snapshot:</p>
          <ul>
            {restored.problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </>
      ) : null}
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="computer-actions">
        {before ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void undo()}>
            {busy ? "Undoing…" : "Undo restore"}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-quiet"
          disabled={busy}
          onClick={() => {
            sessionStorage.setItem(key, "1");
            setDismissed(true);
          }}
        >
          Dismiss
        </button>
      </div>
    </section>
  );
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
