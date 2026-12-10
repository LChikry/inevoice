import { MAX_DRIFT_MS, type Business, type Document } from "@inevoice/core";
import { MemoryStorage, type StoragePort } from "@inevoice/storage";
import { describe, expect, it } from "vitest";
import { ADDABLE_BLOCKS, addBlock, CLASSIC, designAssets, imagePath, moveSection } from "@inevoice/document";
import type { Command, CommandResult, PathStep } from "./commands";
import { Engine, type IssueRenderer } from "./engine";
import type { Designs, Directory, DocumentView, History, IssuePreview, Register } from "./queries";

const T0 = Date.parse("2026-11-06T09:00:00.000Z");

/** The annexes each issue handed the renderer, in order. */
const renderedAnnexes: Array<Array<{ title: string; fileName: string; text: string }>> = [];

/** The design each issue was rendered in, as the engine handed it over. */
const renderedDesigns: Array<{ id: string; accent: string }> = [];

/** The images each issue handed the renderer: path and text. */
const renderedImages: Array<Array<{ path: string; text: string }>> = [];

/** A fake PDF renderer: deterministic bytes per document number; the design it was given, frozen. */
const renderer: IssueRenderer = {
  async render(document, _totals, annexes, design, images) {
    renderedImages.push(images.map((i) => ({ path: i.path, text: new TextDecoder().decode(i.bytes) })));
    renderedAnnexes.push(annexes.map((a) => ({ title: a.title, fileName: a.fileName, text: new TextDecoder().decode(a.bytes) })));
    renderedDesigns.push({ id: design.id, accent: design.theme.color.accent });
    const pdf = new TextEncoder().encode(`%PDF-1.7 ${document.number} ${document.id}`) as Uint8Array<ArrayBuffer>;
    return { pdf, design: { designId: document.designId, design: JSON.parse(JSON.stringify(design)) }, fonts: [] };
  },
};

interface Harness {
  engine: Engine;
  storage: StoragePort;
  clock: { now: number };
  run(command: Command, client?: string): Promise<CommandResult>;
  ok(command: Command, client?: string): Promise<unknown>;
  doc(id: string): Document;
  /** The directory and the register together, as the tests read them. */
  library(): Directory & Register;
}

async function harness(storage: StoragePort = new MemoryStorage({ deviceId: "dev-a" }), clock = { now: T0 }): Promise<Harness> {
  let n = 0;
  const engine = await Engine.open({
    storage,
    appVersion: "0.1.0",
    now: () => clock.now,
    newId: () => `id${++n}`,
    issueRenderer: renderer,
  });
  let cmd = 0;
  const run = (command: Command, client = "view") => engine.execute(client, `cmd${++cmd}-${client}`, command);
  return {
    engine,
    storage,
    clock,
    run,
    ok: async (command, client) => {
      const r = await run(command, client);
      if (!r.ok) throw new Error(`${command.type}: ${r.error.message} ${JSON.stringify(r.error.problems ?? [])}`);
      return r.value;
    },
    doc: (id) => (engine.read("view", { type: "document", id }) as DocumentView).document,
    library: () => ({
      ...(engine.read("view", { type: "directory" }) as Directory),
      ...(engine.read("view", { type: "register" }) as Register),
    }),
  };
}

/** A business ready to issue (code, country) and a client, and a draft for that client. */
async function setUp(h: Harness): Promise<{ biz: string; client: string; draft: string }> {
  const biz = (await h.ok({ type: "createBusiness", legalName: "Atelier Nord SARL" })) as string;
  await h.ok({ type: "editBusiness", id: biz, edit: { op: "set", path: ["numbering", "code"], value: "ACME" } });
  await h.ok({ type: "editBusiness", id: biz, edit: { op: "set", path: ["address", "country"], value: "FR" } });
  const client = (await h.ok({ type: "createClient", name: "Acme Industries" })) as string;
  await h.ok({
    type: "editClient",
    id: client,
    edit: { op: "set", path: ["addresses"], value: [{ id: "a1", address: { lines: ["1 Main St"], country: "DE" } }] },
  });
  const draft = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
  const line = h.doc(draft).lines[0]!.id;
  await h.ok({
    type: "editDocument",
    id: draft,
    edit: { op: "set", path: ["lines", { id: line }, "title"], value: "Site survey" },
  });
  await h.ok({
    type: "editDocument",
    id: draft,
    edit: { op: "set", path: ["lines", { id: line }, "unitPrice"], value: 45000 },
  });
  await h.ok({
    type: "editDocument",
    id: draft,
    edit: { op: "set", path: ["lines", { id: line }, "tax"], value: { category: "S", rate: "20" } },
  });
  return { biz, client, draft };
}

describe("commands", () => {
  it("creates a draft from the business's defaults, with one line, the client copied in", async () => {
    const h = await harness();
    const { biz, client, draft } = await setUp(h);
    const doc = h.doc(draft);
    expect(doc).toMatchObject({
      status: "draft",
      kind: "invoice",
      businessId: biz,
      seller: { name: "Atelier Nord SARL" },
      buyer: { name: "Acme Industries", clientId: client, address: { lines: ["1 Main St"], country: "DE" } },
      issueDate: "2026-11-06",
    });
    expect(doc.lines).toHaveLength(1);
    expect(h.library().documents.map((d) => [d.id, d.total, d.buyerName])).toEqual([[draft, 54000, "Acme Industries"]]);
  });

  it("makes every answered edit durable: a new engine on the same storage sees it", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const again = await harness(h.storage);
    expect(again.doc(draft).lines[0]!.title).toBe("Site survey");
    const ops = await h.storage.listOperations(draft);
    expect(ops.map((o) => o.kind)).toEqual(["createDraft", "setField", "setField", "setField"]);
  });

  it("applies commands from one view in the order sent, without waiting between them", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const line = h.doc(draft).lines[0]!.id;
    const path = ["lines", { id: line }, "title"];
    const sent = ["S", "Si", "Sit", "Site"].map((value) =>
      h.run({ type: "editDocument", id: draft, edit: { op: "set", path, value } }),
    );
    // In memory already, before any commit resolves.
    expect(h.doc(draft).lines[0]!.title).toBe("Site");
    await Promise.all(sent);
    expect((await h.storage.get("documents", draft))!.lines[0]!.title).toBe("Site");
  });

  it("refuses what the model refuses, and writes nothing", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const before = await h.storage.listOperations(draft);
    const bad = await h.run({ type: "editDocument", id: draft, edit: { op: "set", path: ["currency"], value: "XXQ" } });
    expect(bad).toMatchObject({ ok: false, error: { code: "refused" } });
    const locked = await h.run({ type: "editDocument", id: draft, edit: { op: "set", path: ["status"], value: "issued" } });
    expect(locked).toMatchObject({ ok: false, error: { code: "refused" } });
    const nonsense = await h.run({ type: "frobnicate" } as never);
    expect(nonsense).toMatchObject({ ok: false, error: { code: "invalid" } });
    const missing = await h.run({ type: "editDocument", id: draft, edit: { op: "removeLine", lineId: "nope" } });
    expect(missing).toMatchObject({ ok: false, error: { code: "refused" } });
    expect(await h.storage.listOperations(draft)).toEqual(before);
    expect(h.doc(draft).currency).toBe("EUR");
  });

  it("applies one command id once", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const add = { type: "editDocument", id: draft, edit: { op: "addLine" } } as const;
    await h.engine.execute("view", "same-id", add);
    await h.engine.execute("view", "same-id", add);
    expect(h.doc(draft).lines).toHaveLength(2);
    // A new engine (the leader moved) given it again, marked resent, finds its operation.
    const next = await harness(h.storage);
    await next.engine.execute("view", "same-id", add, true);
    expect(next.doc(draft).lines).toHaveLength(2);
  });

  it("sets the due date from Net-N terms, and follows the issue date", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    await h.ok({ type: "editDocument", id: draft, edit: { op: "setTerms", terms: { kind: "preset", preset: "net30" } } });
    expect(h.doc(draft).dueDate).toBe("2026-12-06");
    await h.ok({ type: "editDocument", id: draft, edit: { op: "setIssueDate", date: "2026-12-01" } });
    expect(h.doc(draft).dueDate).toBe("2026-12-31");
  });

  it("drops an annex's citations with it, and keeps citations in annex order", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const hash = (await h.ok({
      type: "putAsset",
      asset: { mediaType: "application/pdf", originalName: "survey.pdf", bytes: new TextEncoder().encode("%PDF annex") },
    })) as string;
    const line = h.doc(draft).lines[0]!.id;
    for (const id of ["A", "B"]) {
      await h.ok({ type: "editDocument", id: draft, edit: { op: "attachAnnex", annex: { id, assetHash: hash, title: id } } });
    }
    await h.ok({ type: "editDocument", id: draft, edit: { op: "toggleCitation", lineId: line, annexId: "B" } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "toggleCitation", lineId: line, annexId: "A" } });
    expect(h.doc(draft).lines[0]!.citations).toEqual(["A", "B"]);
    await h.ok({ type: "editDocument", id: draft, edit: { op: "removeAnnex", annexId: "A" } });
    expect(h.doc(draft).lines[0]!.citations).toEqual(["B"]);
    expect((await h.storage.get("documents", draft))!.annexes.map((a) => a.id)).toEqual(["B"]);
  });
});

