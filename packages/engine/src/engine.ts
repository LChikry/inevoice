import {
  AssetSchema,
  assetHash,
  BusinessSchema,
  ClientSchema,
  computeTotals,
  creditNoteDraft,
  DocumentSchema,
  freezeIssuedRecord,
  MAX_DRIFT_MS,
  PaymentSchema,
  amountBoundProblem,
  applyDrivenFields,
  planIssue,
  receiveHlc,
  sellerSnapshot,
  tickHlc,
  type Asset,
  type Business,
  type Client,
  type ClockStamp,
  type DesignSnapshot,
  type Document,
  type DocumentTotals,
  type DraftDocument,
  type Hlc,
  type Id,
  type IssuedDocument,
  type MediaType,
  type Operation,
  type Patch,
  type Payment,
} from "@inevoice/core";
import {
  copyName,
  designAssets,
  freezeImages,
  imagePath,
  DesignRecordSchema,
  isStarterId,
  parseDesign,
  starterDesign,
  type Design,
  type DesignRecord,
} from "@inevoice/document";
import { readArchive, writeArchive } from "@inevoice/formats";
import { ChangesetRejected, type StoragePort, type Write } from "@inevoice/storage";
import { documentContents, issuedMissing, libraryContents, planImport, type ImportPlan } from "./archives";
import {
  applyPatches,
  enablePatches,
  freeze,
  produceWithPatches,
  type Draft,
  type Patch as ImmerPatch,
} from "immer";
import {
  CommandSchema,
  type Command,
  type CommandError,
  type CommandResult,
  type DocumentEdit,
  type SetEdit,
} from "./commands";
import {
  applyDocumentEdit,
  checkSettable,
  dueDateFor,
  EditError,
  resolvePath,
  setAt,
} from "./edits";
import {
  QuerySchema,
  type DocumentSummary,
  type Designs,
  type DocumentView,
  type History,
  type IssuePreview,
  type Directory,
  type Register,
  type Query,
} from "./queries";

enablePatches();

/**
 * The **engine**: the one owner of the data. Views send it commands and
 * subscribe to queries; it keeps the library in memory, applies each command
 * there at once (so every subscriber sees it in the same turn), writes it to
 * storage as one changeset with its operation, and answers the command once
 * that changeset has committed — so an answered edit is durable.
 *
 * It runs off the UI thread (a worker on the web, the utility process on
 * desktop), and nothing in it knows which: storage, the clock, ids and the
 * PDF renderer are given to it.
 */

/** What issuing needs rendered: the PDF of the issued document, and what it was set with. */
export interface IssueRenderer {
  /**
   * The PDF a document is sent as — its pages, then its annexes, each
   * stamped — with the design and fonts it was set in. `annexes` are the
   * document's, in order, read from storage.
   */
  render(
    document: IssuedDocument,
    totals: DocumentTotals,
    annexes: IssueAnnex[],
    /** The design to set it in: the draft's, as the page showed it, its images frozen (`freezeImages`). Frozen as given. */
    design: Design,
    /** The images the design prints, read from storage: what `ViewOptions.images` names by hash. */
    images: IssueImage[],
  ): Promise<{
    pdf: Uint8Array<ArrayBuffer>;
    design: DesignSnapshot;
    fonts: Array<{ bytes: Uint8Array<ArrayBuffer>; mediaType: MediaType; originalName?: string }>;
  }>;
}

/** An image a design prints, as issuing hands it to the renderer: its hash, its path among the compiler's files (`imagePath`), its bytes. */
export interface IssueImage {
  hash: string;
  path: string;
  bytes: Uint8Array;
}

/** An annex's file, as issuing hands it to the renderer. */
export interface IssueAnnex {
  title: string;
  fileName: string;
  bytes: Uint8Array;
}

/** What an import did: records added or updated, records already here, files stored, and each entry left out with why. */
export interface ImportReport {
  kind: "backup" | "document";
  added: number;
  unchanged: number;
  files: number;
  problems: Array<{ entry: string; message: string }>;
  /** What the user should know that is not a problem (a draft here that came back issued). */
  notices: string[];
}

export interface EngineOptions {
  storage: StoragePort;
  /** The build issuing documents, recorded in each issued record (semver). */
  appVersion: string;
  /** Wall-clock milliseconds. */
  now?: () => number;
  /** A fresh record id. */
  newId?: () => string;
  issueRenderer?: IssueRenderer;
  /** Told about anything the user should know that no command returned: a re-stamped record. */
  onNotice?: (notice: Notice) => void;
}

export type Notice = { kind: "restamped"; count: number; message: string };

type RecordTable = "businesses" | "clients" | "documents" | "payments" | "designs";
type RecordOf = { businesses: Business; clients: Client; documents: Document; payments: Payment; designs: DesignRecord };

const SCHEMAS = {
  businesses: BusinessSchema,
  clients: ClientSchema,
  documents: DocumentSchema,
  payments: PaymentSchema,
  designs: DesignRecordSchema,
} as const;

/** What a design edit may change; its blocks are DS2's, the rest the record's own. */
/** A document's fields set by a choice (a select, the gallery), not typed: each change is its own undo step. */
const CHOICE_FIELDS: ReadonlySet<string> = new Set(["designId", "currency", "language", "paperSize"]);

const DESIGN_FIELDS: ReadonlySet<string> = new Set(["name", "theme", "margins", "pageFooter", "sections"]);

/** One record's part of a command: the patches that made it and undo it. */
interface RecordChange {
  table: RecordTable;
  id: string;
  forward: Patch[];
  inverse: Patch[];
}

interface UndoEntry {
  label: string;
  changes: RecordChange[];
  /** Consecutive edits of one field, close in time, undo as one step. */
  coalesce?: string;
  /** Joins the step before it whatever the time between (the command's `continues`). */
  continues?: true;
  at: number;
}

/** Steps kept per view: enough for a long session, bounded so memory is. */
const UNDO_LIMIT = 200;
/** Typing into one field within this long of the last keystroke is one undo step. */
const COALESCE_MS = 1500;

type Subscriber = {
  client: string;
  query: Query;
  listener: (result: unknown) => void;
  last: unknown;
  lastKey: string | undefined;
};

class Refusal extends Error {
  constructor(readonly error: CommandError) {
    super(error.message);
  }
}

const refuse = (code: CommandError["code"], message: string, problems?: CommandError["problems"]) =>
  new Refusal({ code, message, ...(problems ? { problems } : {}) });

export class Engine {
  private readonly storage: StoragePort;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly appVersion: string;
  private readonly issueRenderer: IssueRenderer | undefined;
  private readonly onNotice: (notice: Notice) => void;

  private readonly records: { [T in RecordTable]: Map<string, RecordOf[T]> } = {
    businesses: new Map(),
    clients: new Map(),
    documents: new Map(),
    payments: new Map(),
    designs: new Map(),
  };
  /** Payments by document, live ones only. */
  private paymentsByDoc = new Map<string, Payment[]>();
  private readonly issuedPdfs = new Map<string, string>();
  /**
   * The design each issued document was issued in, read with its PDF's
   * hash; `null` once the read is over without one (a snapshot this build
   * cannot read, a record that could not be read): it then shows in the
   * design its id names today rather than wait for ever.
   */
  private readonly issuedDesigns = new Map<string, Design | null>();
  private readonly summaries = new Map<string, { doc: Document; paid: Payment[] | undefined; summary: DocumentSummary }>();
  private clock: Hlc = { ms: 0, counter: 0 };
  private deviceId = "";
  private readonly history = new Map<string, { undo: UndoEntry[]; redo: UndoEntry[] }>();
  private readonly subscribers = new Set<Subscriber>();
  /** Results of recent commands by id, so one sent twice (after a leader change) is applied once. */
  private readonly done = new Map<string, Promise<CommandResult>>();
  /** Issuing renders between reading the series and writing the number: one at a time. */
  private issuing: Promise<unknown> = Promise.resolve();
  private closed = false;

  private constructor(options: EngineOptions) {
    this.storage = options.storage;
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? (() => crypto.randomUUID());
    this.appVersion = options.appVersion;
    this.issueRenderer = options.issueRenderer;
    this.onNotice = options.onNotice ?? (() => {});
  }

  /** Loads the library from `storage` and returns the engine serving it. */
  static async open(options: EngineOptions): Promise<Engine> {
    const engine = new Engine(options);
    await engine.load();
    return engine;
  }

