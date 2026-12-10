import { backup, DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SnapshotInfo, SnapshotKind } from "../shared/library";

/**
 * The library's snapshots (PLAN DT2): whole copies of the library file in a
 * folder beside it, made with SQLite's backup API. The utility process owns
 * them, as it owns the library.
 *
 * - **A copy never waits for the engine nor stops it.** It is read through
 *   a read-only connection of its own, in one backup step, on Node's thread
 *   pool: in WAL mode that step reads one consistent state of the file while
 *   the engine goes on writing (probed: 82 MB in 152 ms, the event loop
 *   ticking throughout).
 * - **A snapshot is whole or absent.** It is written under a temporary
 *   name, switched to a single file (no `-wal`), checked with
 *   `quick_check`, and only then renamed to its listed name. A failed copy
 *   leaves nothing; leftovers of a process killed mid-copy are removed on
 *   the next start.
 * - **The file name is the snapshot's record**: its kind and time
 *   (`daily-2026-12-10T09-12-00-000Z.sqlite`). Nothing else lists them.
 * - **Restoring keeps what it replaces.** The library as it was is moved
 *   in as a "before restoring" snapshot, or, if it cannot be read, as an
 *   `unreadable-…` file that is never listed nor deleted.
 */

/** How many of each kind are kept, newest first. */
export const KEEP: Record<SnapshotKind, number> = { daily: 7, manual: 5, "before-restore": 3 };
/** A daily snapshot is due when the newest is older than this. */
export const DAILY_MS = 24 * 60 * 60 * 1000;

/** Pages per backup step: more than any library has (2^31 − 1 pages of 4 KB is 8 TB). */
const ALL_PAGES = 0x7fffffff;

const NAME = /^(daily|manual|before-restore)-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.sqlite$/;
const TEMP_PREFIX = ".partial-";

export class Snapshots {
  readonly folder: string;
  private readonly library: string;
  private readonly now: () => Date;

  constructor(options: { library: string; folder: string; now?: () => Date }) {
    this.library = options.library;
    this.folder = options.folder;
    this.now = options.now ?? (() => new Date());
    mkdirSync(this.folder, { recursive: true });
    // A copy cut short by a killed process.
    for (const f of readdirSync(this.folder)) if (f.startsWith(TEMP_PREFIX)) rmSync(join(this.folder, f), { force: true });
  }

  /** Every snapshot, newest first. */
  list(): SnapshotInfo[] {
    const all: SnapshotInfo[] = [];
    for (const file of readdirSync(this.folder)) {
      const m = NAME.exec(file);
      if (!m) continue;
      const takenAt = `${m[2]}T${m[3]}:${m[4]}:${m[5]}.${m[6]}Z`;
      if (Number.isNaN(Date.parse(takenAt))) continue;
      let bytes: number;
      try {
        bytes = statSync(join(this.folder, file)).size;
      } catch {
        continue; // removed meanwhile
      }
      all.push({ id: file, kind: m[1] as SnapshotKind, takenAt, bytes });
    }
    return all.sort((a, b) => (a.takenAt < b.takenAt ? 1 : a.takenAt > b.takenAt ? -1 : a.id < b.id ? 1 : -1));
  }

  /** Whether a daily snapshot is due: none yet, or the newest is a day old. */
  due(): boolean {
    const newest = this.list().find((s) => s.kind === "daily");
    return newest === undefined || this.now().getTime() - Date.parse(newest.takenAt) >= DAILY_MS;
  }

