import { describe, expect, it } from "vitest";
import { newAnnex } from "../annex";
import { newInvoice } from "../defaults";
import {
  SCHEMA_VERSION,
  type Client,
  type Invoice,
  type PortableInvoice,
  type Profile,
  type Template,
} from "../types";
import { decodeBackup, encodeBackupJSONL, encodeInvoiceJSON } from "./codec";
import {
  emptyImportReport,
  mergeImportReports,
  planImport,
  summarizeImport,
  type ExistingState,
} from "./planner";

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

const TEMPLATE: Template = {
  id: "t-1",
  name: "Compact",
  slots: {
    header: "header/B",
    parties: "parties/B",
    items: "items/A",
    totals: "totals/A",
    footer: "footer/A",
  },
};

/** What is already stored, for a planner test: nothing, unless said otherwise. */
function existing(have: Partial<Record<keyof Omit<ExistingState, "hasProfile">, string[]>> & {
  hasProfile?: boolean;
} = {}): ExistingState {
  return {
    invoiceIds: new Set(have.invoiceIds),
    clientIds: new Set(have.clientIds),
    clientAcronyms: new Set(have.clientAcronyms),
    templateIds: new Set(have.templateIds),
    hasProfile: have.hasProfile ?? false,
  };
}

function empty(): ExistingState {
  return existing();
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
  templates: Template[] = [],
) {
  return encodeBackupJSONL({
    profile,
    clients,
    templates,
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
    const stored = inv({ number: "MM-001" });
    const decoded = decodeBackup(await jsonl([stored]));
    const plan = planImport(
      decoded,
      existing({ invoiceIds: [stored.id] }),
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
      existing({ invoiceIds: [original.invoice.id] }),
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
      existing({ clientIds: [CLIENT.id], clientAcronyms: [CLIENT.acronym] }),
      { newId: ids() },
    );
    expect(plan.clients).toEqual([]);
    expect(plan.report).toMatchObject({ clientsAdded: 0, clientsSkipped: 1 });
  });

  it("keeps invoices in the same file pointing at the surviving client id", async () => {
    const owned = inv({ number: "MM-001", clientId: CLIENT.id });
    const plan = planImport(
      decodeBackup(await jsonl([owned], [CLIENT])),
      existing({ clientIds: [CLIENT.id], clientAcronyms: [CLIENT.acronym] }),
      { newId: ids() },
    );
    expect(plan.clients).toEqual([]);
    expect(plan.invoices[0]!.invoice.clientId).toBe(CLIENT.id);
  });
});

describe("planner — acronyms stay unique (decisions #11, #12)", () => {
  const acme: Client = { ...CLIENT, id: "c-acme", name: "Acme Industries", acronym: "AI" };

  it("gives an incoming client a new acronym when a different client has it", async () => {
    // Without this, the unique index turns "import a backup from my other
    // machine" into a hard failure the moment both had a client called A… I….
    const plan = planImport(
      decodeBackup(await jsonl([], [acme])),
      existing({ clientIds: ["c-local"], clientAcronyms: ["AI"] }),
    );
    expect(plan.clients).toEqual([{ ...acme, acronym: "AI2" }]);
    expect(plan.report.clientsAdded).toBe(1);
    expect(plan.report.acronymsChanged).toEqual([
      { client: "Acme Industries", from: "AI", to: "AI2" },
    ]);
  });

  it("steers around acronyms taken earlier in the same file, too", async () => {
    const alpha: Client = { ...acme, id: "c-alpha", name: "Alpha Inc" };
    const atlas: Client = { ...acme, id: "c-atlas", name: "Atlas Imports" };
    const plan = planImport(decodeBackup(await jsonl([], [acme, alpha, atlas])), empty());
    expect(plan.clients.map((c) => c.acronym)).toEqual(["AI", "AI2", "AI3"]);
    expect(plan.report.acronymsChanged.map((c) => c.client)).toEqual(["Alpha Inc", "Atlas Imports"]);
  });

  it("leaves the acronym alone when the same client is already here", async () => {
    // Same id means same client: it is skipped, not renamed.
    const plan = planImport(
      decodeBackup(await jsonl([], [acme])),
      existing({ clientIds: [acme.id], clientAcronyms: ["AI"] }),
    );
    expect(plan.clients).toEqual([]);
    expect(plan.report.acronymsChanged).toEqual([]);
  });

  it("does not renumber the invoices that arrive with a re-acronymed client", async () => {
    // An invoice number is a record of what was sent.
    const sent = inv({ number: "AI-007", clientId: acme.id });
    const plan = planImport(
      decodeBackup(await jsonl([sent], [acme])),
      existing({ clientIds: ["c-local"], clientAcronyms: ["AI"] }),
    );
    expect(plan.clients[0]!.acronym).toBe("AI2");
    expect(plan.invoices[0]!.invoice.number).toBe("AI-007");
  });
});

