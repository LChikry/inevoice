import { describe, expect, it } from "vitest";
import { newInvoice, type Annex, type AnnexBytes, type Invoice } from "@invoice-maker/core";
import { createAnnexStaging } from "./annexStaging";

const INVOICE = newInvoice();

function annex(id: string): Annex {
  return { id, title: id, fileName: `${id}.pdf`, sizeBytes: 1 };
}

/** A later version of the one invoice, listing these annexes. */
function version(...annexIds: string[]): Invoice {
  return { ...INVOICE, annexes: annexIds.map(annex), updatedAt: new Date().toISOString() };
}

function pdf(): Blob {
  return new Blob([new Uint8Array([1]).buffer as ArrayBuffer]);
}

/** A `write` that records which annex ids each save was offered. */
function recorder() {
  const writes: string[][] = [];
  return {
    writes,
    write: async (bytes: AnnexBytes) => {
      writes.push([...bytes.keys()]);
    },
  };
}

describe("annex staging", () => {
  it("offers staged bytes to the save that lists them — once", async () => {
    const staging = createAnnexStaging();
    const { writes, write } = recorder();

    staging.stage(INVOICE.id, "x", pdf());
    const v1 = version("x");
    staging.scheduled(v1);
    await staging.save(v1, write);

    const v2 = version("x");
    staging.scheduled(v2);
    await staging.save(v2, write);

    expect(writes).toEqual([["x"], []]);
    expect(staging.pending(INVOICE.id).size).toBe(0);
  });

  it("offers them again when the write fails, so a retry is complete", async () => {
    const staging = createAnnexStaging();
    const { writes, write } = recorder();

    staging.stage(INVOICE.id, "x", pdf());
    const v1 = version("x");
    staging.scheduled(v1);
    await expect(
      staging.save(v1, async () => {
        throw new Error("disk full");
      }),
    ).rejects.toThrow("disk full");
    expect([...staging.pending(INVOICE.id).keys()]).toEqual(["x"]);

    await staging.save(v1, write);
    expect(writes).toEqual([["x"]]);
  });

  it("never writes an annex that was attached and removed before a save", async () => {
    const staging = createAnnexStaging();
    const { writes, write } = recorder();

    staging.stage(INVOICE.id, "x", pdf());
    staging.scheduled(version("x")); // debounced, never saved
    const removed = version();
    staging.scheduled(removed);
    await staging.save(removed, write);

    expect(writes).toEqual([[]]);
    expect(staging.pending(INVOICE.id).size).toBe(0);
  });

  it("keeps bytes a newer version still wants when an older save finishes", async () => {
    // An edit is being saved; the user attaches an annex while it is in flight.
    const staging = createAnnexStaging();
    const { writes, write } = recorder();

    const older = version();
    staging.scheduled(older);
    const olderSave = staging.save(older, write);

    staging.stage(INVOICE.id, "x", pdf());
    const newer = version("x");
    staging.scheduled(newer);

    await olderSave;
    expect([...staging.pending(INVOICE.id).keys()]).toEqual(["x"]);

    await staging.save(newer, write);
    expect(writes).toEqual([[], ["x"]]);
  });

  it("keeps bytes that are staged before any version listing them is scheduled", async () => {
    // The gap between staging and the edit reaching the saver: React may run
    // the state updater that schedules the save later than the call that
    // staged the bytes, and an older save can finish in between. "Not listed
    // by the newest version" must then read as *not yet*, not as *removed*.
    const staging = createAnnexStaging();
    const { writes, write } = recorder();

    const older = version();
    staging.scheduled(older);
    staging.stage(INVOICE.id, "x", pdf());
    await staging.save(older, write); // finishes inside the gap

    expect([...staging.pending(INVOICE.id).keys()]).toEqual(["x"]);

    const newer = version("x");
    staging.scheduled(newer);
    await staging.save(newer, write);
    expect(writes).toEqual([[], ["x"]]);
  });

  it("shows unsaved bytes to readers until they are on disk", async () => {
    const staging = createAnnexStaging();
    const data = pdf();
    staging.stage(INVOICE.id, "x", data);
    expect(staging.pending(INVOICE.id).get("x")).toBe(data);
    expect(staging.pending("another-invoice").size).toBe(0);
  });

  it("keeps invoices apart, and forgets one on request", async () => {
    const staging = createAnnexStaging();
    const other = newInvoice();
    staging.stage(INVOICE.id, "x", pdf());
    staging.stage(other.id, "x", pdf());

    staging.forget(INVOICE.id);
    expect(staging.pending(INVOICE.id).size).toBe(0);
    expect([...staging.pending(other.id).keys()]).toEqual(["x"]);
  });
});
