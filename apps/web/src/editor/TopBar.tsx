import { useState } from "react";
import type { EditorApi } from "@invoice-maker/templates";
import { exportInvoicePdf } from "../export/exportPdf";
import { CurrencyPicker } from "./CurrencyPicker";

export function TopBar({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
  const [exporting, setExporting] = useState(false);

  const onExport = async () => {
    setExporting(true);
    try {
      await exportInvoicePdf(invoice);
    } catch (err) {
      alert(`PDF export failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <header className="topbar">
      <div className="topbar-title">Invoice Maker</div>

      <div className="topbar-group">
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

        <button
          type="button"
          className="topbar-btn"
          disabled={exporting}
          onClick={() => void onExport()}
        >
          {exporting ? "Exporting…" : "Export PDF"}
        </button>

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
