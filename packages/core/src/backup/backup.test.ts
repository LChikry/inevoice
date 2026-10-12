import { describe, expect, it } from "vitest";
import { newAnnex } from "../annex";
import { newInvoice } from "../defaults";
import { SCHEMA_VERSION, type Client, type Invoice, type PortableInvoice, type Profile } from "../types";
import { decodeBackup, encodeBackupJSONL, encodeInvoiceJSON } from "./codec";
import { planImport, summarizeImport, type ExistingState } from "./planner";

const CLIENT: Client = {
  id: "c-1",
  name: "Kestrel Labs",
  acronym: "MM",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const PROFILE: Profile = { from: { name: "Me" }, footer: {} };

function inv(overrides: Partial<Invoice> = {}): Invoice {
  return newInvoice(undefined, overrides);
}

function empty(): ExistingState {
  return { invoiceIds: new Set(), clientIds: new Set(), hasProfile: false };
}

/** A counter instead of UUIDs, so duplicate ids are assertable. */
function ids() {
  let n = 0;
  return () => `new-${++n}`;
}

/** An invoice with no annexes, in the shape that leaves the app. */
function bare(invoice: Invoice): PortableInvoice {
  return { invoice, annexBytes: new Map() };
}

function pdf(...bytes: number[]): Blob {
  return new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], { type: "application/pdf" });
}

/** An invoice carrying one annex, with its bytes. */
function withAnnex(overrides: Partial<Invoice> = {}): PortableInvoice {
  const data = pdf(1, 2, 3);
  const annex = newAnnex({ title: "Survey", fileName: "survey.pdf", data });
  return {
    invoice: inv({ annexes: [annex], ...overrides }),
    annexBytes: new Map([[annex.id, data]]),
  };
}

async function jsonl(
  invoices: Array<Invoice | PortableInvoice> = [],
  clients: Client[] = [],
  profile?: Profile,
) {
  return encodeBackupJSONL({
    profile,
    clients,
    invoices: invoices.map((i) => ("invoice" in i ? i : bare(i))),
  });
}

describe("codec — round trip", () => {
  it("decodes a single-invoice JSON export", async () => {
    const invoice = inv({ number: "MM-001" });
    const { records, invalid } = decodeBackup(await encodeInvoiceJSON(bare(invoice)));
    expect(invalid).toEqual([]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind: "invoice" });
  });

  it("decodes a full JSONL backup", async () => {
    const text = await jsonl([inv({ number: "MM-001" }), inv({ number: "MM-002" })], [CLIENT], PROFILE);
    const { records, invalid } = decodeBackup(text);
    expect(invalid).toEqual([]);
    expect(records.map((r) => r.kind)).toEqual(["profile", "client", "invoice", "invoice"]);
  });

  it("decodes a one-line JSONL backup without mistaking it for an invoice export", async () => {
    const { records, invalid } = decodeBackup(await jsonl([], [CLIENT]));
    expect(invalid).toEqual([]);
    expect(records).toEqual([{ kind: "client", client: CLIENT }]);
  });

  it("rejects an empty file", () => {
    expect(() => decodeBackup("   \n  ")).toThrow(/empty/i);
  });
});

describe("codec — invalid records are reported, not fatal (decision #10)", () => {
  it("keeps the valid lines around a malformed one", async () => {
    const good = await jsonl([inv({ number: "MM-001" }), inv({ number: "MM-002" })]);
    const [a, b] = good.split("\n");
    const broken = JSON.stringify({
      type: "invoice",
      invoice: { schemaVersion: SCHEMA_VERSION, id: "broken" },
    });
    const text = [a, broken, b].join("\n");

    const { records, invalid } = decodeBackup(text);
    expect(records).toHaveLength(2);
    expect(invalid).toHaveLength(1);
    expect(invalid[0]!.line).toBe(2);
    expect(invalid[0]!.label).toBe("broken");
    expect(invalid[0]!.reason).toMatch(/items/);
  });

  it("reports a line that is not JSON at all", async () => {
    const text = [(await jsonl([inv()])).trim(), "not json"].join("\n");
    const { records, invalid } = decodeBackup(text);
    expect(records).toHaveLength(1);
    expect(invalid[0]!.reason).toMatch(/not valid json/i);
  });

  it("reports a single-invoice file that fails validation", () => {
    const { records, invalid } = decodeBackup(
      JSON.stringify({ schemaVersion: SCHEMA_VERSION, id: "x", items: [] }),
    );
    expect(records).toEqual([]);
    expect(invalid).toHaveLength(1);
    expect(invalid[0]!.label).toBe("x");
  });
});

