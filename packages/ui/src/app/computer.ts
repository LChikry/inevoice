import { createContext, useContext, useEffect, useState } from "react";

/**
 * What the desktop app offers beyond the engine (PLAN DT2): the library's
 * snapshots and the issued-PDF folder, on this computer. The web app has
 * none of it and provides nothing: every view that uses it renders nothing
 * without it. The desktop's preload implements it over IPC; no record
 * travels it — snapshot and folder status only.
 */

export type SnapshotKind = "daily" | "manual" | "before-restore";

/** One snapshot: a whole copy of the library file, named by its kind and time. */
export interface SnapshotInfo {
  /** Its file name in the snapshots folder; what `restoreSnapshot` takes. */
  id: string;
  kind: SnapshotKind;
  /** ISO time (UTC) it was taken. */
  takenAt: string;
  bytes: number;
}

export interface LibraryStatus {
  /** Newest first. */
  snapshots: SnapshotInfo[];
  /** Why the last snapshot failed, if it did (cleared by the next one made). */
  snapshotProblem?: string | undefined;
  pdfFolder: {
    /** Absolute; null: issued PDFs are not copied anywhere. */
    path: string | null;
    /** Why the last write failed, with a next step. */
    problem?: string | undefined;
    /** The last file written, relative to the folder. */
    last?: string | undefined;
  };
  /** The last restore since the app started: when, the snapshot's time, the documents issued since that were kept. */
  restored?: { at: string; takenAt: string; carried: number; problems: string[] } | undefined;
  /** Why the last restore failed (the windows reload either way, so it is said here). */
  restoreProblem?: string | undefined;
}

export type Outcome = { ok: true } | { ok: false; message: string };

export interface ComputerLibrary {
  readonly platform: "darwin" | "win32" | "linux";
  status(): Promise<LibraryStatus>;
  onStatus(listener: (status: LibraryStatus) => void): () => void;
  takeSnapshot(): Promise<Outcome>;
  /** Replaces the library with snapshot `id`; on success every window reloads on it. */
  restoreSnapshot(id: string): Promise<Outcome>;
  /** Opens the system's folder chooser; resolves once chosen (or cancelled: ok, nothing changed). */
  choosePdfFolder(): Promise<Outcome>;
  stopPdfFolder(): Promise<Outcome>;
  /** Opens the folder in Finder, Explorer or the file manager. */
  showFolder(which: "snapshots" | "pdf"): void;
}

export const ComputerContext = createContext<ComputerLibrary | undefined>(undefined);

/** The desktop's library services, or undefined (the web). */
export function useComputer(): ComputerLibrary | undefined {
  return useContext(ComputerContext);
}

/** The status, kept current; undefined until it first arrives (or on the web). */
export function useLibraryStatus(): LibraryStatus | undefined {
  const computer = useComputer();
  const [status, setStatus] = useState<LibraryStatus | undefined>();
  useEffect(() => {
    if (!computer) return;
    let live = true;
    const off = computer.onStatus((s) => live && setStatus(s));
    void computer.status().then((s) => live && setStatus((now) => now ?? s));
    return () => {
      live = false;
      off();
    };
  }, [computer]);
  return status;
}

/** "Show in Finder" and its counterparts. */
export function revealLabel(platform: ComputerLibrary["platform"]): string {
  return platform === "darwin" ? "Show in Finder" : platform === "win32" ? "Show in Explorer" : "Open the folder";
}

/**
 * On the "could not open your data" screen (desktop): the newest snapshot,
 * as that screen's way out. The unreadable library is moved into the
 * snapshots folder, never deleted. Undefined on the web, or with no snapshot.
 */
export function useSnapshotRecovery():
  | { taken: string; busy: boolean; problem: string | undefined; restore: () => void; reveal: { label: string; go: () => void } }
  | undefined {
  const computer = useComputer();
  const status = useLibraryStatus();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const newest = status?.snapshots[0];
  if (!computer || !newest) return undefined;
  return {
    taken: taken(newest.takenAt),
    busy,
    problem: problem ?? status?.restoreProblem,
    restore: () => {
      setBusy(true);
      setProblem(undefined);
      void computer.restoreSnapshot(newest.id).then((r) => {
        // On success the window reloads.
        setBusy(false);
        if (!r.ok) setProblem(r.message);
      });
    },
    reveal: { label: `${revealLabel(computer.platform)}`, go: () => computer.showFolder("snapshots") },
  };
}

// The UI is in English (en-GB, as Settings' months); the time is local.
const TAKEN = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export function taken(iso: string): string {
  return TAKEN.format(new Date(iso));
}
