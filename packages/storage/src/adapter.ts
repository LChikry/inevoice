import type { AnnexBytes, Client, Invoice, Profile, Template } from "@invoice-maker/core";

/**
 * The only storage surface apps may touch. Implementations: Dexie/IndexedDB
 * (web), in-memory (tests), SQLite/files (future Electron).
 *
 * **Annex bytes live apart from the invoice row** (ADR-0009). An invoice lists
 * its annexes; their PDFs are kept under (invoice id, annex id). The port keeps
 * one rule true at every commit, and no caller has to help:
 *
 * > bytes are stored for an annex **if and only if** the stored invoice lists it.
 *
 * There is deliberately no way to write or delete annex bytes on their own —
 * every such method would be a way to break that rule.
 */
export interface StorageAdapter {
  getInvoice(id: string): Promise<Invoice | undefined>;

  /**
   * Write an invoice row and bring its annex bytes into line with it, as one
   * atomic step:
   *
   * - `newAnnexBytes` are stored for the annexes the row lists (bytes offered
   *   for an annex it does not list are ignored);
   * - bytes of annexes the row no longer lists are deleted;
   * - bytes already stored are **not rewritten** — that is the point of keeping
   *   them off the row.
   *
   * Rejects with `MissingAnnexBytesError`, writing nothing, when the row lists
   * an annex that has no bytes, stored or supplied.
   */
  putInvoice(invoice: Invoice, newAnnexBytes?: AnnexBytes): Promise<void>;

  /** Deletes the invoice and the bytes of its annexes. */
  deleteInvoice(id: string): Promise<void>;

  /** Sorted by updatedAt, newest first. Carries no PDF bytes. */
  listInvoices(): Promise<Invoice[]>;

  /** An invoice's annex PDFs, keyed by annex id. Empty for an unknown invoice. */
  getAnnexBytes(invoiceId: string): Promise<Map<string, Blob>>;

  getClient(id: string): Promise<Client | undefined>;
  /**
   * Rejects with core's `AcronymTakenError` when a *different* client already
   * has this acronym: acronyms are unique, and this is where that is enforced.
   */
  putClient(client: Client): Promise<void>;
  deleteClient(id: string): Promise<void>;
  /** Sorted by name, A→Z. */
  listClients(): Promise<Client[]>;

  getProfile(): Promise<Profile | undefined>;
  setProfile(profile: Profile): Promise<void>;

  listTemplates(): Promise<Template[]>;
  putTemplate(template: Template): Promise<void>;
  deleteTemplate(id: string): Promise<void>;

  /** Wipe everything (import-restore, tests). */
  clearAll(): Promise<void>;
}

/** An invoice was about to be stored listing an annex whose PDF is nowhere. */
export class MissingAnnexBytesError extends Error {
  constructor(
    readonly invoiceId: string,
    readonly annexTitles: readonly string[],
  ) {
    super(
      `Cannot save the invoice: no PDF is stored for ${
        annexTitles.length === 1 ? "annex" : "annexes"
      } ${annexTitles.map((t) => `"${t}"`).join(", ")}.`,
    );
    this.name = "MissingAnnexBytesError";
  }
}

/**
 * What `putInvoice` must do to the stored annex bytes — the rule itself, kept
 * out of the adapters so that every backend applies the same one.
 *
 * @param storedIds annex ids that already have bytes stored for this invoice.
 * @throws MissingAnnexBytesError when a listed annex has bytes in neither place.
 */
export function planAnnexBytes(
  invoice: Invoice,
  storedIds: Iterable<string>,
  supplied: AnnexBytes = new Map(),
): { put: Array<[annexId: string, data: Blob]>; remove: string[] } {
  const stored = new Set(storedIds);
  const listed = new Set(invoice.annexes.map((a) => a.id));

  const put: Array<[string, Blob]> = [];
  const missing: string[] = [];
  for (const annex of invoice.annexes) {
    const data = supplied.get(annex.id);
    if (data) put.push([annex.id, data]);
    else if (!stored.has(annex.id)) missing.push(annex.title || annex.fileName);
  }
  if (missing.length > 0) throw new MissingAnnexBytesError(invoice.id, missing);

  return { put, remove: [...stored].filter((id) => !listed.has(id)) };
}
