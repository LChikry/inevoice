import { BusinessSchema, type Business, type IssueRules, type Series } from "../record/business";
import {
  DraftDocumentSchema,
  type DraftDocument,
  type IssuedDocument,
} from "../record/document";
import { BankAccountSchema, type PartySnapshot } from "../record/party";
import { describeIssues } from "../record/refine";
import { NonBlankSchema } from "../record/scalars";
import { vatRateProblem } from "../record/tax";
import { ClockStampSchema, type ClockStamp } from "../operations/hlc";
import { columnProblems } from "../formula/columns";
import { fiscalYearOf, formatNumber, nextSequence, seriesFor, seriesProblem } from "./series";

/**
 * **Issue** — what a draft must hold to become a legal document, and the
 * issued document it becomes. Pure; the engine runs `planIssue` inside the
 * changeset that freezes the document, with the sequences already issued in
 * the series, and storage's unique indexes refuse a number taken in between
 * (the engine then retries with the next one).
 */

/**
 * The rules a document is issued under (`Business.issueRules`). A
 * jurisdiction pack (task C1) will replace this closed list; until then:
 * - `en16931` — the EU semantic model: both parties named and located, a
 *   title on every line, each line's rate fitting its VAT category;
 * - `basic` — what every invoice needs anywhere: a number and a line.
 */
export type { IssueRules };

export interface IssueProblem {
  /** Where on the document (or `business.…` on the business): a path a view can point at. */
  path: string;
  message: string;
}

export interface IssueCheck {
  /** Each stops the issue. */
  errors: IssueProblem[];
  /** Each is shown before issuing and may be overridden. */
  warnings: IssueProblem[];
}

// Deliberately loose: a typo check, not a validator. Warnings only.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * What stops `document` being issued by `business` under `rules`, and what
 * should be confirmed first. Both are parsed first: a record its schema
 * refuses is one error, and nothing here throws on any input.
 */
export function checkIssue(
  document: DraftDocument,
  business: Business,
  rules?: IssueRules,
): IssueCheck {
  const doc = DraftDocumentSchema.safeParse(document);
  if (!doc.success) {
    return { errors: [{ path: "", message: `Not a draft: ${describeIssues(doc.error)}` }], warnings: [] };
  }
  const biz = BusinessSchema.safeParse(business);
  if (!biz.success) {
    const message = `The business cannot be read: ${describeIssues(biz.error)}`;
    return { errors: [{ path: "business", message }], warnings: [] };
  }
  const active = rules ?? biz.data.issueRules ?? "en16931";
  return check(doc.data, biz.data, active === "basic" ? "basic" : "en16931");
}

function check(document: DraftDocument, business: Business, rules: IssueRules): IssueCheck {
  const errors: IssueProblem[] = [];
  const warnings: IssueProblem[] = [];
  const blank = (s: string | undefined) => s === undefined || !NonBlankSchema.safeParse(s).success;

  if (document.deletedAt !== undefined) {
    errors.push({ path: "deletedAt", message: "A deleted draft cannot be issued" });
  }
  if (document.businessId !== business.id) {
    errors.push({ path: "businessId", message: "The document belongs to another business" });
  }
  if (business.numbering.code === undefined) {
    errors.push({
      path: "business.numbering.code",
      message: "Choose your numbering code (the ACME in ACME-26-0001) before issuing",
    });
  } else {
    const fy = fiscalYearOf(document.issueDate, business.fiscalYearStart);
    const { series } = seriesFor(business, document.kind);
    const problem = fy === undefined ? "No issue date" : seriesProblem(business, series, fy);
    if (problem) errors.push({ path: "business.numbering", message: problem });
  }
  if (document.lines.length === 0) {
    errors.push({ path: "lines", message: "A document needs at least one line" });
  }
  if (document.paymentAccount !== undefined) {
    const r = BankAccountSchema.safeParse(document.paymentAccount);
    if (!r.success) {
      errors.push({ path: "paymentAccount", message: `Payment account: ${describeIssues(r.error)}` });
    }
  }

  if (rules === "en16931") {
    const party = (key: "seller" | "buyer", who: string, p: PartySnapshot | undefined) => {
      if (p === undefined) {
        errors.push({ path: key, message: `The ${who} is missing` });
        return;
      }
      if (blank(p.name)) errors.push({ path: `${key}.name`, message: `The ${who}'s name is missing` });
      if (p.address.country === undefined) {
        errors.push({ path: `${key}.address.country`, message: `The ${who}'s country is missing` });
      }
    };
    party("seller", "seller", document.seller);
    party("buyer", "client", document.buyer);
    document.lines.forEach((line, i) => {
      if (blank(line.title)) {
        errors.push({ path: `lines.${i}.title`, message: `Line ${i + 1} has no title` });
      }
      const rate = vatRateProblem(line.tax.category, line.tax.rate);
      if (rate) errors.push({ path: `lines.${i}.tax`, message: `Line ${i + 1}: ${rate}` });
    });
    // A formula in error would issue a stale quantity or price, or print a blank cell.
    for (const p of columnProblems(document)) {
      const what = p.drives ? `cannot set the ${p.drives === "quantity" ? "quantity" : "unit price"}` : "cannot be computed";
      errors.push({ path: `lines.${p.index}.custom.${p.columnId}`, message: `Line ${p.index + 1}: the column “${p.column || "Untitled"}” ${what} (${p.reason})` });
    }
  }

  for (const [key, who] of [["seller", "Your"], ["buyer", "The client's"]] as const) {
    const email = document[key]?.contact?.email;
    if (email !== undefined && email.trim() !== "" && !EMAIL.test(email.trim())) {
      warnings.push({
        path: `${key}.contact.email`,
        message: `${who} email “${email}” does not look like an email address`,
      });
    }
  }
  if (document.dueDate !== undefined && document.dueDate < document.issueDate) {
    warnings.push({ path: "dueDate", message: "The due date is before the issue date" });
  }
  return { errors, warnings };
}

