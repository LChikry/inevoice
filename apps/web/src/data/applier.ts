import type { ImportPlan, ImportReport } from "@invoice-maker/core";
import { storage } from "./storage";

export interface ApplyOptions {
  /**
   * Asked once, only when the file carries a profile and one already exists.
   * Returning false keeps the local profile; everything else still imports.
   */
  onProfileConsent?: () => boolean | Promise<boolean>;
}

/**
 * Execute an import plan. The plan already decided everything — this only
 * writes it, which is why the policy could stay a pure function.
 *
 * Deliberately not all-or-nothing (decision #10): every valid record lands even
 * if some in the same file did not, and the report says exactly what happened.
 * IndexedDB gives us no transaction spanning this anyway, and a half-applied
 * abort would be worse than a fully-applied, fully-reported partial import.
 */
export async function applyImportPlan(
  plan: ImportPlan,
  options: ApplyOptions = {},
): Promise<ImportReport> {
  const report: ImportReport = { ...plan.report };

  await Promise.all(plan.clients.map((c) => storage.putClient(c)));
  await Promise.all(plan.templates.map((t) => storage.putTemplate(t)));
  await Promise.all(plan.invoices.map((p) => storage.putInvoice(p.invoice, p.annexBytes)));

  if (plan.profile) {
    const consented = plan.needsProfileConsent
      ? ((await options.onProfileConsent?.()) ?? false)
      : true;
    if (consented) await storage.setProfile(plan.profile);
    else report.profileIncluded = false;
  }

  return report;
}
