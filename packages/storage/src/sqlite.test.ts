import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { business, client, draft, issued, issueWrites } from "./fixtures";
import { ChangesetRejected } from "./port";
import { LIBRARY_SCHEMA_VERSION, SqliteStorage } from "./sqlite";

/**
 * What the SQLite adapter guarantees beyond the contract suite: a library
 * that outlives its process, keys the database itself holds, and a
 * transaction undone whole when SQLite refuses a write.
 */

// Node's own modules, typed here: this package has no Node types, on purpose.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const fs = (await import("node:fs" as string)) as { rmSync(path: string, options: { force: boolean }): void };
const files: string[] = [];
function freshFile(): string {
  const file = `${(env["TMPDIR"] ?? "/tmp").replace(/\/$/, "")}/inevoice-${crypto.randomUUID()}.sqlite`;
  files.push(file);
  return file;
}
afterAll(() => {
  for (const f of files) for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(f + suffix, { force: true });
});

describe("a library in a SQLite file", () => {
  it("is all there when the file is opened again, device id included", async () => {
    const file = freshFile();
    const first = new SqliteStorage(file);
    const device = await first.deviceId();
    await first.apply({ writes: [{ op: "put", table: "businesses", record: business() }] });
    await first.apply({ writes: [{ op: "put", table: "clients", record: client() }] });
    await first.apply({ writes: await issueWrites(draft("doc1"), 1) });
    first.close();

    const again = new SqliteStorage(file);
    expect(await again.deviceId()).toBe(device);
    expect((await again.listBusinesses()).map((b) => b.id)).toEqual(["biz1"]);
    expect((await again.listClients()).map((c) => c.id)).toEqual(["c1"]);
    expect((await again.get("documents", "doc1"))?.status).toBe("issued");
    expect(await again.get("issuedRecords", "doc1")).toBeDefined();
    again.close();
  });

  it("closes only once what was applied before has committed", async () => {
    const file = freshFile();
    const store = new SqliteStorage(file);
    const applied = store.apply({ writes: [{ op: "put", table: "businesses", record: business() }] });
    store.close();
    await applied;
    const again = new SqliteStorage(file);
    expect((await again.listBusinesses()).map((b) => b.id)).toEqual(["biz1"]);
    again.close();
  });
});

describe("the SQLite database's own keys", () => {
  it("refuse a second issued document with a taken number or sequence, past every rule", async () => {
    const file = freshFile();
    const store = new SqliteStorage(file);
    await store.apply({ writes: await issueWrites(draft("doc1"), 1) });
    store.close();

    // Straight into the table, as a bug or another build might: no rules run.
    const db = new DatabaseSync(file);
    const insert = db.prepare(
      "INSERT INTO documents (id, value, status, issue_date, business_id, series, fiscal_year, sequence, number) VALUES (?, '{}', 'issued', '2026-01-01', ?, ?, ?, ?, ?)",
    );
    const one = issued(draft("doc1"), 1);
    expect(() => insert.run("doc2", one.businessId, one.series, one.fiscalYear, 2, one.number)).toThrow(/UNIQUE/);
    expect(() => insert.run("doc3", one.businessId, one.series, one.fiscalYear, 1, "OTHER-0099")).toThrow(/UNIQUE/);
    // Drafts have neither key, so any number of them never collide.
    const drafts = db.prepare("INSERT INTO documents (id, value, status, issue_date, business_id) VALUES (?, '{}', 'draft', '2026-01-01', ?)");
    for (const id of ["d1", "d2", "d3"]) drafts.run(id, one.businessId);
    expect(db.prepare("SELECT count(*) AS n FROM documents").get()?.["n"]).toBe(4);
    db.close();
  });
});

describe("a write SQLite refuses", () => {
  it("undoes the whole changeset, and the next one goes on", async () => {
    const file = freshFile();
    new SqliteStorage(file).close();
    // A write the rules pass and the database refuses: what a full disk or a damaged page does.
    const db = new DatabaseSync(file);
    db.exec("CREATE TRIGGER refuse BEFORE INSERT ON clients WHEN NEW.id = 'bad' BEGIN SELECT RAISE(ABORT, 'refused'); END");
    db.close();

    const store = new SqliteStorage(file);
    const outcome = await store
      .apply({
        writes: [
          { op: "put", table: "businesses", record: business() },
          { op: "put", table: "clients", record: client("bad") },
        ],
      })
      .then(
        () => "applied",
        (err: unknown) => err,
      );
    expect(outcome).toBeInstanceOf(Error);
    expect(outcome).not.toBeInstanceOf(ChangesetRejected);
    expect(await store.listBusinesses()).toEqual([]);
    await store.apply({ writes: [{ op: "put", table: "clients", record: client("good") }] });
    expect((await store.listClients()).map((c) => c.id)).toEqual(["good"]);
    store.close();
  });
});

describe("the library file's schema version", () => {
  it("is written into a new file", () => {
    const file = freshFile();
    new SqliteStorage(file).close();
    const db = new DatabaseSync(file);
    expect(db.prepare("PRAGMA user_version").get()?.["user_version"]).toBe(LIBRARY_SCHEMA_VERSION);
    db.close();
  });

  it("refuses a file a newer Inevoice made, and leaves it as it was", () => {
    const file = freshFile();
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA user_version = ${LIBRARY_SCHEMA_VERSION + 1}; CREATE TABLE later (x TEXT)`);
    db.close();
    expect(() => new SqliteStorage(file)).toThrow(/newer version of Inevoice/);
    const after = new DatabaseSync(file);
    expect(after.prepare("PRAGMA user_version").get()?.["user_version"]).toBe(LIBRARY_SCHEMA_VERSION + 1);
    // Not turned into a library: none of the library's tables were added.
    expect(after.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r["name"])).toEqual(["later"]);
    expect(after.prepare("PRAGMA journal_mode").get()?.["journal_mode"]).toBe("delete");
    after.close();
  });

  it("refuses a file that is not a database", () => {
    const file = freshFile();
    const fsw = fs as unknown as { writeFileSync(path: string, data: string): void };
    fsw.writeFileSync(file, "not a database, but long enough to have a header of sorts ".repeat(20));
    expect(() => new SqliteStorage(file)).toThrow();
  });
});

describe("closing", () => {
  it("resolves once the file is closed, after what was applied before", async () => {
    const file = freshFile();
    const store = new SqliteStorage(file);
    const applied = store.apply({ writes: [{ op: "put", table: "businesses", record: business() }] });
    await store.close();
    await applied;
    // Closed: the WAL was checkpointed into the file and removed.
    const fse = fs as unknown as { existsSync(path: string): boolean };
    expect(fse.existsSync(`${file}-wal`)).toBe(false);
  });
});