  private async load(): Promise<void> {
    const s = this.storage;
    const [deviceId, businesses, clients, documents, payments, designs] = await Promise.all([
      s.deviceId(),
      s.listBusinesses({ includeDeleted: true }),
      s.listClients({ includeDeleted: true }),
      s.listDocuments({ includeDeleted: true }),
      s.listPayments(undefined, { includeDeleted: true }),
      s.listDesigns({ includeDeleted: true }),
    ]);
    this.deviceId = deviceId;
    for (const b of businesses) this.records.businesses.set(b.id, freeze(b, true));
    for (const c of clients) this.records.clients.set(c.id, freeze(c, true));
    for (const d of documents) this.records.documents.set(d.id, freeze(d, true));
    for (const p of payments) this.records.payments.set(p.id, freeze(p, true));
    for (const d of designs) this.records.designs.set(d.id, freeze(d, true));
    this.reindexPayments();
    await this.settleClock();
  }

  /**
   * Starts the clock from the stamps the library holds, and re-stamps any
   * record stamped more than `MAX_DRIFT_MS` ahead of this device's clock:
   * left as it is, such a stamp would win every last-writer-wins comparison
   * until real time caught up with it, and move this device's clock there
   * for good. The record keeps its content; only its stamp becomes now's.
   */
  private async settleClock(): Promise<void> {
    const wall = this.now();
    this.clock = tickHlc({ ms: 0, counter: 0 }, wall);
    const ahead: Array<{ table: RecordTable; record: { id: string; lastChange: ClockStamp } }> = [];
    for (const table of ["businesses", "clients", "documents", "payments", "designs"] as const) {
      for (const record of this.records[table].values()) {
        const received = receiveHlc(this.clock, record.lastChange.hlc, wall);
        if (received.ok) this.clock = received.clock;
        else if (!(table === "documents" && (record as Document).status === "issued")) {
          ahead.push({ table, record });
        }
      }
    }
    if (ahead.length === 0) return;
    const stamp = this.stamp();
    const writes: Write[] = ahead.map(({ table, record }) => {
      const next = freeze({ ...record, lastChange: stamp }, true) as never;
      this.records[table].set(record.id, next);
      return { op: "put", table, record: next } as Write;
    });
    await this.storage.apply({ writes });
    this.onNotice({
      kind: "restamped",
      count: ahead.length,
      message:
        `${ahead.length} record${ahead.length === 1 ? " was" : "s were"} saved by a device whose clock ` +
        `ran more than ${MAX_DRIFT_MS / 3_600_000} hour ahead. ${ahead.length === 1 ? "It keeps" : "They keep"} ` +
        "their content, stamped with this device's time instead.",
    });
  }

  /** The stamp of a change made now on this device. */
  private stamp(): ClockStamp {
    this.clock = tickHlc(this.clock, this.now());
    return { hlc: this.clock, deviceId: this.deviceId };
  }

  /**
   * Resolves once every write started so far has settled. An engine handing
   * over (its lock released to another tab's) waits for this first, or the
   * next engine could load the library before the last edit landed.
   */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  close(): void {
    this.closed = true;
    this.subscribers.clear();
  }

  private readonly inFlight = new Set<Promise<unknown>>();

  /** `storage.apply`, tracked so `idle` can wait for it. */
  private apply(writes: Write[]): Promise<unknown> {
    const p = this.storage.apply({ writes });
    this.inFlight.add(p);
    const done = () => void this.inFlight.delete(p);
    p.then(done, done);
    return p;
  }

  // ---- commands ------------------------------------------------------------

  /**
   * Runs `command` for view `client`. `commandId` names it: the same id
   * twice is applied once (a view resends what was not answered when the
   * engine moved to another tab). Resolves once the change is durable.
   */
  execute(client: string, commandId: string, command: unknown, resent = false): Promise<CommandResult> {
    const seen = this.done.get(commandId);
    if (seen) return seen;
    const result = this.run(client, commandId, command, resent);
    this.done.set(commandId, result);
    // An export's file is not kept for a resend: a backup can be hundreds of MB.
    void result.then((r) => {
      if (r.ok && r.value instanceof Blob) this.done.delete(commandId);
    });
    if (this.done.size > 2000) this.done.delete(this.done.keys().next().value!);
    return result;
  }