describe("many cells at once (editLines)", () => {
  it("sets cells across lines and adds lines, as one change that one undo reverts", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const first = h.doc(draft).lines[0]!.id;
    await h.ok({
      type: "editDocument",
      id: draft,
      edit: {
        op: "editLines",
        add: [{ id: "new-1" }, { id: "new-2", after: "new-1" }],
        cells: [
          { lineId: first, path: ["quantity"], value: "3" },
          { lineId: "new-1", path: ["title"], value: "Pasted one" },
          { lineId: "new-1", path: ["unitPrice"], value: 1200 },
          { lineId: "new-2", path: ["title"], value: "Pasted two" },
          { lineId: "new-2", path: ["tax", "rate"], value: "10" },
          { lineId: first, path: ["description"] },
        ],
      },
    });
    const lines = h.doc(draft).lines;
    expect(lines.map((l) => l.title)).toEqual(["Site survey", "Pasted one", "Pasted two"]);
    expect(lines[0]!.quantity).toBe("3");
    expect(lines[2]!.tax.rate).toBe("10");
    await h.ok({ type: "undo" });
    expect(h.doc(draft).lines.map((l) => l.title)).toEqual(["Site survey"]);
    expect(h.doc(draft).lines[0]!.quantity).toBe("1");
  });

  it("refuses the whole change when one cell names a line that is not there, or a value the model refuses", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const first = h.doc(draft).lines[0]!.id;
    const before = h.doc(draft);
    for (const cells of [
      [{ lineId: first, path: ["title"], value: "Changed" }, { lineId: "nope", path: ["title"], value: "x" }],
      [{ lineId: first, path: ["title"], value: "Changed" }, { lineId: first, path: ["quantity"], value: "1,5" }],
    ]) {
      const r = await h.run({ type: "editDocument", id: draft, edit: { op: "editLines", add: [], cells } });
      expect(r.ok).toBe(false);
      expect(h.doc(draft)).toBe(before);
    }
  });
});

describe("importing clients (SV4)", () => {
  const acme = { id: "c-acme", name: "Acme SAS", addresses: [{ id: "a1", address: { lines: ["1 rue de la Paix"], city: "Paris", country: "FR" as const } }], contacts: [{ id: "k1", email: "ap@acme.fr" }], taxIds: [{ scheme: "vat" as const, value: "FR12345678901" }] };
  const globex = { id: "c-globex", name: "Globex Inc.", addresses: [], contacts: [], taxIds: [] };

  it("adds every client as one change, which one undo takes back and redo restores", async () => {
    const h = await harness();
    await setUp(h);
    const before = h.library().clients.length;
    expect(await h.ok({ type: "importClients", clients: [acme, globex] })).toBe(2);
    expect(h.library().clients.map((c) => c.name)).toEqual(expect.arrayContaining(["Acme SAS", "Globex Inc."]));
    const saved = h.library().clients.find((c) => c.id === "c-acme")!;
    expect(saved.addresses[0]!.address.city).toBe("Paris");
    expect(saved.createdAt).toBe("2026-11-06T09:00:00.000Z");
    expect((h.engine.read("view", { type: "history" }) as History).undoLabel).toBe("Import 2 clients");
    await h.ok({ type: "undo" });
    expect(h.library().clients).toHaveLength(before);
    await h.ok({ type: "redo" });
    expect(h.library().clients).toHaveLength(before + 2);
    // Durable: a new engine on the same storage reads them.
    const again = await harness(h.storage, h.clock);
    expect(again.library().clients.filter((c) => c.id.startsWith("c-"))).toHaveLength(2);
  });

  it("refuses all of them for one that the model refuses, or an id already taken", async () => {
    const h = await harness();
    await setUp(h);
    const before = h.library().clients;
    for (const clients of [
      [acme, { ...globex, contacts: [{ id: "k" }] }], // a contact with no way to reach anyone
      [acme, { ...globex, name: "  " }],
      [acme, { ...globex, id: "c-acme" }],
    ]) {
      const r = await h.run({ type: "importClients", clients: clients as never });
      expect(r.ok).toBe(false);
      expect(h.library().clients).toEqual(before);
    }
    await h.ok({ type: "importClients", clients: [acme] });
    expect((await h.run({ type: "importClients", clients: [acme] })).ok).toBe(false);
  });
});