describe("codec — annex bytes travel with their invoice", () => {
  it("carries them through a single-invoice export", async () => {
    const portable = withAnnex({ number: "MM-001" });
    const annexId = portable.invoice.annexes[0]!.id;

    const { records } = decodeBackup(await encodeInvoiceJSON(portable));
    const record = records[0]!;
    if (record.kind !== "invoice") throw new Error("expected an invoice record");

    expect(record.invoice.annexes).toEqual(portable.invoice.annexes);
    expect([...new Uint8Array(await record.annexBytes.get(annexId)!.arrayBuffer())]).toEqual([
      1, 2, 3,
    ]);
  });

  it("carries them through a JSONL backup, per invoice", async () => {
    const a = withAnnex({ number: "MM-001" });
    const b = withAnnex({ number: "MM-002" });
    const { records, invalid } = decodeBackup(await jsonl([a, b, inv({ number: "MM-003" })]));
    expect(invalid).toEqual([]);
    expect(
      records.map((r) => (r.kind === "invoice" ? [r.invoice.number, r.annexBytes.size] : null)),
    ).toEqual([
      ["MM-001", 1],
      ["MM-002", 1],
      ["MM-003", 0],
    ]);
  });
});

describe("codec — exports from before schemaVersion 2 (decision #13)", () => {
  const V1 = {
    schemaVersion: 1,
    id: "old-1",
    number: "MM-001",
    attachments: [{ id: "a", letter: "A", title: "T", fileName: "t.pdf", dataBase64: "" }],
  };

  it("rejects a v1 single-invoice file with a message that says what happened", () => {
    const { records, invalid } = decodeBackup(JSON.stringify(V1));
    expect(records).toEqual([]);
    expect(invalid).toEqual([
      {
        line: 1,
        label: "MM-001",
        reason:
          "Unsupported invoice format (schemaVersion 1). This build reads schemaVersion 2 " +
          "only; older exports are not converted.",
      },
    ]);
  });

  it("rejects a v1 invoice line and still imports the rest of the backup", async () => {
    const text = [
      JSON.stringify({ type: "client", client: CLIENT }),
      JSON.stringify({ type: "invoice", invoice: V1 }),
      await jsonl([inv({ number: "MM-002" })]),
    ].join("\n");

    const { records, invalid } = decodeBackup(text);
    expect(records.map((r) => r.kind)).toEqual(["client", "invoice"]);
    expect(invalid).toHaveLength(1);
    expect(invalid[0]).toMatchObject({ line: 2, label: "MM-001" });
    expect(invalid[0]!.reason).toMatch(/schemaVersion 1\b.*older exports are not converted/);
  });

  it("gives the same message to a v1 invoice that is the only line of a backup", () => {
    const { invalid } = decodeBackup(JSON.stringify({ type: "invoice", invoice: V1 }));
    expect(invalid[0]!.reason).toMatch(/Unsupported invoice format \(schemaVersion 1\)/);
  });
});

describe("planner — invoices", () => {
  it("adds non-colliding invoices as they are", async () => {
    const decoded = decodeBackup(await jsonl([inv({ number: "MM-001" })]));
    const plan = planImport(decoded, empty(), { newId: ids() });
    expect(plan.invoices).toHaveLength(1);
    expect(plan.report).toMatchObject({ invoicesAdded: 1, invoicesDuplicated: 0 });
  });

  it("duplicates a colliding invoice under a fresh id, never overwriting", async () => {
    const existing = inv({ number: "MM-001" });
    const decoded = decodeBackup(await jsonl([existing]));
    const plan = planImport(
      decoded,
      { invoiceIds: new Set([existing.id]), clientIds: new Set(), hasProfile: false },
      { newId: ids() },
    );
    expect(plan.invoices[0]!.invoice.id).toBe("new-1");
    expect(plan.invoices[0]!.invoice.number).toBe("MM-001");
    expect(plan.report).toMatchObject({ invoicesAdded: 1, invoicesDuplicated: 1 });
  });

  it("treats a collision inside one file the same way", async () => {
    const one = inv({ number: "MM-001" });
    const text = [await jsonl([one]), await jsonl([one])].join("\n");
    const plan = planImport(decodeBackup(text), empty(), { newId: ids() });
    expect(plan.invoices.map((p) => p.invoice.id)).toEqual([one.id, "new-1"]);
    expect(plan.report.invoicesDuplicated).toBe(1);
  });

  it("gives a duplicate its own copy of the annex bytes, under the same annex ids", async () => {
    // Storage keys annex bytes by (invoice id, annex id), so the copy needs no
    // re-minted annex ids — and its citations keep pointing at the right ones.
    const original = withAnnex({ number: "MM-001" });
    const annexId = original.invoice.annexes[0]!.id;
    const plan = planImport(
      decodeBackup(await jsonl([original])),
      { invoiceIds: new Set([original.invoice.id]), clientIds: new Set(), hasProfile: false },
      { newId: ids() },
    );
    const copy = plan.invoices[0]!;
    expect(copy.invoice.id).toBe("new-1");
    expect(copy.invoice.annexes.map((a) => a.id)).toEqual([annexId]);
    expect([...copy.annexBytes.keys()]).toEqual([annexId]);
  });
});