  /**
   * Synchronous up to the in-memory change for a command sent once: commands
   * from one view are applied in the order they arrive, with no await
   * between them. A resent one first looks for its operation — the previous
   * engine may have written it and died before answering.
   */
  private async run(client: string, commandId: string, raw: unknown, resent: boolean): Promise<CommandResult> {
    if (this.closed) return { ok: false, error: { code: "storage", message: "The engine is closed" } };
    const parsed = CommandSchema.safeParse(raw);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      return { ok: false, error: { code: "invalid", message: "Not a command this engine knows", problems } };
    }
    if (resent && (await this.storage.get("operations", commandId))) return { ok: true };
    try {
      return await this.dispatch(client, commandId, parsed.data);
    } catch (err) {
      if (err instanceof Refusal) return { ok: false, error: err.error };
      if (err instanceof EditError) return { ok: false, error: { code: "refused", message: err.message } };
      throw err;
    }
  }

  private async dispatch(client: string, commandId: string, c: Command): Promise<CommandResult> {
    switch (c.type) {
      case "createBusiness":
        return this.createBusiness(client, commandId, c);
      case "editBusiness":
        return this.editRecord(client, commandId, "businesses", c.id, c.edit, "Edit business");
      case "createClient":
        return this.createClient(client, commandId, c);
      case "editClient":
        return this.editRecord(client, commandId, "clients", c.id, c.edit, "Edit client");
      case "deleteClient":
        return this.tombstone(client, commandId, "clients", c.id, "Delete client");
      case "importClients":
        return this.importClients(client, commandId, c);
      case "createDraft":
        return this.createDraft(client, commandId, c);
      case "editDocument":
        return this.editDocument(client, commandId, c.id, c.edit, c.continues === true);
      case "editDesign":
        return this.editDesign(client, commandId, c);
      case "duplicateDesign":
        return this.duplicateDesign(client, commandId, c.designId, c.documentId);
      case "deleteDesign":
        return this.deleteDesign(client, commandId, c.designId);
      case "useDesignForDrafts":
        return this.useDesignForDrafts(client, commandId, c.designId);
      case "duplicateDocument":
        return this.duplicateDocument(client, commandId, c.id, c.newId);
      case "deleteDraft": {
        const doc = this.records.documents.get(c.id);
        if (doc?.status === "issued") throw refuse("refused", "An issued document is never deleted: correct it with a credit note");
        return this.tombstone(client, commandId, "documents", c.id, "Delete draft");
      }
      case "issue":
        return this.serialIssue(() => this.issue(client, commandId, c.id, c.acceptWarnings));
      case "createCreditNote":
        return this.createCreditNote(client, commandId, c);
      case "recordPayment":
        return this.recordPayment(client, commandId, c);
      case "deletePayment":
        return this.tombstone(client, commandId, "payments", c.id, "Delete payment");
      case "putAsset":
        return this.putAsset(c.asset);
      case "exportLibrary":
        return this.exportArchive("backup");
      case "exportDocument":
        return this.exportArchive("document", c.id);
      case "importArchive":
        return this.importArchive(c.file);
      case "undo":
        return this.undoRedo(client, commandId, "undo");
      case "redo":
        return this.undoRedo(client, commandId, "redo");
    }
  }

  private serialIssue(job: () => Promise<CommandResult>): Promise<CommandResult> {
    const run = this.issuing.then(job, job);
    this.issuing = run.catch(() => {});
    return run;
  }

  private get<T extends RecordTable>(table: T, id: string): RecordOf[T] {
    const r = this.records[table].get(id);
    if (!r) throw refuse("notFound", `No ${table.slice(0, -1)} ${id}`);
    return r as RecordOf[T];
  }

  /** The record `recipe` makes of the stored one, validated, with its patches. */
  private produce<T extends RecordTable>(
    table: T,
    base: RecordOf[T],
    recipe: (draft: Draft<RecordOf[T]>) => void,
  ): { next: RecordOf[T]; forward: Patch[]; inverse: Patch[] } | undefined {
    const [next, forward, inverse] = produceWithPatches(base, recipe);
    if (forward.length === 0) return undefined;
    return { next: next as RecordOf[T], forward: toPatches(forward), inverse: toPatches(inverse) };
  }

  /** `record` parsed by its table's schema, or the refusal saying why not. */
  private validate<T extends RecordTable>(table: T, record: RecordOf[T]): void {
    const r = SCHEMAS[table].safeParse(record);
    if (!r.success) {
      const problems = r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      throw refuse("refused", problems.map((p) => (p.path ? `${p.path}: ${p.message}` : p.message)).join("; "), problems);
    }
  }

  /**
   * Keeps `changes` in memory now — every subscriber hears of it in this
   * turn — and writes them, with an operation per document changed, in one
   * changeset. Resolves once it has committed; if storage refuses or fails,
   * the records are read back from storage and the refusal is returned.
   */
  private async commit(
    client: string,
    commandId: string,
    kind: string,
    changes: Array<RecordChange & { record: Business | Client | Document | Payment | DesignRecord }>,
    undo: { label: string; coalesce?: string; continues?: true } | undefined,
    extra: Write[] = [],
  ): Promise<CommandResult> {
    if (changes.length === 0 && extra.length === 0) return { ok: true };
    const stamp = this.stamp();
    const writes: Write[] = [...extra];
    let opIndex = 0;
    for (const change of changes) {
      const record = freeze({ ...change.record, lastChange: stamp }, true) as never;
      this.records[change.table].set(change.id, record);
      writes.push({ op: "put", table: change.table, record } as Write);
      if (change.table === "documents") {
        const op: Operation = {
          id: opIndex === 0 ? commandId : `${commandId}-${opIndex}`.slice(0, 64),
          documentId: change.id,
          hlc: stamp.hlc,
          deviceId: this.deviceId,
          kind,
          forward: change.forward,
          inverse: change.inverse,
        };
        opIndex++;
        writes.push({ op: "put", table: "operations", record: op });
      }
    }
    if (changes.some((c) => c.table === "payments")) this.reindexPayments();
    if (undo) this.pushUndo(client, { ...undo, changes: changes.map(stripRecord), at: this.now() });
    this.notify();

    try {
      await this.apply(writes);
      return { ok: true };
    } catch (err) {
      await this.reload(changes);
      const message =
        err instanceof ChangesetRejected ? err.message : `Could not save: ${err instanceof Error ? err.message : String(err)}`;
      const problems =
        err instanceof ChangesetRejected ? err.problems.map((p) => ({ path: `${p.table} ${p.id}`, message: p.message })) : undefined;
      return { ok: false, error: { code: "storage", message, ...(problems ? { problems } : {}) } };
    }
  }

  /** After a failed write: memory goes back to what storage holds. */
  private async reload(changes: ReadonlyArray<{ table: RecordTable; id: string }>): Promise<void> {
    for (const { table, id } of changes) {
      const stored = await this.storage.get(table, id);
      if (stored) this.records[table].set(id, freeze(stored, true) as never);
      else this.records[table].delete(id);
    }
    this.reindexPayments();
    for (const entries of this.history.values()) {
      const touched = (e: UndoEntry) => e.changes.some((c) => changes.some((x) => x.table === c.table && x.id === c.id));
      entries.undo = entries.undo.filter((e) => !touched(e));
      entries.redo = entries.redo.filter((e) => !touched(e));
    }
    this.notify();
  }

  private createBusiness(
    client: string,
    commandId: string,
    c: Extract<Command, { type: "createBusiness" }>,
  ): Promise<CommandResult> {
    const id = c.id ?? this.newId();
    if (this.records.businesses.has(id)) return Promise.resolve({ ok: true, value: id });
    const business: Business = {
      id,
      legalName: c.legalName ?? "",
      address: { lines: [] },
      taxIds: [],
      bankAccounts: [],
      defaults: { currency: "EUR", language: "en", designId: "classic", paperSize: "a4" },
      fiscalYearStart: { month: 1, day: 1 },
      numbering: { series: [] },
      createdAt: new Date(this.now()).toISOString(),
      lastChange: { hlc: this.clock, deviceId: this.deviceId },
    };
    this.validate("businesses", business);
    return this.created(client, commandId, "businesses", business, "Create business").then((r) =>
      r.ok ? { ok: true, value: id } : r,
    );
  }

  private createClient(
    client: string,
    commandId: string,
    c: Extract<Command, { type: "createClient" }>,
  ): Promise<CommandResult> {
    const id = c.id ?? this.newId();
    if (this.records.clients.has(id)) return Promise.resolve({ ok: true, value: id });
    const record: Client = {
      id,
      name: c.name ?? "",
      addresses: [],
      contacts: [],
      taxIds: [],
      createdAt: new Date(this.now()).toISOString(),
      lastChange: { hlc: this.clock, deviceId: this.deviceId },
    };
    this.validate("clients", record);
    return this.created(client, commandId, "clients", record, "Create client").then((r) =>
      r.ok ? { ok: true, value: id } : r,
    );
  }

  /** Many new clients in one changeset and one undo step, each made and checked as `createClient` makes one. */
  private importClients(
    client: string,
    commandId: string,
    c: Extract<Command, { type: "importClients" }>,
  ): Promise<CommandResult> {
    const at = new Date(this.now()).toISOString();
    const seen = new Set<string>();
    const changes = c.clients.map((input) => {
      if (this.records.clients.has(input.id) || seen.has(input.id)) throw refuse("refused", `Two clients cannot share the id ${input.id}`);
      seen.add(input.id);
      const record: Client = { ...input, createdAt: at, lastChange: { hlc: this.clock, deviceId: this.deviceId } };
      this.validate("clients", record);
      const forward: Patch[] = [{ op: "replace", path: [], value: record as never }];
      const inverse: Patch[] = [{ op: "add", path: ["deletedAt"], value: at }];
      return { table: "clients" as const, id: input.id, forward, inverse, record };
    });
    const n = changes.length;
    return this.commit(client, commandId, "importClients", changes, { label: `Import ${n} client${n === 1 ? "" : "s"}` }).then((r) =>
      r.ok ? { ok: true, value: n } : r,
    );
  }

  /** Commits a new record. Undoing its creation tombstones it; redoing restores it. */
  private created<T extends RecordTable>(
    client: string,
    commandId: string,
    table: T,
    record: RecordOf[T],
    label: string,
  ): Promise<CommandResult> {
    const forward: Patch[] = [{ op: "replace", path: [], value: record as never }];
    // Every record made here (a business, a client, a draft, a payment) is
    // deleted by tombstone, so that is what undoing its creation does.
    const inverse: Patch[] = [{ op: "add", path: ["deletedAt"], value: new Date(this.now()).toISOString() }];
    return this.commit(
      client,
      commandId,
      camel(label),
      [{ table, id: (record as { id: string }).id, forward, inverse, record }],
      { label },
    );
  }

  private editRecord(
    client: string,
    commandId: string,
    table: "businesses" | "clients",
    id: string,
    edit: SetEdit,
    label: string,
  ): Promise<CommandResult> {
    const base = this.get(table, id);
    if (base.deletedAt !== undefined) throw refuse("notFound", `That ${table.slice(0, -1)} was deleted`);
    const made = this.produce(table, base, (draft) => {
      const path = resolvePath(draft, edit.path);
      checkSettable(path, "other");
      setAt(draft as object, path, edit.value);
    });
    if (!made) return Promise.resolve({ ok: true });
    this.validate(table, made.next);
    const coalesce = `${table}/${id}/${JSON.stringify(edit.path)}`;
    return this.commit(client, commandId, table === "businesses" ? "editBusiness" : "editClient",
      [{ table, id, ...made, record: made.next }], { label, coalesce });
  }

  private tombstone(
    client: string,
    commandId: string,
    table: RecordTable,
    id: string,
    label: string,
  ): Promise<CommandResult> {
    const base = this.get(table, id);
    if ((base as { deletedAt?: string }).deletedAt !== undefined) return Promise.resolve({ ok: true });
    const at = new Date(this.now()).toISOString();
    const made = this.produce(table, base as never, (draft: { deletedAt?: string }) => {
      draft.deletedAt = at;
    });
    if (!made) return Promise.resolve({ ok: true });
    this.validate(table, made.next as never);
    return this.commit(client, commandId, camel(label), [{ table, id, ...made, record: made.next as never }], { label });
  }

  private createDraft(
    client: string,
    commandId: string,
    c: Extract<Command, { type: "createDraft" }>,
  ): Promise<CommandResult> {
    const id = c.id ?? this.newId();
    if (this.records.documents.has(id)) return Promise.resolve({ ok: true, value: id });
    const business = this.get("businesses", c.businessId);
    const seller = sellerSnapshot(business);
    if (!seller.ok) throw refuse("refused", seller.error);
    const d = business.defaults;
    const account = business.bankAccounts.find((a) => a.id === d.bankAccountId);
    const today = new Date(this.now()).toISOString().slice(0, 10);
    let doc: DraftDocument = {
      id,
      kind: "invoice",
      status: "draft",
      businessId: business.id,
      seller: seller.snapshot,
      issueDate: today,
      currency: d.currency,
      language: d.language,
      columns: [],
      lines: [],
      annexes: [],
      designId: d.designId,
      paperSize: d.paperSize,
      ...(d.terms ? { terms: d.terms } : {}),
      ...(account ? { paymentAccount: account } : {}),
      ...(d.thankYou !== undefined ? { thankYou: d.thankYou } : {}),
      ...(d.footerText !== undefined ? { footerText: d.footerText } : {}),
      ...(d.paymentLink !== undefined ? { paymentLink: d.paymentLink } : {}),
      createdAt: new Date(this.now()).toISOString(),
      lastChange: { hlc: this.clock, deviceId: this.deviceId },
    };
    const ctx = { newId: this.newId, clients: this.records.clients, business };
    doc = this.produce("documents", doc, (draft) => {
      const dd = draft as Draft<DraftDocument>;
      if (d.terms) applyDocumentEdit(dd, { op: "setTerms", terms: d.terms }, ctx);
      if (c.clientId !== undefined) applyDocumentEdit(dd, { op: "linkClient", clientId: c.clientId }, ctx);
      applyDocumentEdit(dd, { op: "addLine" }, ctx);
    })!.next as DraftDocument;
    this.validate("documents", doc);
    return this.created(client, commandId, "documents", doc, "Create draft").then((r) =>
      r.ok ? { ok: true, value: id } : r,
    );
  }

  private duplicateDocument(client: string, commandId: string, sourceId: string, newId?: string): Promise<CommandResult> {
    const source = this.get("documents", sourceId);
    const id = newId ?? this.newId();
    if (this.records.documents.has(id)) return Promise.resolve({ ok: true, value: id });
    const {
      number: _n,
      series: _s,
      fiscalYear: _f,
      sequence: _q,
      deletedAt: _d,
      creditFor: _c,
      ...rest
    } = source as Document & { deletedAt?: string; creditFor?: unknown };
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const copy = {
      ...structuredClone(rest),
      id,
      kind: "invoice",
      status: "draft",
      issueDate: today,
      createdAt: new Date(this.now()).toISOString(),
    } as DraftDocument;
    const due = dueDateFor(copy.terms, today);
    if (due) copy.dueDate = due;
    else delete copy.dueDate;
    this.validate("documents", copy);
    return this.created(client, commandId, "documents", copy, "Create draft").then((r) =>
      r.ok ? { ok: true, value: id } : r,
    );
  }

  private editDocument(client: string, commandId: string, id: string, edit: DocumentEdit, continues = false): Promise<CommandResult> {
    const base = this.get("documents", id);
    if (base.status === "issued") throw refuse("refused", "An issued document cannot be edited: correct it with a credit note");
    if (base.deletedAt !== undefined) throw refuse("notFound", "That draft was deleted");
    const business = this.records.businesses.get(base.businessId);
    const ctx = { newId: this.newId, clients: this.records.clients, business };
    const made = this.produce("documents", base, (draft) => {
      applyDocumentEdit(draft as Draft<DraftDocument>, edit, ctx);
      // Columns that drive a line's quantity or price follow every edit, in
      // the same change (one undo step): typing Hours moves the amount.
      applyDrivenFields(draft as Draft<DraftDocument>);
    });
    if (!made) return Promise.resolve({ ok: true });
    this.validate("documents", made.next);
    // Typing coalesces: a field's keystrokes, or a column's name or formula, are one undo step.
    // A choice made in one click — a design from the gallery, a currency — is a step of its own
    // (ARCHITECTURE 54's rule for designs), however quickly the next one follows.
    const chosen = edit.op === "set" && edit.path.length === 1 && CHOICE_FIELDS.has(String(edit.path[0]));
    const coalesce =
      edit.op === "set" && !chosen
        ? `documents/${id}/${JSON.stringify(edit.path)}`
        : edit.op === "editColumn" && (edit.changes.name !== undefined || edit.changes.formula !== undefined) && Object.keys(edit.changes).length === 1
          ? `documents/${id}/column/${edit.columnId}/${Object.keys(edit.changes)[0]}`
          : undefined;
    const label = EDIT_LABELS[edit.op];
    const kind = edit.op === "set" ? "setField" : edit.op;
    return this.commit(client, commandId, kind, [{ table: "documents", id, ...made, record: made.next }], {
      label,
      ...(coalesce ? { coalesce } : {}),
      ...(coalesce && continues ? { continues: true } : {}),
    });
  }

  /**
   * A change to the design `c.documentId` is shown in (PLAN decision 27).
   * A starter design — or a saved one deleted since — is copied first: the
   * copy is created, the draft pointed at it and the change applied to it,
   * in one changeset and one undo step. Applied synchronously, like every
   * command: the next change of a control dragged finds the draft on its
   * copy already and edits it in place.
   */
  private editDesign(client: string, commandId: string, c: Extract<Command, { type: "editDesign" }>): Promise<CommandResult> {
    const doc = this.get("documents", c.documentId);
    if (doc.status === "issued") throw refuse("refused", "An issued document keeps the design it was issued in");
    if (doc.deletedAt !== undefined) throw refuse("notFound", "That draft was deleted");
    const head = c.edit.path[0];
    if (typeof head !== "string" || !DESIGN_FIELDS.has(head)) {
      throw refuse("refused", "A design edit changes its name, theme, margins, page footer or sections");
    }
    const edit = (draft: Draft<DesignRecord>) => {
      const path = resolvePath(draft, c.edit.path);
      setAt(draft as object, path, c.edit.value);
    };
    // A value dragged or typed (a slider's number, a colour, a name) joins
    // the step before it on the same path, as typing does; a choice made in
    // one click (a pairing, a tone, a layout move, a toggle) is its own step,
    // so Ctrl/Cmd+Z takes back exactly the last thing the user did.
    const gradual = typeof c.edit.value === "number" || typeof c.edit.value === "string";
    const coalesce = (id: string) => (gradual ? `designs/${id}/${JSON.stringify(c.edit.path)}` : undefined);
    const saved = this.records.designs.get(doc.designId);
    if (saved && saved.deletedAt === undefined) {
      const made = this.produce("designs", saved, edit);
      if (!made) return Promise.resolve({ ok: true });
      this.validate("designs", made.next);
      const joins = coalesce(saved.id);
      return this.commit(client, commandId, "editDesign", [{ table: "designs", id: saved.id, ...made, record: made.next }], {
        label: "Edit design",
        ...(joins ? { coalesce: joins } : {}),
      });
    }
    const from = this.resolveDesign(doc.designId);
    const id = this.newId();
    const taken = [...this.records.designs.values()].filter((d) => d.deletedAt === undefined).map((d) => d.name);
    const copy: DesignRecord = {
      ...structuredClone(from),
      id,
      name: copyName(from.name, taken),
      createdAt: new Date(this.now()).toISOString(),
      lastChange: this.currentStamp(),
    };
    const made = this.produce("designs", copy, edit);
    const record = made ? made.next : copy;
    this.validate("designs", record);
    const pointed = this.produce("documents", doc, (draft) => {
      draft.designId = id;
    })!;
    this.validate("documents", pointed.next);
    return this.commit(
      client,
      commandId,
      "editDesign",
      [
        {
          table: "designs",
          id,
          // Created whole, so undoing the step tombstones it (as for any record made here).
          forward: [{ op: "replace", path: [], value: record as never }],
          inverse: [{ op: "add", path: ["deletedAt"], value: new Date(this.now()).toISOString() }],
          record,
        },
        { table: "documents", id: doc.id, ...pointed, record: pointed.next },
      ],
      { label: "Edit design", ...(coalesce(id) ? { coalesce: coalesce(id)! } : {}) },
    );
  }

  /**
   * The design `id` names: a saved design (a deleted one too: a draft on it
   * keeps its look), else the starter of that id, else Classic — a design
   * not here yet (sync, an import in progress) shows in Classic until it is.
   */
  /** A design the user can pick: a starter, or a live saved one. Anything else is refused. */
  private pickableDesign(id: string): Design {
    if (isStarterId(id)) return starterDesign(id);
    const saved = this.records.designs.get(id);
    if (!saved || saved.deletedAt !== undefined) throw refuse("notFound", "That design is not in this library");
    return designOf(saved);
  }

  private duplicateDesign(client: string, commandId: string, designId: string, documentId: string | undefined): Promise<CommandResult> {
    const from = this.pickableDesign(designId);
    const doc = documentId === undefined ? undefined : this.get("documents", documentId);
    if (doc && (doc.status !== "draft" || doc.deletedAt !== undefined)) throw refuse("refused", "An issued document keeps the design it was issued in");
    const id = this.newId();
    const taken = [...this.records.designs.values()].filter((d) => d.deletedAt === undefined).map((d) => d.name);
    const record: DesignRecord = {
      ...structuredClone(from),
      id,
      name: copyName(from.name, taken, "copy"),
      createdAt: new Date(this.now()).toISOString(),
      lastChange: this.currentStamp(),
    };
    this.validate("designs", record);
    const changes: Array<RecordChange & { record: Document | DesignRecord }> = [
      {
        table: "designs",
        id,
        // Created whole, so undoing the step tombstones it (as for any record made here).
        forward: [{ op: "replace", path: [], value: record as never }],
        inverse: [{ op: "add", path: ["deletedAt"], value: new Date(this.now()).toISOString() }],
        record,
      },
    ];
    if (doc) {
      const pointed = this.produce("documents", doc, (draft) => {
        draft.designId = id;
      });
      if (pointed) {
        this.validate("documents", pointed.next);
        changes.push({ table: "documents", id: doc.id, ...pointed, record: pointed.next });
      }
    }
    return this.commit(client, commandId, "duplicateDesign", changes, { label: doc ? "Save as my design" : "Duplicate design" }).then((r) =>
      r.ok ? { ok: true, value: id } : r,
    );
  }

  private deleteDesign(client: string, commandId: string, designId: string): Promise<CommandResult> {
    if (isStarterId(designId)) throw refuse("refused", "A starter design is part of the app: it cannot be deleted");
    const saved = this.records.designs.get(designId);
    if (!saved) throw refuse("notFound", "That design is not in this library");
    if (saved.deletedAt !== undefined) return Promise.resolve({ ok: true });
    const at = new Date(this.now()).toISOString();
    const made = this.produce("designs", saved, (draft) => {
      draft.deletedAt = at;
    })!;
    // The drafts on it keep their look: `resolveDesign` reads a tombstoned design.
    return this.commit(client, commandId, "deleteDesign", [{ table: "designs", id: designId, ...made, record: made.next }], { label: "Delete design" });
  }

  private useDesignForDrafts(client: string, commandId: string, designId: string): Promise<CommandResult> {
    this.pickableDesign(designId);
    const changes: Array<RecordChange & { record: Document | DesignRecord }> = [];
    for (const doc of this.records.documents.values()) {
      if (doc.status !== "draft" || doc.deletedAt !== undefined || doc.designId === designId) continue;
      const made = this.produce("documents", doc, (draft) => {
        draft.designId = designId;
      });
      if (!made) continue;
      this.validate("documents", made.next);
      changes.push({ table: "documents", id: doc.id, ...made, record: made.next });
    }
    if (changes.length === 0) return Promise.resolve({ ok: true });
    return this.commit(client, commandId, "useDesignForDrafts", changes, { label: "Use design for all drafts" });
  }

  private resolveDesign(id: string): Design {
    const saved = this.records.designs.get(id);
    return saved ? designOf(saved) : starterDesign(id);
  }

  private async recordPayment(
    client: string,
    commandId: string,
    c: Extract<Command, { type: "recordPayment" }>,
  ): Promise<CommandResult> {
    const doc = this.get("documents", c.documentId);
    const id = c.id ?? this.newId();
    if (this.records.payments.has(id)) return { ok: true, value: id };
    const payment: Payment = {
      id,
      documentId: doc.id,
      amount: c.amount,
      date: c.date,
      lastChange: { hlc: this.clock, deviceId: this.deviceId },
    };
    this.validate("payments", payment);
    const over = amountBoundProblem(doc, [...(this.paymentsByDoc.get(doc.id) ?? []), payment]);
    if (over) throw refuse("refused", over.message);
    const r = await this.created(client, commandId, "payments", payment, "Record payment");
    return r.ok ? { ok: true, value: id } : r;
  }

  private async createCreditNote(
    client: string,
    commandId: string,
    c: Extract<Command, { type: "createCreditNote" }>,
  ): Promise<CommandResult> {
    const invoice = this.get("documents", c.invoiceId);
    if (invoice.status !== "issued" || invoice.kind !== "invoice") {
      throw refuse("refused", "Only an issued invoice is corrected by a credit note");
    }
    const id = c.id ?? this.newId();
    if (this.records.documents.has(id)) return { ok: true, value: id };
    const made = creditNoteDraft(invoice, {
      id,
      issueDate: new Date(this.now()).toISOString().slice(0, 10),
      createdAt: new Date(this.now()).toISOString(),
      lastChange: { hlc: this.clock, deviceId: this.deviceId },
      ...(c.selection ? { selection: c.selection } : {}),
    });
    if (!made.ok) throw refuse("refused", made.error);
    const r = await this.created(client, commandId, "documents", made.draft, "Create draft");
    return r.ok ? { ok: true, value: id } : r;
  }

  private async putAsset(input: { mediaType: MediaType; originalName?: string | undefined; bytes: Uint8Array }): Promise<CommandResult> {
    const bytes = new Uint8Array(input.bytes);
    const asset: Asset = {
      hash: await assetHash(bytes),
      mediaType: input.mediaType,
      size: bytes.byteLength,
      ...(input.originalName ? { originalName: input.originalName } : {}),
    };
    if (!AssetSchema.safeParse(asset).success) throw refuse("refused", "Not a file the app can keep");
    try {
      await this.storage.putAsset(asset, new Blob([bytes]));
    } catch (err) {
      return { ok: false, error: { code: "storage", message: err instanceof Error ? err.message : String(err) } };
    }
    return { ok: true, value: asset.hash };
  }

  /** The bytes of a stored asset (an annex, an issued PDF), or `undefined`. */
  async readAsset(hash: string): Promise<{ asset: Asset; bytes: Uint8Array<ArrayBuffer> } | undefined> {
    const found = await this.storage.getAsset(hash);
    if (!found) return undefined;
    return { asset: found.asset, bytes: new Uint8Array(await found.bytes.arrayBuffer()) };
  }

  // ---- issuing ---------------------------------------------------------------

  private issuedSequences(doc: Pick<Document, "businessId" | "kind" | "issueDate">, seriesId: string, fiscalYear: number): number[] {
    const out: number[] = [];
    for (const d of this.records.documents.values()) {
      if (d.status === "issued" && d.businessId === doc.businessId && d.series === seriesId && d.fiscalYear === fiscalYear) {
        out.push(d.sequence);
      }
    }
    return out;
  }

  private previewIssue(id: string): IssuePreview | null {
    const doc = this.records.documents.get(id);
    if (!doc || doc.status !== "draft") return null;
    const business = this.records.businesses.get(doc.businessId);
    if (!business) return { ok: false, errors: [{ path: "businessId", message: "Its business is not in this library" }] };
    // Plan against the series' current sequences, without writing anything.
    const probe = planIssue(doc, business, [], this.currentStamp());
    if (!probe.ok) return probe;
    const plan = planIssue(
      doc,
      business,
      this.issuedSequences(doc, probe.allocation.series.id, probe.allocation.fiscalYear),
      this.currentStamp(),
    );
    return plan.ok ? { ok: true, number: plan.document.number, warnings: plan.warnings } : plan;
  }

  /** A document's annex files, in order. One that is not stored refuses the issue by name. */
  private async annexFiles(doc: Document): Promise<IssueAnnex[]> {
    return Promise.all(
      doc.annexes.map(async (a) => {
        const stored = await this.storage.getAsset(a.assetHash);
        if (!stored) throw refuse("refused", `The file of the annex “${a.title || a.assetHash.slice(0, 8)}” is not in this library`);
        return {
          title: a.title,
          fileName: stored.asset.originalName ?? `${a.title || "annex"}.pdf`,
          bytes: new Uint8Array(await stored.bytes.arrayBuffer()),
        };
      }),
    );
  }

  /** The images `design` names, read from storage. One that is not stored, or is not an image, refuses the issue. */
  private async imageFiles(design: Design): Promise<IssueImage[]> {
    return Promise.all(
      designAssets(design).map(async (hash) => {
        const stored = await this.storage.getAsset(hash);
        const path = stored ? imagePath(hash, stored.asset.mediaType) : undefined;
        if (!stored || !path) throw refuse("refused", "An image of this design is not in this library: remove it from the design, or choose it again");
        return { hash, path, bytes: new Uint8Array(await stored.bytes.arrayBuffer()) };
      }),
    );
  }

  private currentStamp(): ClockStamp {
    return { hlc: this.clock, deviceId: this.deviceId };
  }

  private async issue(client: string, commandId: string, id: string, acceptWarnings: boolean): Promise<CommandResult> {
    if (!this.issueRenderer) throw refuse("refused", "Issuing needs the PDF renderer, which this engine was started without");
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = this.get("documents", id);
      if (doc.status === "issued") return { ok: true, value: doc.number };
      if (doc.deletedAt !== undefined) throw refuse("notFound", "That draft was deleted");
      const business = this.get("businesses", doc.businessId);
      const preview = this.previewIssue(id);
      if (!preview || !preview.ok) {
        throw refuse("issueBlocked", "This document cannot be issued yet", preview && !preview.ok ? preview.errors : []);
      }
      if (preview.warnings.length > 0 && !acceptWarnings) {
        throw refuse("issueBlocked", "Confirm the warnings to issue", preview.warnings);
      }
      const probe = planIssue(doc, business, [], this.currentStamp());
      if (!probe.ok) throw refuse("issueBlocked", "This document cannot be issued yet", probe.errors);
      const stamp = this.stamp();
      const plan = planIssue(doc, business, this.issuedSequences(doc, probe.allocation.series.id, probe.allocation.fiscalYear), stamp);
      if (!plan.ok) throw refuse("issueBlocked", "This document cannot be issued yet", plan.errors);

      const issued = plan.document;
      const payments = this.paymentsByDoc.get(id) ?? [];
      const totals = computeTotals(issued, payments);
      // The business's logo and signature become the issued design's own pictures.
      const design = freezeImages(this.resolveDesign(issued.designId), business);
      const rendered = await this.issueRenderer.render(issued, totals, await this.annexFiles(issued), design, await this.imageFiles(design));
      // Edited while it rendered: what was rendered is not what would be issued.
      if (this.records.documents.get(id) !== doc) continue;

      const pdfAsset: Asset = {
        hash: await assetHash(rendered.pdf),
        mediaType: "application/pdf",
        size: rendered.pdf.byteLength,
      };
      const fontAssets = await Promise.all(
        rendered.fonts.map(async (f) => ({
          asset: {
            hash: await assetHash(f.bytes),
            mediaType: f.mediaType,
            size: f.bytes.byteLength,
            ...(f.originalName ? { originalName: f.originalName } : {}),
          } satisfies Asset,
          bytes: f.bytes,
        })),
      );
      const record = freezeIssuedRecord({
        document: issued,
        totals,
        design: rendered.design,
        fonts: [...new Set(fontAssets.map((f) => f.asset.hash))],
        pdf: pdfAsset.hash,
        appVersion: this.appVersion,
        issuedAt: new Date(this.now()).toISOString(),
      });
      if (!record.ok) throw refuse("refused", record.error);

      const writes: Write[] = [];
      const putAsset = (asset: Asset, bytes: Uint8Array<ArrayBuffer>) => {
        if (!writes.some((w) => w.op === "put" && w.table === "assets" && w.record.hash === asset.hash)) {
          writes.push({ op: "put", table: "assets", record: asset, bytes: new Blob([bytes]) });
        }
      };
      putAsset(pdfAsset, rendered.pdf);
      for (const f of fontAssets) putAsset(f.asset, f.bytes);
      const op: Operation = {
        id: commandId,
        documentId: id,
        hlc: stamp.hlc,
        deviceId: this.deviceId,
        kind: "issue",
        forward: [{ op: "replace", path: [], value: issued as never }],
        inverse: [{ op: "replace", path: [], value: doc as never }],
      };
      writes.push(
        { op: "put", table: "documents", record: issued },
        { op: "put", table: "issuedRecords", record: record.record },
        { op: "put", table: "operations", record: op },
      );
      if (plan.business) writes.push({ op: "put", table: "businesses", record: plan.business });

      try {
        await this.apply(writes);
      } catch (err) {
        // Another engine (sync, another device) took the number: read back and retry.
        if (err instanceof ChangesetRejected && err.problems.some((p) => p.code === "unique")) {
          const docs = await this.storage.listDocuments({ status: "issued" });
          for (const d of docs) this.records.documents.set(d.id, freeze(d, true));
          continue;
        }
        return { ok: false, error: { code: "storage", message: err instanceof Error ? err.message : String(err) } };
      }
      this.records.documents.set(id, freeze(issued, true));
      if (plan.business) this.records.businesses.set(plan.business.id, freeze(plan.business, true));
      this.issuedPdfs.set(id, pdfAsset.hash);
      const frozen = parseDesign(record.record.design.design);
      this.issuedDesigns.set(id, frozen.ok ? frozen.design : null);
      // An issued document is never changed again: no undo step can reach it.
      for (const entries of this.history.values()) {
        const touches = (e: UndoEntry) => e.changes.some((ch) => ch.table === "documents" && ch.id === id);
        entries.undo = entries.undo.filter((e) => !touches(e));
        entries.redo = entries.redo.filter((e) => !touches(e));
      }
      this.notify();
      return { ok: true, value: issued.number };
    }
    return { ok: false, error: { code: "storage", message: "The number was taken three times in a row; try again" } };
  }

  // ---- archives (M5) ---------------------------------------------------------

  private async exportArchive(kind: "backup" | "document", id?: string): Promise<CommandResult> {
    // Every edit made so far is in storage first: the archive is read from there.
    await this.idle();
    const contents = id === undefined ? await libraryContents(this.storage) : await documentContents(this.storage, id);
    if (!contents) throw refuse("notFound", "That document is not here");
    const file = await writeArchive(kind, contents, { appVersion: this.appVersion, createdAt: new Date(this.now()).toISOString() });
    return { ok: true, value: file };
  }

  /**
   * After this library replaced a newer copy of itself (a snapshot restored,
   * desktop, PLAN DT2): brings in every document `from` — that newer copy —
   * holds issued and this library lacks or holds only as a draft, with its
   * issued record, PDF as sent, payments, client and business, as an
   * import would. Nothing else of `from` comes back: restoring is going
   * back. Says how many documents came in (issued here now) and what was
   * left out; undefined when there was nothing to carry.
   */
  async carryIssued(from: StoragePort): Promise<{ documents: number; problems: ImportReport["problems"] } | undefined> {
    const contents = await issuedMissing(from, (id) => this.records.documents.get(id));
    if (!contents) return undefined;
    const file = await writeArchive("backup", contents, { appVersion: this.appVersion, createdAt: new Date(this.now()).toISOString() });
    const result = await this.importArchive(file);
    if (!result.ok) throw new Error(result.error.message);
    const report = result.value as ImportReport;
    const documents = contents.documents.filter((d) => this.records.documents.get(d.id)?.status === "issued").length;
    return { documents, problems: report.problems };
  }

  private async importArchive(file: Blob): Promise<CommandResult> {
    let read: Awaited<ReturnType<typeof readArchive>>;
    try {
      read = await readArchive(file);
    } catch (err) {
      throw refuse("refused", err instanceof Error ? err.message : String(err));
    }
    const problems: ImportPlan["problems"] = [];
    const stored = new Set<string>();
    for (const [hash, { asset, bytes }] of read.assets) {
      if (await this.storage.hasAsset(hash)) continue; // the same bytes, already here
      try {
        await this.storage.putAsset(asset, bytes);
        stored.add(hash);
      } catch (err) {
        problems.push({ entry: `assets/${hash}`, message: `Could not be saved: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
    const plan = planImport(read, { get: (table, id) => this.records[table].get(id) }, (stamp) => {
      const received = receiveHlc(this.clock, stamp.hlc, this.now());
      if (received.ok) {
        this.clock = received.clock;
        return undefined;
      }
      return this.stamp();
    });
    let added = 0;
    let unchanged = plan.unchanged;
    const written: Array<{ table: RecordTable; id: string }> = [];
    const named = new Set<string>();
    for (const step of plan.steps) {
      // Another view may have changed this record while earlier steps were
      // written: its edit is newer than the archive, so it stays.
      if (this.records[step.table].get(step.record.id) !== step.here) {
        unchanged++;
        continue;
      }
      // Memory first, then the write, as every commit does: no edit made
      // meanwhile can be written under this one and then lost.
      this.records[step.table].set(step.record.id, freeze(step.record, true) as never);
      try {
        await this.apply(step.writes);
        added++;
        written.push({ table: step.table, id: step.record.id });
        for (const w of step.writes) {
          if (w.op !== "put") continue;
          if (w.table === "documents") for (const a of w.record.annexes) named.add(a.assetHash);
          if (w.table === "issuedRecords") for (const h of [w.record.pdf, ...w.record.fonts]) named.add(h);
        }
      } catch (err) {
        await this.reload([{ table: step.table, id: step.record.id }]);
        problems.push({ entry: step.entry, message: err instanceof Error ? err.message : String(err) });
      }
    }
    // Files stored for records that did not go in are named by nothing: let them go.
    for (const hash of stored) {
      if (named.has(hash)) continue;
      await this.apply([{ op: "delete", table: "assets", id: hash }]).catch(() => {
        // Named by a record after all (one already here): it stays.
      });
    }
    // Undo steps recorded against the records now replaced would apply old
    // patches to new contents: they go, as after any write read back.
    this.dropHistory(written);
    this.reindexPayments();
    this.notify();
    const report: ImportReport = {
      kind: read.kind,
      added,
      unchanged,
      files: [...stored].filter((h) => named.has(h)).length,
      problems: [...plan.problems, ...problems],
      notices: plan.notices,
    };
    return { ok: true, value: report };
  }

  /** Forgets every undo and redo step that touches one of `changes`' records. */
  private dropHistory(changes: ReadonlyArray<{ table: RecordTable; id: string }>): void {
    if (changes.length === 0) return;
    for (const entries of this.history.values()) {
      const touched = (e: UndoEntry) => e.changes.some((c) => changes.some((x) => x.table === c.table && x.id === c.id));
      entries.undo = entries.undo.filter((e) => !touched(e));
      entries.redo = entries.redo.filter((e) => !touched(e));
    }
  }

  // ---- undo ------------------------------------------------------------------

  private stacks(client: string) {
    let s = this.history.get(client);
    if (!s) {
      s = { undo: [], redo: [] };
      this.history.set(client, s);
    }
    return s;
  }

  private pushUndo(client: string, entry: UndoEntry): void {
    const s = this.stacks(client);
    const last = s.undo[s.undo.length - 1];
    // The step before takes this one when both change one control: the
    // same record (and, for a design copied from a starter, the step that
    // made the copy — the copy is the record this one changes).
    const [b] = entry.changes;
    const into =
      entry.coalesce !== undefined &&
      last?.coalesce === entry.coalesce &&
      (entry.continues === true || entry.at - last.at < COALESCE_MS) &&
      entry.changes.length === 1
        ? last.changes.findIndex((c) => c.table === b!.table && c.id === b!.id)
        : -1;
    if (last && into >= 0) {
      const a = last.changes[into]!;
      last.changes = last.changes.map((c, i) =>
        i === into ? { ...a, forward: [...a.forward, ...b!.forward], inverse: [...b!.inverse, ...a.inverse] } : c,
      );
      last.at = entry.at;
    } else {
      s.undo.push(entry);
      if (s.undo.length > UNDO_LIMIT) s.undo.shift();
    }
    s.redo = [];
  }

  private async undoRedo(client: string, commandId: string, which: "undo" | "redo"): Promise<CommandResult> {
    const s = this.stacks(client);
    const from = which === "undo" ? s.undo : s.redo;
    const to = which === "undo" ? s.redo : s.undo;
    const entry = from.pop();
    if (!entry) return { ok: false, error: { code: "nothingToUndo", message: `Nothing to ${which}` } };
    const ordered = which === "undo" ? [...entry.changes].reverse() : entry.changes;
    const changes: Array<RecordChange & { record: never }> = [];
    try {
      for (const ch of ordered) {
        const base = this.get(ch.table, ch.id);
        if (ch.table === "documents" && (base as Document).status === "issued") {
          throw refuse("refused", "That document has been issued since: it cannot change");
        }
        const patches = which === "undo" ? ch.inverse : ch.forward;
        const next = applyPatches(base as object, patches as ImmerPatch[]) as never;
        this.validate(ch.table, next);
        changes.push({
          table: ch.table,
          id: ch.id,
          forward: patches,
          inverse: which === "undo" ? ch.forward : ch.inverse,
          record: next,
        });
      }
    } catch (err) {
      // The record moved on (another view, another tab) so this step no longer applies: drop it.
      if (err instanceof Refusal) return { ok: false, error: err.error };
      return { ok: false, error: { code: "refused", message: `Cannot ${which}: ${err instanceof Error ? err.message : String(err)}` } };
    }
    to.push(entry);
    const r = await this.commit(client, commandId, which, changes, undefined);
    return r.ok ? { ok: true, value: entry.label } : r;
  }

  // ---- queries ---------------------------------------------------------------

  /**
   * Subscribes `listener` to `query` for view `client`: called now with the
   * result, and again each time it changes. Returns the unsubscribe.
   */
  subscribe(client: string, query: unknown, listener: (result: unknown) => void): () => void {
    const parsed = QuerySchema.safeParse(query);
    if (!parsed.success) throw new Error(`Not a query: ${parsed.error.message}`);
    const sub: Subscriber = { client, query: parsed.data, listener, last: undefined, lastKey: undefined };
    this.subscribers.add(sub);
    this.evaluate(sub, true);
    return () => void this.subscribers.delete(sub);
  }

  /** The result of `query` now, without subscribing. */
  read(client: string, query: Query): unknown {
    return this.compute(client, query).value;
  }

  /**
   * Tells every subscriber whose result changed. Runs inside a commit,
   * before the write: a subscriber that throws (a result its transport
   * cannot carry) must not stop the edit being saved, so its error is
   * rethrown on its own task — where the error sink sees it — and the
   * others are still told.
   */
  private notify(): void {
    for (const sub of [...this.subscribers]) {
      try {
        this.evaluate(sub, false);
      } catch (err) {
        setTimeout(() => {
          throw err;
        }, 0);
      }
    }
  }

  /** A view went away: its history goes with it. */
  forget(client: string): void {
    this.history.delete(client);
    for (const sub of [...this.subscribers]) if (sub.client === client) this.subscribers.delete(sub);
  }

  private evaluate(sub: Subscriber, first: boolean): void {
    const { value, key } = this.compute(sub.client, sub.query);
    if (!first && key === sub.lastKey) return;
    sub.last = value;
    sub.lastKey = key;
    sub.listener(value);
  }

  /** A query's result and a key that changes whenever the result does. */
  private compute(client: string, query: Query): { value: unknown; key: string } {
    switch (query.type) {
      case "directory": {
        const d = this.directory();
        return { value: d, key: identityKey(d) };
      }
      case "register": {
        const r = this.register();
        return { value: r, key: identityKey(r) };
      }
      case "document": {
        const view = this.documentView(query.id);
        return { value: view, key: view ? identityKey(view) : "null" };
      }
      case "issuePreview": {
        const p = this.previewIssue(query.id);
        return { value: p, key: JSON.stringify(p) };
      }
      case "designs": {
        const d = this.designs();
        return { value: d, key: JSON.stringify(d) };
      }
      case "history": {
        const s = this.stacks(client);
        const h: History = {
          canUndo: s.undo.length > 0,
          canRedo: s.redo.length > 0,
          ...(s.undo.length ? { undoLabel: s.undo[s.undo.length - 1]!.label } : {}),
          ...(s.redo.length ? { redoLabel: s.redo[s.redo.length - 1]!.label } : {}),
        };
        return { value: h, key: JSON.stringify(h) };
      }
    }
  }

  private directoryCache: { key: string; value: Directory } | undefined;

  /**
   * The same object while nothing in it changed — an edit to a document
   * leaves it alone (its counts move only when a document is added,
   * deleted, or changes client), so subscribers are told nothing.
   */
  private directory(): Directory {
    const live = <T extends { deletedAt?: string }>(m: Map<string, T>) => [...m.values()].filter((r) => r.deletedAt === undefined);
    const documentCounts: Record<string, number> = {};
    for (const doc of this.records.documents.values()) {
      if (doc.status === "draft" && doc.deletedAt !== undefined) continue;
      const client = doc.buyer?.clientId;
      if (client) documentCounts[client] = (documentCounts[client] ?? 0) + 1;
    }
    const value: Directory = { businesses: live(this.records.businesses), clients: live(this.records.clients), documentCounts };
    const key = identityKey(value);
    if (this.directoryCache?.key === key) return this.directoryCache.value;
    this.directoryCache = { key, value };
    return value;
  }

  private designs(): Designs {
    const usedBy = new Map<string, number>();
    for (const doc of this.records.documents.values()) {
      if (doc.status !== "draft" || doc.deletedAt !== undefined) continue;
      usedBy.set(doc.designId, (usedBy.get(doc.designId) ?? 0) + 1);
    }
    const designs = [...this.records.designs.values()]
      .filter((d) => d.deletedAt === undefined)
      .map((d) => ({ id: d.id, name: d.name, usedBy: usedBy.get(d.id) ?? 0, design: designOf(d) }))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
    return { designs };
  }

  private registerCache: { key: string; value: Register } | undefined;

  private register(): Register {
    const documents: DocumentSummary[] = [];
    for (const doc of this.records.documents.values()) {
      if (doc.status === "draft" && doc.deletedAt !== undefined) continue;
      documents.push(this.summary(doc));
    }
    const value: Register = { documents };
    const key = identityKey(value);
    if (this.registerCache?.key === key) return this.registerCache.value;
    this.registerCache = { key, value };
    return value;
  }

  private summary(doc: Document): DocumentSummary {
    const paid = this.paymentsByDoc.get(doc.id);
    const cached = this.summaries.get(doc.id);
    if (cached && cached.doc === doc && cached.paid === paid) return cached.summary;
    const totals = computeTotals(doc, paid ?? []);
    const summary: DocumentSummary = {
      id: doc.id,
      kind: doc.kind,
      status: doc.status,
      ...(doc.status === "issued" ? { number: doc.number } : {}),
      businessId: doc.businessId,
      ...(doc.buyer?.clientId ? { clientId: doc.buyer.clientId } : {}),
      buyerName: doc.buyer?.name ?? "",
      issueDate: doc.issueDate,
      ...(doc.dueDate ? { dueDate: doc.dueDate } : {}),
      currency: doc.currency,
      lineCount: doc.lines.length,
      ...(doc.lines[0]?.title ? { firstLine: doc.lines[0].title } : {}),
      total: totals.total,
      paid: totals.paid,
      balanceDue: totals.balanceDue,
      ...(doc.kind === "creditNote" ? { credits: doc.creditFor.number } : {}),
      createdAt: doc.createdAt,
      changedAt: doc.lastChange.hlc.ms,
    };
    this.summaries.set(doc.id, { doc, paid, summary });
    return summary;
  }

  private documentViews = new Map<
    string,
    { doc: Document; paid: Payment[] | undefined; pdf: string | undefined; design: Design | undefined; view: DocumentView }
  >();

  private documentView(id: string): DocumentView | null {
    const doc = this.records.documents.get(id);
    if (!doc || (doc.status === "draft" && doc.deletedAt !== undefined)) return null;
    const paid = this.paymentsByDoc.get(id);
    const pdf = this.issuedPdfs.get(id);
    if (doc.status === "issued" && pdf === undefined) void this.loadIssuedPdf(id);
    // An issued document shows the design it was issued in, once its record
    // is read; a draft the one it names now.
    const frozen = this.issuedDesigns.get(id);
    const design =
      doc.status !== "issued"
        ? this.resolveDesign(doc.designId)
        : frozen !== undefined
          ? (frozen ?? this.resolveDesign(doc.designId))
          : undefined;
    const cached = this.documentViews.get(id);
    if (cached && cached.doc === doc && cached.paid === paid && cached.pdf === pdf && cached.design === design) return cached.view;
    const view: DocumentView = {
      document: doc,
      totals: computeTotals(doc, paid ?? []),
      payments: paid ?? [],
      ...(pdf ? { issuedPdf: pdf } : {}),
      ...(design ? { design } : {}),
    };
    this.documentViews.set(id, { doc, paid, pdf, design, view });
    return view;
  }

  private async loadIssuedPdf(id: string): Promise<void> {
    if (this.issuedPdfs.has(id)) return;
    this.issuedPdfs.set(id, "");
    try {
      const record = await this.storage.get("issuedRecords", id);
      // A snapshot this build cannot read as a design (written before
      // designs had a shape) shows in the design its id names today.
      const frozen = record ? parseDesign(record.design.design) : undefined;
      this.issuedDesigns.set(id, frozen?.ok ? frozen.design : null);
      if (record) this.issuedPdfs.set(id, record.pdf);
      this.notify();
    } catch {
      // Meanwhile it shows, in the design its id names today; read again a
      // second later (the next look at it), not at once — storage failing
      // for good must not become a loop.
      this.issuedDesigns.set(id, null);
      setTimeout(() => {
        this.issuedPdfs.delete(id);
        this.notify();
      }, 1000);
      this.notify();
    }
  }

  private reindexPayments(): void {
    const next = new Map<string, Payment[]>();
    for (const p of this.records.payments.values()) {
      if (p.deletedAt !== undefined) continue;
      const list = next.get(p.documentId);
      if (list) list.push(p);
      else next.set(p.documentId, [p]);
    }
    // Keep the old array where a document's payments did not change, so views keyed on it stay.
    for (const [docId, list] of next) {
      list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
      const old = this.paymentsByDoc.get(docId);
      if (old && old.length === list.length && old.every((p, i) => p === list[i])) next.set(docId, old);
    }
    this.paymentsByDoc = next;
  }
}

const EDIT_LABELS: Record<DocumentEdit["op"], string> = {
  set: "Edit",
  addLine: "Add line",
  editLines: "Edit cells",
  removeLine: "Delete line",
  duplicateLine: "Duplicate line",
  moveLine: "Move line",
  linkClient: "Change client",
  setTerms: "Change terms",
  setIssueDate: "Change issue date",
  attachAnnex: "Attach annex",
  removeAnnex: "Remove annex",
  moveAnnex: "Move annex",
  toggleCitation: "Change citation",
  addColumn: "Add column",
  editColumn: "Edit column",
  removeColumn: "Remove column",
};

function camel(label: string): string {
  const words = label.toLowerCase().split(/\s+/);
  return words[0]! + words.slice(1).map((w) => w[0]!.toUpperCase() + w.slice(1)).join("");
}

/** immer's patches as the model's (`Patch`): the same shape, values JSON. */
function toPatches(patches: ImmerPatch[]): Patch[] {
  return patches.map((p) =>
    p.op === "remove"
      ? { op: "remove", path: p.path as Array<string | number> }
      : { op: p.op, path: p.path as Array<string | number>, value: (p.value === undefined ? null : p.value) as never },
  );
}

/**
 * A saved design as the page and the PDF take it: the design alone, without
 * the record's stamps — the same object while the record is, so a view
 * keyed on it re-renders only when the design changed.
 */
const designs = new WeakMap<DesignRecord, Design>();
function designOf(record: DesignRecord): Design {
  let d = designs.get(record);
  if (!d) {
    const { createdAt: _c, lastChange: _l, deletedAt: _d, ...design } = record;
    d = design;
    designs.set(record, d);
  }
  return d;
}

function stripRecord(c: RecordChange & { record?: unknown }): RecordChange {
  return { table: c.table, id: c.id, forward: c.forward, inverse: c.inverse };
}

/**
 * A key that changes whenever a result built from immutable records does:
 * the records' identities, by a per-object number.
 */
const ids = new WeakMap<object, number>();
let nextIdentity = 1;
function identityOf(o: object): number {
  let n = ids.get(o);
  if (n === undefined) {
    n = nextIdentity++;
    ids.set(o, n);
  }
  return n;
}
function identityKey(value: Directory | Register | DocumentView): string {
  if ("businesses" in value) {
    return [
      value.businesses.map(identityOf).join(","),
      value.clients.map(identityOf).join(","),
      Object.entries(value.documentCounts).map(([id, n]) => `${id}:${n}`).join(","),
    ].join("|");
  }
  if ("documents" in value) return value.documents.map(identityOf).join(",");
  return [identityOf(value.document), identityOf(value.payments), value.issuedPdf ?? "", value.design ? identityOf(value.design) : ""].join("|");
}

export type { Id };