describe("computed columns (SV2)", () => {
  it("keep a driven price in step with the cells it is computed from, in the same undo step", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const line = h.doc(draft).lines[0]!.id;
    for (const column of [
      { id: "hours", name: "Hours", type: "number" },
      { id: "rate", name: "Rate", type: "money" },
      { id: "fee", name: "Fee", type: "money", formula: "[Hours] * [Rate]", drives: "unitPrice" },
    ]) {
      await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: column as never } });
    }
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "rate"], value: 6000 } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "hours"], value: "7.5" } });
    expect(h.doc(draft).lines[0]!.unitPrice).toBe(45000);
    // Typing the hours again later (past the coalescing window) is its own step.
    h.clock.now += 5000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "hours"], value: "8" } });
    expect(h.doc(draft).lines[0]!.unitPrice).toBe(48000);
    await h.ok({ type: "undo" });
    expect(h.doc(draft).lines[0]!.custom["hours"]).toBe("7.5");
    expect(h.doc(draft).lines[0]!.unitPrice).toBe(45000);
    // A computed column's cells are not stored: setting one is refused.
    const r = await h.run({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "fee"], value: 1 } });
    expect(r.ok).toBe(false);
  });
});

describe("editing a column (SV2)", () => {
  const col = (h: Awaited<ReturnType<typeof harness>>, draft: string, columnId: string, changes: Record<string, unknown>) =>
    h.run({ type: "editDocument", id: draft, edit: { op: "editColumn", columnId, changes: changes as never } });

  it("drops typed cells when the column becomes computed, and undoes that whole", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const line = h.doc(draft).lines[0]!.id;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: { id: "hours", name: "Hours", type: "number" } } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: { id: "fee", name: "Fee", type: "money" } } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "hours"], value: "3" } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "fee"], value: 999 } });
    h.clock.now += 5000;
    expect((await col(h, draft, "fee", { formula: "[Hours] * 100" })).ok).toBe(true);
    expect(h.doc(draft).lines[0]!.custom["fee"]).toBeUndefined();
    expect((await col(h, draft, "fee", { drives: "unitPrice" })).ok).toBe(true);
    expect(h.doc(draft).lines[0]!.unitPrice).toBe(30000);
    await h.ok({ type: "undo" }); // the drive
    await h.ok({ type: "undo" }); // the formula, and the cell it dropped
    expect(h.doc(draft).columns.find((c) => c.id === "fee")?.formula).toBeUndefined();
    expect(h.doc(draft).lines[0]!.custom["fee"]).toBe(999);
  });

  it("keeps the cells whose meaning survives a change of type", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const line = h.doc(draft).lines[0]!.id;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: { id: "x", name: "X", type: "text" } } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "x"], value: "12.5" } });
    expect((await col(h, draft, "x", { type: "money" })).ok).toBe(true);
    expect(h.doc(draft).lines[0]!.custom["x"]).toBe(1250);
    expect((await col(h, draft, "x", { type: "date" })).ok).toBe(true);
    expect(h.doc(draft).lines[0]!.custom["x"]).toBeUndefined();
  });

  it("moves a driven field to the column that takes it; a text column is never computed", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    for (const column of [
      { id: "a", name: "A", type: "number", formula: "2", drives: "quantity" },
      { id: "b", name: "B", type: "number", formula: "3" },
    ]) {
      await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: column as never } });
    }
    expect((await col(h, draft, "b", { drives: "quantity" })).ok).toBe(true);
    const cols = h.doc(draft).columns;
    expect(cols.find((c) => c.id === "a")?.drives).toBeUndefined();
    expect(cols.find((c) => c.id === "b")?.drives).toBe("quantity");
    expect(h.doc(draft).lines[0]!.quantity).toBe("3");
    expect((await col(h, draft, "b", { type: "text" })).ok).toBe(true);
    const b = h.doc(draft).columns.find((c) => c.id === "b")!;
    expect(b.formula).toBeUndefined();
    expect(b.drives).toBeUndefined();
    expect((await col(h, draft, "b", { formula: "  " })).ok).toBe(true); // blank: no formula
    expect((await col(h, draft, "nope", { name: "x" })).ok).toBe(false);
    // A column without a formula cannot take a field — and no other column loses it.
    await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: { id: "c", name: "C", type: "number", formula: "4", drives: "unitPrice" } } });
    expect((await col(h, draft, "b", { drives: "unitPrice" })).ok).toBe(false);
    expect(h.doc(draft).columns.find((c) => c.id === "c")?.drives).toBe("unitPrice");
    // Two columns may not share a name: formulas name them.
    expect((await col(h, draft, "b", { name: " c" })).ok).toBe(false);
  });

  it("refuse to issue a document whose driving formula is in error", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const line = h.doc(draft).lines[0]!.id;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: { id: "hours", name: "Hours", type: "number" } } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "addColumn", column: { id: "fee", name: "Fee", type: "money", formula: "[Hours] * [Rate]", drives: "unitPrice" } } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["lines", { id: line }, "custom", "hours"], value: "2" } });
    const r = await h.run({ type: "issue", id: draft, acceptWarnings: true });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/Line 1: the column “Fee” cannot set the unit price \(#REF!/);
  });
});