export interface Allocation {
  series: Series;
  /** The series is the default one and is not on the business yet: issuing adds it. */
  isNewSeries: boolean;
  fiscalYear: number;
  sequence: number;
  number: string;
}

/**
 * The number a document of `kind` dated `issueDate` gets: the next sequence
 * in its series and fiscal year after `issuedSequences` (those already
 * issued there, read by the caller inside its transaction), or why there is
 * none. The series is `seriesFor`'s; its fiscal year, `fiscalYearOf`'s.
 */
export function allocateNumber(
  document: Pick<DraftDocument, "kind" | "issueDate">,
  business: Pick<Business, "numbering" | "fiscalYearStart">,
  issuedSequences: Iterable<number>,
): { ok: true; allocation: Allocation } | { ok: false; error: string } {
  const issueDate = typeof document === "object" && document !== null ? document.issueDate : undefined;
  const kind = typeof document === "object" && document !== null ? document.kind : undefined;
  const start = typeof business === "object" && business !== null ? business.fiscalYearStart : undefined;
  const fiscalYear = fiscalYearOf(issueDate as string, start as Business["fiscalYearStart"]);
  if (fiscalYear === undefined) return { ok: false, error: "The document has no valid issue date" };
  const { series, isNew } = seriesFor(business, kind === "creditNote" ? "creditNote" : "invoice");
  const sequence = nextSequence(issuedSequences);
  const problem = seriesProblem(business, series, fiscalYear, sequence);
  if (problem) return { ok: false, error: problem };
  const made = formatNumber(series.template, {
    code: business.numbering.code,
    letter: series.letter,
    fiscalYear,
    sequence,
  });
  if (!made.ok) return made;
  return { ok: true, allocation: { series, isNewSeries: isNew, fiscalYear, sequence, number: made.number } };
}

export type IssuePlan =
  | {
      ok: true;
      /** The draft as issued: numbered, stamped with the issuing change. */
      document: IssuedDocument;
      allocation: Allocation;
      /** The business with the default series added, when issuing used one it did not have. */
      business?: Business;
      /** What `checkIssue` warned about; the caller has had them confirmed. */
      warnings: IssueProblem[];
    }
  | { ok: false; errors: IssueProblem[] };

/**
 * Issue `draft`: check it (`checkIssue`), allocate its number after
 * `issuedSequences`, and return the issued document — plus the business
 * with its new series, if the default one was used. The caller writes them
 * with the issued record (`freezeIssuedRecord`) and the PDF in one
 * changeset. Never throws.
 */
export function planIssue(
  draft: DraftDocument,
  business: Business,
  issuedSequences: Iterable<number>,
  lastChange: ClockStamp,
  rules?: IssueRules,
): IssuePlan {
  const checked = checkIssue(draft, business, rules);
  if (checked.errors.length > 0) return { ok: false, errors: checked.errors };
  if (!ClockStampSchema.safeParse(lastChange).success) {
    return { ok: false, errors: [{ path: "", message: "Not a clock stamp" }] };
  }
  const doc = DraftDocumentSchema.parse(draft);
  const biz = BusinessSchema.parse(business);
  const allocated = allocateNumber(doc, biz, issuedSequences);
  if (!allocated.ok) return { ok: false, errors: [{ path: "business.numbering", message: allocated.error }] };
  const { allocation } = allocated;
  const { deletedAt: _deleted, ...rest } = doc;
  const document = {
    ...rest,
    status: "issued",
    number: allocation.number,
    series: allocation.series.id,
    fiscalYear: allocation.fiscalYear,
    sequence: allocation.sequence,
    lastChange,
  } as IssuedDocument;
  const withSeries: Business | undefined = allocation.isNewSeries
    ? {
        ...biz,
        numbering: { ...biz.numbering, series: [...biz.numbering.series, allocation.series] },
        lastChange,
      }
    : undefined;
  return {
    ok: true,
    document,
    allocation,
    ...(withSeries ? { business: withSeries } : {}),
    warnings: checked.warnings,
  };
}