  /**
   * Copies the library, open or closed, into a new snapshot of `kind`, then
   * lets the oldest of that kind go. Throws, leaving no file, if the copy
   * fails or does not check out.
   */
  async take(kind: SnapshotKind): Promise<SnapshotInfo> {
    const temp = join(this.folder, `${TEMP_PREFIX}${crypto.randomUUID()}.sqlite`);
    try {
      const source = new DatabaseSync(this.library, { readOnly: true });
      try {
        // One step (every page: the rate is pages per step): one consistent
        // state of the file. Not -1, SQLite's "all": Electron's Node (24)
        // refuses anything but a positive integer, where Node 22 took it.
        await backup(source, temp, { rate: ALL_PAGES });
      } finally {
        source.close();
      }
      const copy = new DatabaseSync(temp);
      try {
        copy.exec("PRAGMA journal_mode = DELETE");
        const check = copy.prepare("PRAGMA quick_check").get()?.["quick_check"];
        if (check !== "ok") throw new Error(`the copy does not check out (${String(check)})`);
      } finally {
        copy.close();
      }
      const id = this.freeName(kind);
      renameSync(temp, join(this.folder, id));
      this.prune(kind);
      const info = this.list().find((s) => s.id === id);
      if (!info) throw new Error("the copy went missing once made");
      return info;
    } catch (err) {
      for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(temp + suffix, { force: true });
      throw new Error(`The snapshot could not be made: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** The snapshot's file, if `id` names one listed (never a path from elsewhere). */
  file(id: string): string | undefined {
    return this.list().some((s) => s.id === id) ? join(this.folder, id) : undefined;
  }

  /**
   * Puts snapshot `id` in the library's place. **The library must be
   * closed.** What was there is kept: as a "before restoring" snapshot if
   * it reads, else moved in as `unreadable-…` (its `-wal` beside it). The
   * snapshot itself stays listed. Returns the kept file, if any, so its
   * issued documents can be carried over.
   */
  replaceLibrary(id: string): { kept: string | undefined; unreadable: boolean } {
    const source = this.check(id);

    let kept: string | undefined;
    let unreadable = false;
    if (existsSync(this.library)) {
      unreadable = readable(this.library, true) !== "ok";
      kept = join(this.folder, unreadable ? this.freeName("unreadable") : this.freeName("before-restore"));
      // Moved, not copied: the same folder tree, so a rename. Its WAL goes with it.
      for (const suffix of ["-wal", "-shm"]) if (existsSync(this.library + suffix)) renameSync(this.library + suffix, kept + suffix);
      renameSync(this.library, kept);
      if (!unreadable) this.prune("before-restore");
    }
    const temp = `${this.library}${TEMP_PREFIX}restore`;
    try {
      copyFileSync(source, temp);
      renameSync(temp, this.library);
    } catch (err) {
      // The library must not be left missing (an empty one would open in its
      // place): what was there goes back.
      rmSync(temp, { force: true });
      if (kept) {
        renameSync(kept, this.library);
        for (const suffix of ["-wal", "-shm"]) if (existsSync(kept + suffix)) renameSync(kept + suffix, this.library + suffix);
      }
      throw new Error(`The snapshot could not be put in place: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { kept, unreadable };
  }

  /**
   * Makes `file` (a snapshot kept by `replaceLibrary`, opened since as a
   * library) one file again, as every snapshot is: out of WAL mode.
   */
  seal(file: string): void {
    const db = new DatabaseSync(file);
    try {
      db.exec("PRAGMA journal_mode = DELETE");
    } finally {
      db.close();
    }
  }

  /** Throws unless snapshot `id` is listed and reads as a database; returns its file. */
  check(id: string): string {
    const source = this.file(id);
    if (!source) throw new Error("That snapshot is no longer there");
    const check = readable(source, false);
    if (check !== "ok") throw new Error(`That snapshot cannot be read (${check}); choose another`);
    return source;
  }

  private freeName(kind: SnapshotKind | "unreadable"): string {
    const stamp = this.now().toISOString().replace(/:/g, "-").replace(".", "-");
    let id = `${kind}-${stamp}.sqlite`;
    // Two in one millisecond: the later one a millisecond on.
    for (let ms = 1; existsSync(join(this.folder, id)); ms++) {
      id = `${kind}-${new Date(this.now().getTime() + ms).toISOString().replace(/:/g, "-").replace(".", "-")}.sqlite`;
    }
    return id;
  }

  private prune(kind: SnapshotKind): void {
    for (const s of this.list().filter((x) => x.kind === kind).slice(KEEP[kind])) rmSync(join(this.folder, s.id), { force: true });
  }
}

/**
 * "ok", or why the file cannot be read as a database.
 *
 * `readOnly` for the library: a read-write connection would roll a hot
 * journal back, and on a file that is not a database it deletes the `-wal`
 * beside it (probed) — the last writes, perhaps, of a library that must be
 * kept as it is. A read-only one leaves a `-wal` and `-shm` behind on a
 * file in WAL mode; the library's move takes them along. Read-write for a
 * snapshot (ours, one file): it leaves nothing in the folder.
 */
function readable(file: string, readOnly: boolean): string {
  try {
    const db = new DatabaseSync(file, { readOnly });
    try {
      return String(db.prepare("PRAGMA quick_check").get()?.["quick_check"] ?? "no answer");
    } finally {
      db.close();
    }
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