describe("undo and redo", () => {
  it("undoes and redoes an edit, a line deletion and a client link", async () => {
    const h = await harness();
    const { draft, client } = await setUp(h);
    const line = h.doc(draft).lines[0]!.id;
    h.clock.now += 5000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "Thanks" } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "removeLine", lineId: line } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "linkClient", clientId: null } });
    expect(h.doc(draft).buyer?.clientId).toBeUndefined();
    expect(h.doc(draft).lines).toHaveLength(0);

    await h.ok({ type: "undo" });
    expect(h.doc(draft).buyer?.clientId).toBe(client);
    await h.ok({ type: "undo" });
    expect(h.doc(draft).lines.map((l) => l.title)).toEqual(["Site survey"]);
    await h.ok({ type: "undo" });
    expect(h.doc(draft).notes).toBeUndefined();

    await h.ok({ type: "redo" });
    await h.ok({ type: "redo" });
    expect(h.doc(draft).notes).toBe("Thanks");
    expect(h.doc(draft).lines).toHaveLength(0);
    // And it is all stored, not just shown.
    expect((await h.storage.get("documents", draft))!.lines).toHaveLength(0);
  });

  it("undoes typing into one field as one step, separate fields as separate steps", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    h.clock.now += 5000;
    for (const value of ["T", "Th", "Tha", "Than", "Thank", "Thanks"]) {
      h.clock.now += 200;
      await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value } });
    }
    await h.ok({ type: "undo" });
    expect(h.doc(draft).notes).toBeUndefined();
    await h.ok({ type: "redo" });
    expect(h.doc(draft).notes).toBe("Thanks");
    h.clock.now += 5000; // a pause: a new step
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "Thanks!" } });
    await h.ok({ type: "undo" });
    expect(h.doc(draft).notes).toBe("Thanks");
  });

  it("keeps an edit marked `continues` in the step before it, however long after (an IME composition)", async () => {
    // Found with a real Japanese IME (2026-11-16): the selection is cleared
    // as the composition starts, the converted text arrives seconds later,
    // and each was an undo step of its own — Cmd+Z left the field empty.
    const h = await harness();
    const { draft } = await setUp(h);
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "Before" } });
    h.clock.now += 5000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "" } });
    h.clock.now += 6000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "日本語" }, continues: true });
    await h.ok({ type: "undo" });
    expect(h.doc(draft).notes).toBe("Before");
    // Never across fields: `continues` joins only the same field's step.
    h.clock.now += 5000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["footerText"], value: "Foot" } });
    h.clock.now += 5000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "Note" }, continues: true });
    await h.ok({ type: "undo" });
    expect(h.doc(draft).notes).toBe("Before");
    expect(h.doc(draft).footerText).toBe("Foot");
  });

  it("keeps the directory small and unchanged while a document is typed in, and counts each client's documents", async () => {
    // SV3: every screen subscribes to the directory (businesses, clients);
    // only Home subscribes to the register. With 10,000 documents, a
    // library query that carried them all was resent on every keystroke.
    const h = await harness();
    const { client, draft } = await setUp(h);
    const before = h.engine.read("view", { type: "directory" }) as Directory;
    expect(Object.keys(before)).toEqual(["businesses", "clients", "documentCounts"]);
    expect(before.documentCounts).toEqual({ [client]: 1 });
    const register = h.engine.read("view", { type: "register" }) as Register;
    h.clock.now += 5000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "typed" } });
    expect(h.engine.read("view", { type: "directory" })).toBe(before);
    expect(h.engine.read("view", { type: "register" })).not.toBe(register);
    await h.ok({ type: "createDraft", businessId: before.businesses[0]!.id, clientId: client });
    expect((h.engine.read("view", { type: "directory" }) as Directory).documentCounts).toEqual({ [client]: 2 });
  });

  it("keeps one history per view", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    h.clock.now += 5000;
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "from A" } }, "a");
    expect(await h.run({ type: "undo" }, "b")).toMatchObject({ ok: false, error: { code: "nothingToUndo" } });
    expect(h.engine.read("a", { type: "history" })).toEqual({ canUndo: true, canRedo: false, undoLabel: "Edit" } satisfies History);
  });

  it("undoes the creation of a draft by deleting it, and redoes it", async () => {
    const h = await harness();
    const { biz } = await setUp(h);
    const id = (await h.ok({ type: "createDraft", businessId: biz })) as string;
    expect(h.library().documents.map((d) => d.id)).toContain(id);
    await h.ok({ type: "undo" });
    expect(h.library().documents.map((d) => d.id)).not.toContain(id);
    await h.ok({ type: "redo" });
    expect(h.library().documents.map((d) => d.id)).toContain(id);
  });
});

describe("issuing", () => {
  it("numbers invoices in order, stores their PDF, and freezes them", async () => {
    const h = await harness();
    const { biz, client, draft } = await setUp(h);
    expect(h.engine.read("view", { type: "issuePreview", id: draft })).toEqual({
      ok: true,
      number: "ACME-26-0001",
      warnings: [],
    } satisfies IssuePreview);
    expect(await h.ok({ type: "issue", id: draft, acceptWarnings: false })).toBe("ACME-26-0001");

    const second = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["lines", 0, "title"], value: "Report" } });
    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["lines", 0, "tax"], value: { category: "S", rate: "20" } } });
    expect(await h.ok({ type: "issue", id: second, acceptWarnings: false })).toBe("ACME-26-0002");

    const record = await h.storage.get("issuedRecords", draft);
    expect(record?.document.number).toBe("ACME-26-0001");
    const pdf = await h.engine.readAsset(record!.pdf);
    expect(new TextDecoder().decode(pdf!.bytes)).toBe(`%PDF-1.7 ACME-26-0001 ${draft}`);

    expect(await h.run({ type: "deleteDraft", id: draft })).toMatchObject({ ok: false, error: { code: "refused" } });
    expect(
      await h.run({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "x" } }),
    ).toMatchObject({ ok: false, error: { code: "refused" } });
    // No undo step reaches an issued document.
    while ((await h.run({ type: "undo" })).ok);
    expect(h.doc(draft).status).toBe("issued");
    expect(h.doc(draft).lines[0]!.title).toBe("Site survey");
  });

  it("hands the renderer the document's annex files, in order, to send with it", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const put = async (text: string, originalName?: string) =>
      (await h.ok({
        type: "putAsset",
        asset: { mediaType: "application/pdf", ...(originalName ? { originalName } : {}), bytes: new TextEncoder().encode(text) },
      })) as string;
    const survey = await put("%PDF survey", "survey.pdf");
    const sheet = await put("%PDF sheet");
    await h.ok({ type: "editDocument", id: draft, edit: { op: "attachAnnex", annex: { id: "A", assetHash: sheet, title: "Timesheet" } } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "attachAnnex", annex: { id: "B", assetHash: survey, title: "Survey" } } });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "moveAnnex", annexId: "B", to: 0 } });
    renderedAnnexes.length = 0;
    await h.ok({ type: "issue", id: draft, acceptWarnings: false });
    expect(renderedAnnexes).toEqual([
      [
        { title: "Survey", fileName: "survey.pdf", text: "%PDF survey" },
        { title: "Timesheet", fileName: "Timesheet.pdf", text: "%PDF sheet" },
      ],
    ]);
  });

  it("says what stops a draft, and asks for its warnings to be accepted", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    await h.ok({ type: "editDocument", id: draft, edit: { op: "addLine" } });
    const blocked = await h.run({ type: "issue", id: draft, acceptWarnings: true });
    expect(blocked).toMatchObject({ ok: false, error: { code: "issueBlocked" } });
    // The new line copied its neighbour's tax (S 20 %): only its title is missing.
    expect(blocked.ok === false && blocked.error.problems?.map((p) => p.path)).toEqual(["lines.1.title"]);
    await h.ok({ type: "undo" });
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["dueDate"], value: "2026-01-01" } });
    expect(await h.run({ type: "issue", id: draft, acceptWarnings: false })).toMatchObject({
      ok: false,
      error: { code: "issueBlocked", problems: [{ path: "dueDate" }] },
    });
    expect(await h.run({ type: "issue", id: draft, acceptWarnings: true })).toMatchObject({ ok: true });
  });

  it("numbers credit notes in their own series", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    await h.ok({ type: "issue", id: draft, acceptWarnings: false });
    const cn = (await h.ok({ type: "createCreditNote", invoiceId: draft })) as string;
    expect(h.doc(cn)).toMatchObject({ kind: "creditNote", creditFor: { number: "ACME-26-0001" } });
    expect(await h.ok({ type: "issue", id: cn, acceptWarnings: false })).toBe("ACME-26CN-0001");
    const series = (h.library().businesses[0] as Business).numbering.series.map((s) => s.id);
    expect(series).toEqual(["invoice", "credit-note"]);
  });

  it("retries with the next number when another engine took it (storage refuses the second)", async () => {
    const storage = new MemoryStorage({ deviceId: "dev-a" });
    const a = await harness(storage);
    const { biz, client, draft } = await setUp(a);
    const other = (await a.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    await a.ok({ type: "editDocument", id: other, edit: { op: "set", path: ["lines", 0, "title"], value: "Report" } });
    await a.ok({ type: "editDocument", id: other, edit: { op: "set", path: ["lines", 0, "tax"], value: { category: "S", rate: "20" } } });
    // B loaded the library before A issued: its memory says the series is empty.
    const b = await harness(storage);
    expect(await a.ok({ type: "issue", id: draft, acceptWarnings: false })).toBe("ACME-26-0001");
    expect(await b.ok({ type: "issue", id: other, acceptWarnings: false })).toBe("ACME-26-0002");
    const issued = await storage.listIssued(biz, "invoice", 2026);
    expect(issued.map((d) => d.number)).toEqual(["ACME-26-0001", "ACME-26-0002"]);
  });
});

