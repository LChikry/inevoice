import { useEffect, useRef, useState } from "react";
import type { PdfExportMode } from "@invoice-maker/pdf";
import type { EditorApi } from "@invoice-maker/templates";
import { navigate } from "../router";
import { exportInvoiceJSON } from "../backup";
import { exportInvoicePdf } from "../export/exportPdf";
import { CurrencyPicker } from "./CurrencyPicker";
import { TemplateSwitcher } from "./TemplateSwitcher";

export function TopBar({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const [exporting, setExporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const hasAnnexes = invoice.attachments.length > 0;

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
    try {
      await exportInvoicePdf(invoice, mode);
    } catch (err) {
      alert(`PDF export failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      setExporting(false);
    }
  };

  const onExportJSON = async () => {
    setMenuOpen(false);
    try {
      await exportInvoiceJSON(invoice);
    } catch (err) {
      alert(`JSON export failed: ${err instanceof Error ? err.message : err}`);
    }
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
            title="Mark as final (locks editing)"
            onClick={() => api.patch({ status: "final" })}
          >
            Draft — mark final
          </button>
        )}
      </div>
    </header>
  );
}