describe("planner — clients (decision #9)", () => {
  it("adds a new client", async () => {
    const plan = planImport(decodeBackup(await jsonl([], [CLIENT])), empty(), { newId: ids() });
    expect(plan.clients).toEqual([CLIENT]);
    expect(plan.report).toMatchObject({ clientsAdded: 1, clientsSkipped: 0 });
  });

  it("skips a colliding client and keeps the local record", async () => {
    const incoming: Client = { ...CLIENT, name: "Renamed In The File" };
    const plan = planImport(
      decodeBackup(await jsonl([], [incoming])),
      { invoiceIds: new Set(), clientIds: new Set([CLIENT.id]), hasProfile: false },
      { newId: ids() },
    );
    expect(plan.clients).toEqual([]);
    expect(plan.report).toMatchObject({ clientsAdded: 0, clientsSkipped: 1 });
  });

  it("keeps invoices in the same file pointing at the surviving client id", async () => {
    const owned = inv({ number: "MM-001", clientId: CLIENT.id });
    const plan = planImport(
      decodeBackup(await jsonl([owned], [CLIENT])),
      { invoiceIds: new Set(), clientIds: new Set([CLIENT.id]), hasProfile: false },
      { newId: ids() },
    );
    expect(plan.clients).toEqual([]);
    expect(plan.invoices[0]!.invoice.clientId).toBe(CLIENT.id);
  });
});

describe("planner — profile (decision #9)", () => {
  it("writes into an empty profile without asking", async () => {
    const plan = planImport(decodeBackup(await jsonl([], [], PROFILE)), empty(), { newId: ids() });
    expect(plan.profile).toEqual(PROFILE);
    expect(plan.needsProfileConsent).toBe(false);
  });

  it("asks before overwriting an existing profile", async () => {
    const plan = planImport(
      decodeBackup(await jsonl([], [], PROFILE)),
      { invoiceIds: new Set(), clientIds: new Set(), hasProfile: true },
      { newId: ids() },
    );
    expect(plan.needsProfileConsent).toBe(true);
  });

  it("needs no consent when the file has no profile", async () => {
    const plan = planImport(
      decodeBackup(await jsonl([inv()])),
      { invoiceIds: new Set(), clientIds: new Set(), hasProfile: true },
      { newId: ids() },
    );
    expect(plan.profile).toBeUndefined();
    expect(plan.needsProfileConsent).toBe(false);
  });
});

describe("planner — coercion and invalid records reach the report", () => {
  it("names the invoices whose slots fell back (decision #12)", async () => {
    const text = await jsonl([inv({ number: "MM-009" })]);
    const broken = text.replace('"header/A"', '"header/Q"');
    const plan = planImport(decodeBackup(broken), empty(), { newId: ids() });
    expect(plan.invoices).toHaveLength(1);
    expect(plan.report.coerced).toEqual([{ label: "MM-009", slots: ["header"] }]);
  });

  it("carries the codec's invalid list through untouched", async () => {
    const text = [(await jsonl([inv({ number: "MM-001" })])).trim(), "{}"].join("\n");
    const plan = planImport(decodeBackup(text), empty(), { newId: ids() });
    expect(plan.invoices).toHaveLength(1);
    expect(plan.report.invalid).toHaveLength(1);
  });
});

describe("summarizeImport", () => {
  it("says nothing was imported when nothing was", () => {
    expect(summarizeImport(planImport({ records: [], invalid: [] }, empty()).report)).toBe(
      "Nothing imported.",
    );
  });

  it("mentions duplicates, skips, coercions and failures", () => {
    const msg = summarizeImport({
      invoicesAdded: 3,
      invoicesDuplicated: 1,
      clientsAdded: 1,
      clientsSkipped: 2,
      profileIncluded: true,
      coerced: [{ label: "MM-009", slots: ["header"] }],
      invalid: [{ line: 4, reason: "bad" }],
    });
    expect(msg).toMatch(/3 invoices/);
    expect(msg).toMatch(/new id/);
    expect(msg).toMatch(/2 clients already existed/);
    expect(msg).toMatch(/MM-009/);
    expect(msg).toMatch(/1 record could not be read/);
  });
});