describe("payments", () => {
  it("records payments against a document, and its balance follows", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    await h.ok({ type: "recordPayment", documentId: draft, amount: 20000, date: "2026-11-10" });
    const view = h.engine.read("view", { type: "document", id: draft }) as DocumentView;
    expect(view.totals).toMatchObject({ total: 54000, paid: 20000, balanceDue: 34000 });
    await h.ok({ type: "undo" });
    expect((h.engine.read("view", { type: "document", id: draft }) as DocumentView).totals.paid).toBe(0);
    expect(await h.run({ type: "recordPayment", documentId: draft, amount: 10 ** 15, date: "2026-11-10" })).toMatchObject({
      ok: true,
    });
    expect(await h.run({ type: "recordPayment", documentId: draft, amount: -(10 ** 15), date: "2026-11-10" })).toMatchObject({
      ok: true,
    });
    expect(await h.run({ type: "recordPayment", documentId: draft, amount: -(10 ** 15), date: "2026-11-10" })).toMatchObject({
      ok: false,
    });
  });
});

describe("subscriptions", () => {
  it("tells a subscriber when the result changes, and only then", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const seen: DocumentView[] = [];
    const stop = h.engine.subscribe("view", { type: "document", id: draft }, (v) => seen.push(v as DocumentView));
    expect(seen).toHaveLength(1);
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "Hi" } });
    expect(seen).toHaveLength(2);
    await h.ok({ type: "createClient", name: "Unrelated" });
    expect(seen).toHaveLength(2);
    stop();
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "Hey" } });
    expect(seen).toHaveLength(2);
  });
});

describe("clocks that ran ahead", () => {
  it("re-stamps a record stamped more than an hour ahead, keeping its content", async () => {
    const storage = new MemoryStorage({ deviceId: "dev-a" });
    const h = await harness(storage);
    const { draft } = await setUp(h);
    // The device's clock ran a day fast when it saved this; now it is right again.
    const fast = { ...(await storage.get("documents", draft))!, notes: "from the future" } as Document;
    fast.lastChange = { hlc: { ms: T0 + 24 * 3_600_000, counter: 0 }, deviceId: "dev-a" };
    await storage.apply({ writes: [{ op: "put", table: "documents", record: fast }] });

    const notices: string[] = [];
    const engine = await Engine.open({
      storage,
      appVersion: "0.1.0",
      now: () => T0 + 60_000,
      onNotice: (n) => notices.push(n.message),
    });
    const stored = (await storage.get("documents", draft))!;
    expect(stored.notes).toBe("from the future");
    expect(stored.lastChange.hlc.ms).toBeLessThanOrEqual(T0 + 60_000 + MAX_DRIFT_MS);
    expect(stored.lastChange.hlc.ms).toBeGreaterThanOrEqual(T0 + 60_000);
    expect(notices).toHaveLength(1);
    engine.close();
  });
});

describe("a subscriber that throws", () => {
  it("does not stop the edit being saved", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    let calls = 0;
    h.engine.subscribe("view", { type: "document", id: draft }, () => {
      if (++calls > 1) throw new Error("cannot carry this");
    });
    const errors: unknown[] = [];
    const onError = (e: unknown) => errors.push(e);
    // Node's process, which the DOM-typed tsconfig does not declare.
    const proc = (globalThis as unknown as { process: { on(e: string, f: (x: unknown) => void): void; off(e: string, f: (x: unknown) => void): void } }).process;
    proc.on("uncaughtException", onError);
    await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["notes"], value: "saved anyway" } });
    await new Promise((r) => setTimeout(r, 5));
    proc.off("uncaughtException", onError);
    expect((await h.storage.get("documents", draft))!.notes).toBe("saved anyway");
    expect(errors).toHaveLength(1);
  });
});

