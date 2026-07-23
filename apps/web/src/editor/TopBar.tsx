import type { EditorApi } from "@invoice-maker/templates";
import { CurrencyPicker } from "./CurrencyPicker";

export function TopBar({ api }: { api: EditorApi }) {
  const { invoice, locked } = api;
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