describe("templates travel in a backup (F19, decision #14)", () => {
  it("round-trips a saved preset through export and import", async () => {
    const text = await jsonl([inv({ number: "MM-001" })], [CLIENT], PROFILE, [TEMPLATE]);
    const decoded = decodeBackup(text);
    expect(decoded.invalid).toEqual([]);
    expect(decoded.records.map((r) => r.kind)).toEqual([
      "profile",
      "client",
      "template",
      "invoice",
    ]);

    const plan = planImport(decoded, empty());
    expect(plan.templates).toEqual([TEMPLATE]);
    expect(plan.report).toMatchObject({ templatesAdded: 1, templatesSkipped: 0 });
  });

  it("skips a preset whose id is already here, keeping the local one", async () => {
    const renamed: Template = { ...TEMPLATE, name: "Renamed In The File" };
    const plan = planImport(
      decodeBackup(await jsonl([], [], undefined, [renamed])),
      existing({ templateIds: [TEMPLATE.id] }),
    );
    expect(plan.templates).toEqual([]);
    expect(plan.report).toMatchObject({ templatesAdded: 0, templatesSkipped: 1 });
  });

  it("skips the second of two presets with one id inside a single file", async () => {
    const plan = planImport(
      decodeBackup(await jsonl([], [], undefined, [TEMPLATE, { ...TEMPLATE, name: "Twin" }])),
      empty(),
    );
    expect(plan.templates.map((t) => t.name)).toEqual(["Compact"]);
    expect(plan.report.templatesSkipped).toBe(1);
  });

  it("coerces a preset's unknown variant and reports it by name", async () => {
    const text = (await jsonl([], [], undefined, [TEMPLATE])).replace('"header/B"', '"header/Q"');
    const plan = planImport(decodeBackup(text), empty());
    expect(plan.templates[0]!.slots.header).toBe("header/A");
    expect(plan.report.coerced).toEqual([{ label: 'preset "Compact"', slots: ["header"] }]);
  });

  it("reports a malformed preset line without losing the rest", async () => {
    const text = [
      JSON.stringify({ type: "template", template: { id: "", name: "No id", slots: {} } }),
      await jsonl([], [CLIENT]),
    ].join("\n");
    const { records, invalid } = decodeBackup(text);
    expect(records.map((r) => r.kind)).toEqual(["client"]);
    expect(invalid[0]).toMatchObject({ line: 1, label: "No id" });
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
      existing({ hasProfile: true }),
      { newId: ids() },
    );
    expect(plan.needsProfileConsent).toBe(true);
  });

  it("needs no consent when the file has no profile", async () => {
    const plan = planImport(
      decodeBackup(await jsonl([inv()])),
      existing({ hasProfile: true }),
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
      ...emptyImportReport(),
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

  it("counts presets and spells out an acronym that had to change", () => {
    const msg = summarizeImport({
      ...emptyImportReport(),
      clientsAdded: 1,
      acronymsChanged: [{ client: "Acme Industries", from: "AI", to: "AI2" }],
      templatesAdded: 2,
      templatesSkipped: 1,
    });
    expect(msg).toBe(
      "Imported 1 client, 2 template presets. 1 client arrived with an acronym already in " +
        "use and was given a new one (Acme Industries: AI → AI2). 1 template preset already " +
        "existed and was kept as-is.",
    );
  });
});

describe("mergeImportReports", () => {
  it("is the identity on no reports, and adds every field up", () => {
    expect(mergeImportReports([])).toEqual(emptyImportReport());

    const a = { ...emptyImportReport(), invoicesAdded: 1, templatesAdded: 1, profileIncluded: true };
    const b = {
      ...emptyImportReport(),
      invoicesAdded: 2,
      templatesSkipped: 3,
      acronymsChanged: [{ client: "Acme", from: "AI", to: "AI2" }],
    };
    expect(mergeImportReports([a, b])).toEqual({
      ...emptyImportReport(),
      invoicesAdded: 3,
      templatesAdded: 1,
      templatesSkipped: 3,
      profileIncluded: true,
      acronymsChanged: [{ client: "Acme", from: "AI", to: "AI2" }],
    });
  });
});
