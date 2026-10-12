import { newId } from "../id";
import type { Client, PortableInvoice, Profile, SlotName } from "../types";
import type { BackupRecord, InvalidRecord } from "./codec";

/**
 * Import policy, as a pure function.
 *
 * Everything about *what an import does* to existing data lives here: which
 * records collide, which are duplicated, which are skipped, what the user has
 * to be asked, and what they get told afterwards. Executing the plan is
 * somebody else's job — this module never touches storage, so the whole policy
 * matrix is testable without a database.
 *
 * The rules (see docs/adr/… and the remediation plan's decisions #9, #10, #12):
 *
 * - **Invoices** duplicate on an id collision, under a fresh id. Never clobber.
 *   The copy keeps its annex ids: annex bytes are stored under the invoice id
 *   *and* the annex id, so a duplicate's annexes cannot collide with the
 *   original's — which is exactly the case this rule creates.
 * - **Clients** skip on an id collision, keeping the local record. A UUID
 *   collision means it is the same client, and importing a copy under a new id
 *   would orphan the invoices in the same file that reference the original id.
 * - **The profile** is a singleton, so overwriting one that already exists
 *   needs the user's consent. Importing into an empty profile does not.
 * - **Invalid records** are reported, not fatal. Everything valid still lands.
 */

export interface ExistingState {
  invoiceIds: ReadonlySet<string>;
  clientIds: ReadonlySet<string>;
  hasProfile: boolean;
}

export interface CoercedInvoice {
  /** The invoice's number, or its id when it has none yet. */
  label: string;
  slots: SlotName[];
}

export interface ImportReport {
  invoicesAdded: number;
  /** Of those, how many arrived under a fresh id because theirs collided. */
  invoicesDuplicated: number;
  clientsAdded: number;
  /** Colliding client ids: the local record was kept. */
  clientsSkipped: number;
  profileIncluded: boolean;
  /** Invoices that referenced a variant we do not have, per slot. */
  coerced: CoercedInvoice[];
  invalid: InvalidRecord[];
}

export interface ImportPlan {
  /** Each with the annex bytes to store alongside it. */
  invoices: PortableInvoice[];
  clients: Client[];
  /** Present only when the file carried one. */
  profile?: Profile;
  /** True when writing `profile` would overwrite an existing one — ask first. */
  needsProfileConsent: boolean;
  report: ImportReport;
}

export interface PlanOptions {
  /** Injected so tests can assert the ids a duplicate is given. */
  newId?: () => string;
}

export function planImport(
  decoded: { records: readonly BackupRecord[]; invalid: readonly InvalidRecord[] },
  existing: ExistingState,
  options: PlanOptions = {},
): ImportPlan {
  const mintId = options.newId ?? newId;

  const invoices: PortableInvoice[] = [];
  const clients: Client[] = [];
  let profile: Profile | undefined;

  const report: ImportReport = {
    invoicesAdded: 0,
    invoicesDuplicated: 0,
    clientsAdded: 0,
    clientsSkipped: 0,
    profileIncluded: false,
    coerced: [],
    invalid: [...decoded.invalid],
  };

  // Ids claimed so far — the existing ones plus everything this file has
  // already contributed, so two records colliding inside one file behave the
  // same as one colliding with the database.
  const takenInvoiceIds = new Set(existing.invoiceIds);
  const takenClientIds = new Set(existing.clientIds);

  for (const record of decoded.records) {
    if (record.kind === "profile") {
      // Last profile line wins; a backup only ever writes one.
      profile = record.profile;
      report.profileIncluded = true;
      continue;
    }

    if (record.kind === "client") {
      if (takenClientIds.has(record.client.id)) {
        report.clientsSkipped++;
        continue;
      }
      takenClientIds.add(record.client.id);
      clients.push(record.client);
      report.clientsAdded++;
      continue;
    }

    let invoice = record.invoice;
    if (takenInvoiceIds.has(invoice.id)) {
      invoice = { ...invoice, id: mintId() };
      report.invoicesDuplicated++;
    }
    takenInvoiceIds.add(invoice.id);
    invoices.push({ invoice, annexBytes: record.annexBytes });
    report.invoicesAdded++;

    if (record.coercedSlots.length > 0) {
      report.coerced.push({
        label: invoice.number ?? invoice.id,
        slots: record.coercedSlots,
      });
    }
  }

  return {
    invoices,
    clients,
    ...(profile !== undefined ? { profile } : {}),
    needsProfileConsent: profile !== undefined && existing.hasProfile,
    report,
  };
}

/** One-line English summary of an import, for a toast. */
export function summarizeImport(report: ImportReport): string {
  const parts: string[] = [];
  if (report.invoicesAdded) {
    parts.push(`${report.invoicesAdded} invoice${report.invoicesAdded === 1 ? "" : "s"}`);
  }
  if (report.clientsAdded) {
    parts.push(`${report.clientsAdded} client${report.clientsAdded === 1 ? "" : "s"}`);
  }
  if (report.profileIncluded) parts.push("profile");

  let msg = parts.length ? `Imported ${parts.join(", ")}.` : "Nothing imported.";
  if (report.invoicesDuplicated) {
    msg += ` ${report.invoicesDuplicated} imported under a new id (id collision).`;
  }
  if (report.clientsSkipped) {
    msg += ` ${report.clientsSkipped} client${
      report.clientsSkipped === 1 ? "" : "s"
    } already existed and ${report.clientsSkipped === 1 ? "was" : "were"} kept as-is.`;
  }
  if (report.coerced.length) {
    msg += ` ${report.coerced.length} invoice${
      report.coerced.length === 1 ? "" : "s"
    } used an unknown template variant and fell back to the default (${report.coerced
      .map((c) => c.label)
      .join(", ")}).`;
  }
  if (report.invalid.length) {
    msg += ` ${report.invalid.length} record${
      report.invalid.length === 1 ? "" : "s"
    } could not be read.`;
  }
  return msg;
}
