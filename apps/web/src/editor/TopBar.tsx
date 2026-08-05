import { useEffect, useRef, useState } from "react";
import type { PdfExportMode } from "@invoice-maker/pdf";
import type { EditorApi } from "@invoice-maker/templates";
import { deleteInvoice, exportInvoiceJSON, flushInvoice, useSaveStatus } from "../data";
import { navigate } from "../router";
import { useUi } from "../ui/Dialogs";
import { exportInvoicePdf } from "../export/exportPdf";
import { CurrencyPicker } from "./CurrencyPicker";
import { SaveStatus } from "./SaveStatus";
import { TemplateSwitcher } from "./TemplateSwitcher";

const LARGE_EXPORT_BYTES = 25 * 1024 * 1024;

export function TopBar({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const [exporting, setExporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const hasAnnexes = invoice.attachments.length > 0;
  const { status } = useSaveStatus();
  const unsaved = status !== "idle";
  const ui = useUi();

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  const onExport = async (mode: PdfExportMode) => {
    setMenuOpen(false);
    setExporting(true);
    let failure: string | undefined;
    try {
      // Export renders from the invoice as stored, so any pending edit has to
      // land first or the PDF silently lags what is on screen.
      await flushInvoice();
      await exportInvoicePdf(invoice, mode);
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
    } finally {
      setExporting(false);
    }
    // Reported after the button has settled — awaiting the dialog inside the
    // try would leave it reading "Exporting…" behind the error.
    if (failure) await ui.alert({ title: "PDF export failed", body: failure });
  };

  const onExportJSON = async () => {
    setMenuOpen(false);
    try {
      const { sizeBytes } = await exportInvoiceJSON(invoice);
      if (sizeBytes > LARGE_EXPORT_BYTES) {
        ui.toast(
          `Export is ${(sizeBytes / 1024 / 1024).toFixed(1)} MB — embedded PDF ` +
            "annexes make base64 backups about 33% larger than the originals.",
          8_000,
        );
      }
    } catch (err) {
      await ui.alert({
        title: "JSON export failed",
        body: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const onDelete = async () => {
    setMenuOpen(false);
    const label = invoice.number ?? "this invoice";
    const ok = await ui.confirm({
      title: `Delete ${label}?`,
      body:
        "The invoice and its annexes are removed permanently. There is no undo — " +
        "export it first if you might need it.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    await deleteInvoice(invoice.id);
    navigate({ name: "home" });
  };

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="topbar-back"
          title="Back to home"
          onClick={() => navigate({ name: "home" })}
        >
          ← Home
        </button>
        <span className="topbar-title">{invoice.number ?? "Untitled invoice"}</span>
        <SaveStatus />
      </div>

      <div className="topbar-group">
        <TemplateSwitcher api={api} />

        <CurrencyPicker
          value={invoice.currency}
          disabled={locked}
          onChange={(currency) => api.patch({ currency })}
        />

        <div className="topbar-seg">
          {(["en", "fr"] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              className={`topbar-seg-btn ${invoice.language === lang ? "active" : ""}`}
              disabled={locked}
              onClick={() => api.patch({ language: lang })}
            >
              {lang.toUpperCase()}
            </button>
          ))}
        </div>

        <div ref={menuRef} className="topbar-picker">
          <button
            type="button"
            className="topbar-btn"
            disabled={exporting}
            onClick={() => setMenuOpen((v) => !v)}
          >
            {exporting ? "Exporting…" : "Export ▾"}
          </button>
          {menuOpen && (
            <div className="topbar-dropdown export-menu">
              {hasAnnexes ? (
                <>
                  <button type="button" className="export-item" onClick={() => void onExport("merged")}>
                    <span className="export-item-title">Merged PDF</span>
                    <span className="export-item-sub">Invoice + stamped annex pages, one file</span>
                  </button>
                  <button type="button" className="export-item" onClick={() => void onExport("separate")}>
                    <span className="export-item-title">Invoice + annex bundle</span>
                    <span className="export-item-sub">Two files: invoice and annexes</span>
                  </button>
                </>
              ) : (
                <button type="button" className="export-item" onClick={() => void onExport("merged")}>
                  <span className="export-item-title">PDF</span>
                  <span className="export-item-sub">A4 invoice document</span>
                </button>
              )}
              <button type="button" className="export-item" onClick={() => void onExportJSON()}>
                <span className="export-item-title">JSON (this invoice)</span>
                <span className="export-item-sub">Backup with embedded attachments</span>
              </button>
              <button type="button" className="export-item danger" onClick={() => void onDelete()}>
                <span className="export-item-title">Delete invoice</span>
                <span className="export-item-sub">Permanent — export it first if unsure</span>
              </button>
            </div>
          )}
        </div>

        {locked ? (
          <button
            type="button"
            className="topbar-chip final"
            title="Unlock to edit"
            onClick={() => api.patch({ status: "draft" })}
          >
            Final — unlock to edit
          </button>
        ) : (
          <button
            type="button"
            className="topbar-chip draft"
            disabled={unsaved}
            // Marking final locks editing, so it must not happen while an edit
            // is still unsaved — the lock would apply to a version on disk that
            // is not the one on screen.
            title={unsaved ? "Waiting for the last edit to save…" : "Mark as final (locks editing)"}
            onClick={() => api.patch({ status: "final" })}
          >
            Draft — mark final
          </button>
        )}
      </div>
    </header>
  );
}
