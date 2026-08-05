import { useCallback } from "react";
import { summarizeImport, type ImportReport } from "@invoice-maker/core";
import { importBackup } from "./data";
import { useUi } from "./ui/Dialogs";

const BACKUP_FILE = /\.(json|jsonl)$/i;

function merge(reports: ImportReport[]): ImportReport {
  return reports.reduce<ImportReport>(
    (acc, r) => ({
      invoicesAdded: acc.invoicesAdded + r.invoicesAdded,
      invoicesDuplicated: acc.invoicesDuplicated + r.invoicesDuplicated,
      clientsAdded: acc.clientsAdded + r.clientsAdded,
      clientsSkipped: acc.clientsSkipped + r.clientsSkipped,
      profileIncluded: acc.profileIncluded || r.profileIncluded,
      coerced: [...acc.coerced, ...r.coerced],
      invalid: [...acc.invalid, ...r.invalid],
    }),
    {
      invoicesAdded: 0,
      invoicesDuplicated: 0,
      clientsAdded: 0,
      clientsSkipped: 0,
      profileIncluded: false,
      coerced: [],
      invalid: [],
    },
  );
}

/**
 * Import one or more dropped/selected backup files.
 *
 * Shared by the Home button and the drop zone so the two paths cannot drift —
 * they used to carry separate copies of the collision prompt and the summary,
 * and only one of them refreshed anything.
 */
export function useImportFiles(): (files: readonly File[]) => Promise<void> {
  const ui = useUi();

  return useCallback(
    async (files: readonly File[]) => {
      const accepted = files.filter((f) => BACKUP_FILE.test(f.name));
      if (accepted.length === 0) {
        ui.toast("Drop a .json or .jsonl backup file.");
        return;
      }

      try {
        const reports: ImportReport[] = [];
        for (const file of accepted) {
          reports.push(
            await importBackup(await file.text(), {
              // Asked at most once per file, and only when there is something
              // to lose. Everything else in the file imports either way.
              onProfileConsent: () =>
                ui.confirm({
                  title: "Replace your sender profile?",
                  body:
                    `"${file.name}" carries a sender profile — your FROM details, bank ` +
                    "details and new-invoice defaults. Importing it replaces the profile " +
                    "you have now. The invoices and clients in the file import either way.",
                  confirmLabel: "Replace profile",
                  cancelLabel: "Keep mine",
                }),
            }),
          );
        }

        const report = merge(reports);
        ui.toast(summarizeImport(report), 8_000);

        if (report.invalid.length > 0) {
          await ui.alert({
            title: `${report.invalid.length} record${
              report.invalid.length === 1 ? "" : "s"
            } could not be imported`,
            body: report.invalid
              .map((i) => `Line ${i.line}${i.label ? ` (${i.label})` : ""}: ${i.reason}`)
              .join("\n"),
          });
        }
      } catch (err) {
        ui.toast(`Import failed: ${err instanceof Error ? err.message : String(err)}`, 6_000);
      }
    },
    [ui],
  );
}