describe("backups and .invoice packages (M5)", () => {
  /** A library with an issued invoice (its PDF as sent), a draft with an annex, and a payment. */
  async function library() {
    const h = await harness();
    const { biz, client, draft } = await setUp(h);
    await h.ok({ type: "recordPayment", documentId: draft, amount: 1000, date: "2026-11-06", id: "pay-1" });
    expect(await h.ok({ type: "issue", id: draft, acceptWarnings: false })).toBe("ACME-26-0001");
    const second = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    const hash = (await h.ok({
      type: "putAsset",
      asset: { mediaType: "application/pdf", originalName: "survey.pdf", bytes: new TextEncoder().encode("%PDF annex") },
    })) as string;
    await h.ok({ type: "editDocument", id: second, edit: { op: "attachAnnex", annex: { id: "A", assetHash: hash, title: "Survey" } } });
    return { h, biz, client, issued: draft, second, hash };
  }

  it("carries a whole library into another, issued documents and their PDF as sent included", async () => {
    const { h, issued, second, hash } = await library();
    const backup = (await h.ok({ type: "exportLibrary" })) as Blob;
    const other = await harness(new MemoryStorage({ deviceId: "dev-b" }));
    const report = (await other.ok({ type: "importArchive", file: backup })) as { added: number; unchanged: number; files: number; problems: unknown[] };
    expect(report.problems).toEqual([]);
    expect(report.added).toBe(1 + 1 + 2 + 1); // business, client, two documents, payment
    expect(other.doc(issued)).toEqual(h.doc(issued));
    expect(other.doc(second).annexes).toEqual(h.doc(second).annexes);
    const record = await other.storage.get("issuedRecords", issued);
    expect(new TextDecoder().decode((await other.engine.readAsset(record!.pdf))!.bytes)).toBe(`%PDF-1.7 ACME-26-0001 ${issued}`);
    expect(new TextDecoder().decode((await other.engine.readAsset(hash))!.bytes)).toBe("%PDF annex");
    expect(other.library().documents.map((d) => d.id).sort()).toEqual([issued, second].sort());
    // The next number there follows the imported one.
    const next = (await other.ok({ type: "duplicateDocument", id: issued })) as string;
    expect(await other.ok({ type: "issue", id: next, acceptWarnings: false })).toBe("ACME-26-0002");

    // Read in again: nothing new.
    const again = (await other.ok({ type: "importArchive", file: backup })) as { added: number; unchanged: number };
    expect(again.added).toBe(0);
    expect(again.unchanged).toBe(5);
  });

  it("keeps a record changed here since the backup, and never touches an issued document", async () => {
    const { h, issued, second } = await library();
    const backup = (await h.ok({ type: "exportLibrary" })) as Blob;
    h.clock.now += 60_000;
    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["notes"], value: "newer here" } });
    const report = (await h.ok({ type: "importArchive", file: backup })) as { added: number };
    expect(report.added).toBe(0);
    expect(h.doc(second).notes).toBe("newer here");
    expect(h.doc(issued).status).toBe("issued");
  });

  it("carries one document as an .invoice package, and refuses a file that is not one", async () => {
    const { h, second } = await library();
    const pkg = (await h.ok({ type: "exportDocument", id: second })) as Blob;
    const other = await harness(new MemoryStorage({ deviceId: "dev-c" }));
    const report = (await other.ok({ type: "importArchive", file: pkg })) as { kind: string; added: number; problems: unknown[] };
    expect(report).toMatchObject({ kind: "document", problems: [] });
    expect(other.doc(second).annexes[0]!.title).toBe("Survey");
    expect(other.library().documents).toHaveLength(1);
    expect(await other.run({ type: "importArchive", file: new Blob(["not a zip"]) })).toMatchObject({ ok: false, error: { code: "refused" } });
  });

  it("replaces a record with a newer one from elsewhere, dropping the undo steps that pointed at the old one", async () => {
    const { h, second } = await library();
    const other = await harness(new MemoryStorage({ deviceId: "dev-d" }));
    await other.ok({ type: "importArchive", file: (await h.ok({ type: "exportLibrary" })) as Blob });
    await other.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["notes"], value: "edited there" } });
    h.clock.now += 3_600_000 - 1;
    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["notes"], value: "newer here" } });
    await other.ok({ type: "importArchive", file: (await h.ok({ type: "exportLibrary" })) as Blob });
    expect(other.doc(second).notes).toBe("newer here");
    // The undo step for "edited there" would put back the old notes over the new record: it is gone.
    expect(await other.run({ type: "undo" })).toMatchObject({ ok: false, error: { code: "nothingToUndo" } });
    expect(other.doc(second).notes).toBe("newer here");
  });

  it("says so when a draft here comes back issued", async () => {
    const { h, second } = await library();
    const other = await harness(new MemoryStorage({ deviceId: "dev-e" }));
    await other.ok({ type: "importArchive", file: (await h.ok({ type: "exportLibrary" })) as Blob });
    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["lines", 0, "title"], value: "Report" } });
    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["lines", 0, "tax"], value: { category: "S", rate: "20" } } });
    expect(await h.ok({ type: "issue", id: second, acceptWarnings: false })).toBe("ACME-26-0002");
    const report = (await other.ok({ type: "importArchive", file: (await h.ok({ type: "exportLibrary" })) as Blob })) as {
      notices: string[];
    };
    expect(other.doc(second).status).toBe("issued");
    expect(report.notices.join(" ")).toMatch(/issued elsewhere as ACME-26-0002/);
  });

  it("carries into an older copy of the library the documents issued since, and nothing else (a snapshot restored, DT2)", async () => {
    const { h, issued, second } = await library();
    // The snapshot: the library as it was before `second` was issued.
    const older = await harness(new MemoryStorage({ deviceId: "dev-a" }));
    await older.ok({ type: "importArchive", file: (await h.ok({ type: "exportLibrary" })) as Blob });
    expect(await older.engine.carryIssued(h.storage)).toBeUndefined(); // nothing issued since

    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["lines", 0, "title"], value: "Report" } });
    await h.ok({ type: "editDocument", id: second, edit: { op: "set", path: ["lines", 0, "tax"], value: { category: "S", rate: "20" } } });
    expect(await h.ok({ type: "issue", id: second, acceptWarnings: false })).toBe("ACME-26-0002");
    const third = (await h.ok({ type: "duplicateDocument", id: issued })) as string;
    expect(await h.ok({ type: "issue", id: third, acceptWarnings: false })).toBe("ACME-26-0003");
    // A draft made since is not carried: restoring is going back to the snapshot.
    const draftSince = (await h.ok({ type: "duplicateDocument", id: issued })) as string;

    const report = await older.engine.carryIssued(h.storage);
    expect(report).toEqual({ documents: 2, problems: [] });
    expect(older.doc(second)).toEqual(h.doc(second)); // the draft there is now issued, as here
    expect(older.doc(third)).toEqual(h.doc(third)); // absent there, carried
    expect(older.library().documents.map((d) => d.id)).not.toContain(draftSince);
    const record = await older.storage.get("issuedRecords", third);
    expect(new TextDecoder().decode((await older.engine.readAsset(record!.pdf))!.bytes)).toBe(`%PDF-1.7 ACME-26-0003 ${third}`);
    // The numbering goes on from the last number issued, not from the snapshot's.
    const next = (await older.ok({ type: "duplicateDocument", id: issued })) as string;
    expect(await older.ok({ type: "issue", id: next, acceptWarnings: false })).toBe("ACME-26-0004");
  });
});

