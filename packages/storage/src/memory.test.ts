import { describe, expect, it } from "vitest";
import { draft, issued } from "./fixtures";
import { MemoryTables } from "./memory";

/**
 * What the in-memory adapter's storage guarantees beyond the contract suite:
 * its own unique indexes, which the rules make unreachable through the port.
 */

describe("the memory adapter's own unique indexes", () => {
  it("refuse a plan that stores a second issued document with a taken number or sequence, storing none of it", () => {
    const tables = new MemoryTables();
    tables.commit({
      puts: [{ table: "documents", id: "doc1", value: issued(draft("doc1"), 1) }],
      bytes: [],
      deletes: [],
      changes: [],
    });

    const sameNumber = issued(draft("doc2"), 2, { number: "ACME-26-0001" });
    const sameSequence = issued(draft("doc3"), 1, { number: "ACME-26-0099" });
    for (const doc of [sameNumber, sameSequence]) {
      expect(() =>
        tables.commit({
          puts: [
            { table: "clients", id: "c-also", value: { id: "c-also" } },
            { table: "documents", id: doc.id, value: doc },
          ],
          bytes: [],
          deletes: [],
          changes: [],
        }),
      ).toThrow(/Unique index/);
    }
    expect([...tables.table("documents").keys()]).toEqual(["doc1"]);
    expect(tables.table("clients").size).toBe(0);

    // Drafts have neither key, so any number of them never collide.
    tables.commit({
      puts: ["d1", "d2"].map((id) => ({ table: "documents" as const, id, value: draft(id) })),
      bytes: [],
      deletes: [],
      changes: [],
    });
    expect(tables.table("documents").size).toBe(3);
  });
});
