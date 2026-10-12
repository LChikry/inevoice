import { newId } from "../id";
import { disambiguateAcronym } from "../numbering";
import type { Client, PortableInvoice, Profile, SlotName, Template } from "../types";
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
 * The rules:
 *
 * - **Invoices** duplicate on an id collision, under a fresh id. Never clobber.
 *   The copy keeps its annex ids: annex bytes are stored under the invoice id
 *   *and* the annex id, so a duplicate's annexes cannot collide with the
 *   original's — which is exactly the case this rule creates.
 * - **Clients** skip on an id collision, keeping the local record. A UUID
 *   collision means it is the same client, and importing a copy under a new id
 *   would orphan the invoices in the same file that reference the original id.
 * - **A client's acronym** is changed when a *different* client already has it
 *   (`AI` → `AI2`). Acronyms are unique in storage, so the alternative is the
 *   whole import failing because two machines both had an "Acme". The invoices
 *   that arrive with that client keep the numbers they were issued under.
 * - **Template presets** skip on an id collision, like clients: a preset is a
 *   small named thing, and a second copy would only clutter the menu.
 * - **The profile** is a singleton, so overwriting one that already exists
 *   needs the user's consent. Importing into an empty profile does not.
 * - **Invalid records** are reported, not fatal. Everything valid still lands.
 */

export interface ExistingState {
  invoiceIds: ReadonlySet<string>;
  clientIds: ReadonlySet<string>;
  clientAcronyms: ReadonlySet<string>;
  templateIds: ReadonlySet<string>;
  hasProfile: boolean;
}

/** A record whose slots named a variant we do not have, and which slots. */
export interface CoercedSlots {
  /** An invoice's number (or id), or a preset's name. */
  label: string;
  slots: SlotName[];
}

/** A client that arrived with an acronym another client already had. */
export interface AcronymChange {
  client: string;
  from: string;
  to: string;
}

export interface ImportReport {
  invoicesAdded: number;
  /** Of those, how many arrived under a fresh id because theirs collided. */
  invoicesDuplicated: number;
  clientsAdded: number;
  /** Colliding client ids: the local record was kept. */
  clientsSkipped: number;
  /** Clients added under a different acronym than the file gave them. */
  acronymsChanged: AcronymChange[];
  templatesAdded: number;
  /** Colliding preset ids: the local preset was kept. */
  templatesSkipped: number;
  profileIncluded: boolean;
  /** Invoices and presets that referenced a variant we do not have. */
  coerced: CoercedSlots[];
  invalid: InvalidRecord[];
}

/** The report of an import that did nothing — the identity for `mergeImportReports`. */
export function emptyImportReport(): ImportReport {
  return {
    invoicesAdded: 0,
    invoicesDuplicated: 0,
    clientsAdded: 0,
    clientsSkipped: 0,
    acronymsChanged: [],
    templatesAdded: 0,
    templatesSkipped: 0,
    profileIncluded: false,
    coerced: [],
    invalid: [],
  };
}

/** One report for several files imported together. */
export function mergeImportReports(reports: readonly ImportReport[]): ImportReport {
  return reports.reduce<ImportReport>(
    (acc, r) => ({
      invoicesAdded: acc.invoicesAdded + r.invoicesAdded,
      invoicesDuplicated: acc.invoicesDuplicated + r.invoicesDuplicated,
      clientsAdded: acc.clientsAdded + r.clientsAdded,
      clientsSkipped: acc.clientsSkipped + r.clientsSkipped,
      acronymsChanged: [...acc.acronymsChanged, ...r.acronymsChanged],
      templatesAdded: acc.templatesAdded + r.templatesAdded,
      templatesSkipped: acc.templatesSkipped + r.templatesSkipped,
      profileIncluded: acc.profileIncluded || r.profileIncluded,
      coerced: [...acc.coerced, ...r.coerced],
      invalid: [...acc.invalid, ...r.invalid],
    }),
    emptyImportReport(),
  );
}

export interface ImportPlan {
  /** Each with the annex bytes to store alongside it. */
  invoices: PortableInvoice[];
  clients: Client[];
  templates: Template[];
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
  const templates: Template[] = [];
  let profile: Profile | undefined;

  const report: ImportReport = { ...emptyImportReport(), invalid: [...decoded.invalid] };

  // What is claimed so far — the existing records plus everything this file
  // has already contributed, so two records colliding inside one file behave
  // the same as one colliding with the database.
  const takenInvoiceIds = new Set(existing.invoiceIds);
  const takenClientIds = new Set(existing.clientIds);
  const takenAcronyms = new Set(existing.clientAcronyms);
  const takenTemplateIds = new Set(existing.templateIds);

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
      const acronym = disambiguateAcronym(record.client.acronym, takenAcronyms);
      if (acronym !== record.client.acronym) {
        report.acronymsChanged.push({
          client: record.client.name,
          from: record.client.acronym,
          to: acronym,
        });
      }
      takenClientIds.add(record.client.id);
      takenAcronyms.add(acronym);
      clients.push({ ...record.client, acronym });
      report.clientsAdded++;
      continue;
    }

    if (record.kind === "template") {
      if (takenTemplateIds.has(record.template.id)) {
        report.templatesSkipped++;
        continue;
      }
      takenTemplateIds.add(record.template.id);
      templates.push(record.template);
      report.templatesAdded++;
      if (record.coercedSlots.length > 0) {
        report.coerced.push({
          label: `preset "${record.template.name}"`,
          slots: record.coercedSlots,
        });
      }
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
    templates,
    ...(profile !== undefined ? { profile } : {}),
    needsProfileConsent: profile !== undefined && existing.hasProfile,
    report,
  };
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** One-line English summary of an import, for a toast. */
export function summarizeImport(report: ImportReport): string {
  const parts: string[] = [];
  if (report.invoicesAdded) parts.push(count(report.invoicesAdded, "invoice"));
  if (report.clientsAdded) parts.push(count(report.clientsAdded, "client"));
  if (report.templatesAdded) parts.push(count(report.templatesAdded, "template preset"));
  if (report.profileIncluded) parts.push("profile");

  let msg = parts.length ? `Imported ${parts.join(", ")}.` : "Nothing imported.";
  if (report.invoicesDuplicated) {
    msg += ` ${report.invoicesDuplicated} imported under a new id (id collision).`;
  }
  if (report.clientsSkipped) {
    msg += ` ${count(report.clientsSkipped, "client")} already existed and ${
      report.clientsSkipped === 1 ? "was" : "were"
    } kept as-is.`;
  }
  if (report.acronymsChanged.length) {
    msg += ` ${count(report.acronymsChanged.length, "client")} arrived with an acronym already in use and ${
      report.acronymsChanged.length === 1 ? "was" : "were"
    } given a new one (${report.acronymsChanged
      .map((c) => `${c.client}: ${c.from} → ${c.to}`)
      .join(", ")}).`;
  }
  if (report.templatesSkipped) {
    msg += ` ${count(report.templatesSkipped, "template preset")} already existed and ${
      report.templatesSkipped === 1 ? "was" : "were"
    } kept as-is.`;
  }
  if (report.coerced.length) {
    msg += ` ${count(report.coerced.length, "record")} used an unknown template variant and fell back to the default (${report.coerced
      .map((c) => c.label)
      .join(", ")}).`;
  }
  if (report.invalid.length) {
    msg += ` ${count(report.invalid.length, "record")} could not be read.`;
  }
  return msg;
}
