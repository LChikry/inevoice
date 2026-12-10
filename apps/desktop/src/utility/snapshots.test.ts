import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DAILY_MS, KEEP, Snapshots } from "./snapshots";

let dir: string;
let library: string;
let folder: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "inevoice-snapshots-")));
  library = join(dir, "library.sqlite");
  folder = join(dir, "Snapshots");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A library in WAL mode, as SqliteStorage leaves it, with `rows` rows, left open. */
function open(rows: number): DatabaseSync {
  const db = new DatabaseSync(library);
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)");
  const insert = db.prepare("INSERT INTO t (v) VALUES (?)");
  for (let i = 0; i < rows; i++) insert.run(`row ${i}`);
  return db;
}
const count = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  const n = db.prepare("SELECT count(*) AS n FROM t").get()?.["n"];
  db.close();
  return n;
};

describe("snapshots", () => {
  it("copies the library while it is open and written, whole, into one file", async () => {
    const db = open(500);
    const clock = { t: Date.parse("2026-12-10T09:12:00.000Z") };
    const s = new Snapshots({ library, folder, now: () => new Date(clock.t) });
    const taking = s.take("daily");
    db.prepare("INSERT INTO t (v) VALUES ('meanwhile')").run();
    const info = await taking;
    expect(info).toMatchObject({ id: "daily-2026-12-10T09-12-00-000Z.sqlite", kind: "daily", takenAt: "2026-12-10T09:12:00.000Z" });
    expect(info.bytes).toBeGreaterThan(0);
    // One consistent state: the rows before, with or without the one written meanwhile.
    expect([500, 501]).toContain(count(join(folder, info.id)));
    expect(readdirSync(folder)).toEqual([info.id]); // no -wal, no temporary file
    db.close();
  });

  it("is due when there is none, or the newest daily one is a day old", async () => {
    open(1).close();
    const clock = { t: Date.parse("2026-12-10T09:00:00.000Z") };
    const s = new Snapshots({ library, folder, now: () => new Date(clock.t) });
    expect(s.due()).toBe(true);
    await s.take("daily");
    expect(s.due()).toBe(false);
    await s.take("manual");
    clock.t += DAILY_MS - 1;
    expect(s.due()).toBe(false);
    clock.t += 1;
    expect(s.due()).toBe(true);
  });

  it("keeps the newest of each kind, and lists them newest first", async () => {
    open(1).close();
    const clock = { t: Date.parse("2026-12-01T09:00:00.000Z") };
    const s = new Snapshots({ library, folder, now: () => new Date(clock.t) });
    for (let i = 0; i < KEEP.daily + 2; i++) {
      await s.take("daily");
      clock.t += DAILY_MS;
    }
    await s.take("manual");
    const list = s.list();
    expect(list.filter((x) => x.kind === "daily")).toHaveLength(KEEP.daily);
    expect(list[0]!.kind).toBe("manual");
    expect(list.map((x) => x.takenAt)).toEqual([...list.map((x) => x.takenAt)].sort().reverse());
    // The two oldest went.
    expect(list.some((x) => x.takenAt.startsWith("2026-12-01") || x.takenAt.startsWith("2026-12-02"))).toBe(false);
  });

  it("leaves no file when the copy fails, and says why", async () => {
    writeFileSync(library, "not a database at all, but a file of some length ".repeat(50));
    const s = new Snapshots({ library, folder });
    await expect(s.take("daily")).rejects.toThrow(/could not be made/);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("removes what a killed copy left, and lists only its own names", () => {
    open(1).close();
    new Snapshots({ library, folder });
    writeFileSync(join(folder, ".partial-1234.sqlite"), "half");
    writeFileSync(join(folder, "notes.txt"), "the user's own");
    writeFileSync(join(folder, "daily-not-a-date.sqlite"), "x");
    const s = new Snapshots({ library, folder });
    expect(existsSync(join(folder, ".partial-1234.sqlite"))).toBe(false);
    expect(existsSync(join(folder, "notes.txt"))).toBe(true);
    expect(s.list()).toEqual([]);
    expect(s.file("../library.sqlite")).toBeUndefined();
    expect(s.file("notes.txt")).toBeUndefined();
  });
});

describe("putting a snapshot in the library's place", () => {
  it("keeps the library it replaces as a 'before restoring' snapshot", async () => {
    open(3).close();
    const clock = { t: Date.parse("2026-12-08T09:00:00.000Z") };
    const s = new Snapshots({ library, folder, now: () => new Date(clock.t) });
    const old = await s.take("daily");
    const db = open(4); // 7 rows now
    db.close();
    clock.t += 2 * DAILY_MS;
    const { kept, unreadable } = s.replaceLibrary(old.id);
    expect(unreadable).toBe(false);
    expect(count(library)).toBe(3);
    expect(count(kept!)).toBe(7);
    expect(s.list().map((x) => x.kind).sort()).toEqual(["before-restore", "daily"]);
    expect(existsSync(`${library}-wal`)).toBe(false);
    // Opened for its documents (the carry: a read-write library in WAL mode), then sealed: one file.
    const kept_ = new DatabaseSync(kept!);
    kept_.exec("PRAGMA journal_mode = WAL");
    kept_.close();
    s.seal(kept!);
    // Restoring it in turn leaves no side files in the folder.
    s.replaceLibrary(s.list().find((x) => x.kind === "before-restore")!.id);
    expect(readdirSync(folder).filter((f) => /-(wal|shm)$/.test(f))).toEqual([]);
    expect(count(library)).toBe(7);
  });

  it("moves an unreadable library aside, unlisted, never deleted", async () => {
    open(2).close();
    const s = new Snapshots({ library, folder });
    const good = await s.take("daily");
    writeFileSync(library, "garbage ".repeat(600));
    writeFileSync(`${library}-wal`, "garbage wal");
    const { kept, unreadable } = s.replaceLibrary(good.id);
    expect(unreadable).toBe(true);
    expect(kept).toMatch(/unreadable-.*\.sqlite$/);
    expect(existsSync(kept!)).toBe(true);
    expect(existsSync(`${kept!}-wal`)).toBe(true);
    expect(s.list().map((x) => x.id)).toEqual([good.id]);
    expect(count(library)).toBe(2);
  });

  it("refuses a snapshot that is not there or cannot be read, and leaves the library", async () => {
    open(2).close();
    const s = new Snapshots({ library, folder });
    expect(() => s.replaceLibrary("daily-2026-01-01T00-00-00-000Z.sqlite")).toThrow(/no longer there/);
    writeFileSync(join(folder, "daily-2026-01-01T00-00-00-000Z.sqlite"), "garbage ".repeat(600));
    expect(() => s.replaceLibrary("daily-2026-01-01T00-00-00-000Z.sqlite")).toThrow(/cannot be read/);
    expect(count(library)).toBe(2);
  });
});