describe("designs (DS1, PLAN decision 27)", () => {
  const accent = (path: string[] = ["theme", "color", "accent"]) => path;
  const view = (h: Harness, id: string) => h.engine.read("view", { type: "document", id }) as DocumentView;
  const designs = (h: Harness) => (h.engine.read("view", { type: "designs" }) as Designs).designs;

  it("shows a draft in its starter design until it is edited", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    expect(view(h, draft).design).toMatchObject({ id: "classic", name: "Classic" });
    expect(designs(h)).toEqual([]);
  });

  it("copies a starter on the first change and points the draft at the copy: one undo step takes both back", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    await h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path: accent(), value: "#1d4ed8" } });
    const copyId = h.doc(draft).designId;
    expect(copyId).not.toBe("classic");
    expect(view(h, draft).design).toMatchObject({ id: copyId, name: "Classic (edited)", theme: { color: { accent: "#1d4ed8" } } });
    expect(designs(h)).toEqual([{ id: copyId, name: "Classic (edited)", usedBy: 1, design: expect.objectContaining({ id: copyId }) }]);
    expect(await h.storage.get("designs", copyId)).toMatchObject({ name: "Classic (edited)" });

    await h.ok({ type: "undo" });
    expect(h.doc(draft).designId).toBe("classic");
    expect(view(h, draft).design!.theme.color.accent).toBe("#111111");
    expect(designs(h)).toEqual([]);
    expect(await h.storage.get("designs", copyId)).toMatchObject({ deletedAt: expect.any(String) });

    await h.ok({ type: "redo" });
    expect(h.doc(draft).designId).toBe(copyId);
    expect(view(h, draft).design!.theme.color.accent).toBe("#1d4ed8");
  });

  it("makes one undo step of a control dragged: the copy and every change after it while they come close", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    for (const v of ["#222222", "#333333", "#444444"]) {
      await h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path: accent(), value: v } });
      h.clock.now += 200;
    }
    expect(view(h, draft).design!.theme.color.accent).toBe("#444444");
    h.clock.now += 5000;
    await h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path: ["theme", "density"], value: 1.2 } });
    await h.ok({ type: "undo" });
    expect(view(h, draft).design!.theme).toMatchObject({ density: 1, color: { accent: "#444444" } });
    await h.ok({ type: "undo" });
    expect(h.doc(draft).designId).toBe("classic");
    expect(await h.run({ type: "undo" })).toMatchObject({ ok: true }); // the draft's own edits are next
  });

  it("restyles every draft on a saved design, and says how many use it", async () => {
    const h = await harness();
    const { biz, client, draft } = await setUp(h);
    await h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path: ["theme", "density"], value: 0.8 } });
    const id = h.doc(draft).designId;
    const other = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    await h.ok({ type: "editDocument", id: other, edit: { op: "set", path: ["designId"], value: id } });
    expect(designs(h)).toEqual([{ id, name: "Classic (edited)", usedBy: 2, design: expect.objectContaining({ id }) }]);
    await h.ok({ type: "editDesign", documentId: other, edit: { op: "set", path: ["name"], value: "House style" } });
    await h.ok({ type: "editDesign", documentId: other, edit: { op: "set", path: ["theme", "color", "accent"], value: "#0f766e" } });
    expect(h.doc(other).designId).toBe(id); // a saved design is edited in place, not copied again
    expect(view(h, draft).design).toMatchObject({ name: "House style", theme: { density: 0.8, color: { accent: "#0f766e" } } });
  });

  it("names a second copy of the same starter apart from the first", async () => {
    const h = await harness();
    const { biz, client, draft } = await setUp(h);
    const other = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    await h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path: ["theme", "density"], value: 0.8 } });
    await h.ok({ type: "editDesign", documentId: other, edit: { op: "set", path: ["theme", "density"], value: 1.2 } });
    expect(designs(h).map((d) => d.name).sort()).toEqual(["Classic (edited 2)", "Classic (edited)"]);
  });

  it("edits only a design's name, theme, margins, page footer and sections; refuses what the schema refuses, writing nothing", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    for (const path of [["id"], ["version"], ["blocks"], ["createdAt"], ["deletedAt"]]) {
      expect(await h.run({ type: "editDesign", documentId: draft, edit: { op: "set", path, value: "x" } })).toMatchObject({ ok: false });
    }
    expect(await h.run({ type: "editDesign", documentId: draft, edit: { op: "set", path: accent(), value: "blue" } })).toMatchObject({
      ok: false,
      error: { code: "refused" },
    });
    expect(await h.run({ type: "editDesign", documentId: draft, edit: { op: "set", path: ["margins", "top"], value: 2 } })).toMatchObject({ ok: false });
    // DS2: a layout that leaves off what an invoice must print, or names two sections alike.
    const items = { op: "set" as const, path: ["sections", { id: "items" }, "hidden"], value: true };
    expect(await h.run({ type: "editDesign", documentId: draft, edit: items })).toMatchObject({ ok: false, error: { code: "refused" } });
    expect(
      await h.run({ type: "editDesign", documentId: draft, edit: { op: "set", path: ["sections", { id: "notes" }, "id"], value: "items" } }),
    ).toMatchObject({ ok: false });
    expect(h.doc(draft).designId).toBe("classic");
    expect(await h.storage.listDesigns({ includeDeleted: true })).toEqual([]);
  });

  it("issues a draft in its own design, and shows an issued document in the design it was issued in", async () => {
    const h = await harness();
    const { draft, biz, client } = await setUp(h);
    await h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path: accent(), value: "#9f1239" } });
    const id = h.doc(draft).designId;
    renderedDesigns.length = 0;
    await h.ok({ type: "issue", id: draft, acceptWarnings: false });
    expect(renderedDesigns).toEqual([{ id, accent: "#9f1239" }]);
    // The design changes afterwards (through another draft that uses it)…
    const other = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    await h.ok({ type: "editDocument", id: other, edit: { op: "set", path: ["designId"], value: id } });
    await h.ok({ type: "editDesign", documentId: other, edit: { op: "set", path: accent(), value: "#166534" } });
    // …and the issued document keeps the look it was sent in, once its record is read.
    await new Promise((r) => setTimeout(r, 0));
    expect(view(h, draft).design!.theme.color.accent).toBe("#9f1239");
    expect(view(h, other).design!.theme.color.accent).toBe("#166534");
    expect(await h.run({ type: "editDesign", documentId: draft, edit: { op: "set", path: accent(), value: "#111111" } })).toMatchObject({
      ok: false,
    });
  });

  it("edits the layout (DS2): each move, toggle or choice its own undo step; a slider dragged one", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    const set = (path: PathStep[], value: unknown) =>
      h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path, value: value as never } });
    const sections = () => view(h, draft).design!.sections;
    await set(["sections"], moveSection(sections(), "totals", 1));
    h.clock.now += 100;
    await set(["sections"], moveSection(sections(), "totals", 2)); // the same path, at once: still its own step
    h.clock.now += 100;
    await set(["sections", { id: "notes" }, "hidden"], true);
    h.clock.now += 100;
    for (const v of [10, 20, 30]) {
      await set(["sections", { id: "items" }, "space"], v);
      h.clock.now += 100;
    }
    expect(sections().map((s) => [s.id, s.hidden ?? false, s.space])).toEqual([
      ["header", false, 0],
      ["parties", false, 44],
      ["totals", false, 28],
      ["items", false, 30],
      ["notes", true, 28],
      ["footer", false, 44],
    ]);
    await h.ok({ type: "undo" }); // the slider, at once
    expect(sections().find((s) => s.id === "items")!.space).toBe(44);
    await h.ok({ type: "undo" }); // the hide alone, though it came within the window
    expect(sections().find((s) => s.id === "notes")!.hidden).toBeUndefined();
    expect(sections()[2]!.id).toBe("totals");
    await h.ok({ type: "undo" }); // the second move alone
    expect(sections()[1]!.id).toBe("totals");
    await h.ok({ type: "undo" }); // the first, with the copy it made
    expect(h.doc(draft).designId).toBe("classic");
  });

  it("issues with the business's logo frozen into the design: a later logo changes drafts, not what was issued (DS3)", async () => {
    const h = await harness();
    const { draft, biz, client } = await setUp(h);
    const png = async (text: string) =>
      (await h.ok({ type: "putAsset", asset: { mediaType: "image/png", bytes: new TextEncoder().encode(text) } })) as string;
    const first = await png("first logo");
    await h.ok({ type: "editBusiness", id: biz, edit: { op: "set", path: ["logo"], value: first } });
    const logo = ADDABLE_BLOCKS.find((a) => a.id === "logo")!.block();
    await h.ok({
      type: "editDesign",
      documentId: draft,
      edit: { op: "set", path: ["sections"], value: addBlock(CLASSIC.sections, { section: "header", column: 0 }, logo) as never },
    });
    renderedImages.length = 0;
    await h.ok({ type: "issue", id: draft, acceptWarnings: false });
    expect(renderedImages).toEqual([[{ path: imagePath(first, "image/png"), text: "first logo" }]]);
    const record = await h.storage.get("issuedRecords", draft);
    expect(designAssets(record!.design.design)).toEqual([first]);

    // A new logo: the next draft prints it; the issued document keeps the first.
    const second = await png("second logo");
    await h.ok({ type: "editBusiness", id: biz, edit: { op: "set", path: ["logo"], value: second } });
    await new Promise((r) => setTimeout(r, 0));
    expect(designAssets(view(h, draft).design)).toEqual([first]);
    const next = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    expect(designAssets(view(h, next).design)).toEqual([]);
    // The first logo is the issued record's for good.
    expect(await h.storage.hasAsset(first)).toBe(true);

    // A business without a logo issues with nothing in its place.
    const other = await harness();
    const o = await setUp(other);
    await other.ok({
      type: "editDesign",
      documentId: o.draft,
      edit: { op: "set", path: ["sections"], value: addBlock(CLASSIC.sections, { section: "header", column: 0 }, logo) as never },
    });
    renderedImages.length = 0;
    await other.ok({ type: "issue", id: o.draft, acceptWarnings: false });
    expect(renderedImages).toEqual([[]]);
  });

  it("starts a draft with the business's payment link, and carries logos and pictures in backups (DS3)", async () => {
    const h = await harness();
    const { biz, client } = await setUp(h);
    const logo = (await h.ok({ type: "putAsset", asset: { mediaType: "image/png", bytes: new TextEncoder().encode("logo") } })) as string;
    await h.ok({ type: "editBusiness", id: biz, edit: { op: "set", path: ["logo"], value: logo } });
    await h.ok({ type: "editBusiness", id: biz, edit: { op: "set", path: ["defaults", "paymentLink"], value: "https://paypal.me/nord" } });
    const draft = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    expect(h.doc(draft).paymentLink).toBe("https://paypal.me/nord");

    const backup = await harness(new MemoryStorage({ deviceId: "dev-h" }));
    const report = (await backup.ok({ type: "importArchive", file: (await h.ok({ type: "exportLibrary" })) as Blob })) as { problems: unknown[] };
    expect(report.problems).toEqual([]);
    expect(backup.library().businesses[0]!.logo).toBe(logo);
    expect(new TextDecoder().decode((await backup.engine.readAsset(logo))!.bytes)).toBe("logo");
  });

  it("takes back one design pick at a time, however quickly they follow (DS4)", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    for (const id of ["bold", "minimal", "creative"]) {
      await h.ok({ type: "editDocument", id: draft, edit: { op: "set", path: ["designId"], value: id } });
      h.clock.now += 300;
    }
    await h.ok({ type: "undo" });
    expect(h.doc(draft).designId).toBe("minimal");
    await h.ok({ type: "undo" });
    expect(h.doc(draft).designId).toBe("bold");
  });

  it("saves any design as the user's own, deletes one (its drafts keep their look), uses one for every draft (DS4)", async () => {
    const h = await harness();
    const { draft, biz, client } = await setUp(h);
    // "Save as my design" on a starter: a copy, the draft on it — one undo step.
    const mine = (await h.ok({ type: "duplicateDesign", designId: "bold", documentId: draft })) as string;
    expect(h.doc(draft).designId).toBe(mine);
    expect(designs(h).map((d) => [d.name, d.usedBy])).toEqual([["Bold (copy)", 1]]);
    await h.ok({ type: "undo" });
    expect(h.doc(draft).designId).toBe("classic");
    expect(designs(h)).toEqual([]);
    await h.ok({ type: "redo" });
    expect(h.doc(draft).designId).toBe(mine);
    // A copy of a copy is numbered, not "(copy) (copy)"; it leaves the draft where it is.
    h.clock.now += 2000;
    const again = (await h.ok({ type: "duplicateDesign", designId: mine })) as string;
    expect(designs(h).map((d) => d.name).sort()).toEqual(["Bold (copy 2)", "Bold (copy)"]);
    expect(h.doc(draft).designId).toBe(mine);
    expect(designs(h).find((d) => d.id === again)!.design.theme).toEqual(designs(h).find((d) => d.id === mine)!.design.theme);

    // Deleting a design the draft uses: gone from the list, the draft keeps its look; undo brings it back.
    await h.ok({ type: "deleteDesign", designId: mine });
    expect(designs(h).map((d) => d.id)).toEqual([again]);
    await new Promise((r) => setTimeout(r, 0));
    expect(view(h, draft).design).toMatchObject({ id: mine, theme: { color: { accent: "#1d4ed8" } } });
    await h.ok({ type: "undo" });
    expect(designs(h).map((d) => d.id).sort()).toEqual([mine, again].sort());
    expect(await h.run({ type: "deleteDesign", designId: "classic" })).toMatchObject({ ok: false, error: { code: "refused" } });

    // One design for every draft — issued documents keep theirs — as one undo step.
    const second = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    const issued = (await h.ok({ type: "createDraft", businessId: biz, clientId: client })) as string;
    const line = h.doc(issued).lines[0]!.id;
    await h.ok({ type: "editDocument", id: issued, edit: { op: "set", path: ["lines", { id: line }, "title"], value: "Audit" } });
    await h.ok({ type: "editDocument", id: issued, edit: { op: "set", path: ["lines", { id: line }, "tax"], value: { category: "S", rate: "20" } } });
    await h.ok({ type: "issue", id: issued, acceptWarnings: true });
    const before = h.doc(issued).designId;
    await h.ok({ type: "useDesignForDrafts", designId: "creative" });
    expect([h.doc(draft).designId, h.doc(second).designId, h.doc(issued).designId]).toEqual(["creative", "creative", before]);
    await h.ok({ type: "undo" });
    expect([h.doc(draft).designId, h.doc(second).designId]).toEqual([mine, h.library().businesses[0]!.defaults.designId]);
  });

  it("keeps saved designs across a restart, in backups, and in the .invoice package of a draft that uses one", async () => {
    const h = await harness();
    const { draft } = await setUp(h);
    await h.ok({ type: "editDesign", documentId: draft, edit: { op: "set", path: accent(), value: "#6d28d9" } });
    const id = h.doc(draft).designId;
    const again = await Engine.open({ storage: h.storage, appVersion: "0.1.0", issueRenderer: renderer });
    expect((again.read("view", { type: "document", id: draft }) as DocumentView).design!.theme.color.accent).toBe("#6d28d9");

    const backup = await harness(new MemoryStorage({ deviceId: "dev-f" }));
    const report = (await backup.ok({ type: "importArchive", file: (await h.ok({ type: "exportLibrary" })) as Blob })) as { problems: unknown[] };
    expect(report.problems).toEqual([]);
    expect(view(backup, draft).design).toMatchObject({ id, theme: { color: { accent: "#6d28d9" } } });

    const pkg = await harness(new MemoryStorage({ deviceId: "dev-g" }));
    await pkg.ok({ type: "importArchive", file: (await h.ok({ type: "exportDocument", id: draft })) as Blob });
    expect(view(pkg, draft).design).toMatchObject({ id, theme: { color: { accent: "#6d28d9" } } });
    expect(designs(pkg)).toHaveLength(1);
  });
});
