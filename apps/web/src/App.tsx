import { CURRENCIES, formatMoney } from "@invoice-maker/core";
import { STORAGE_READY } from "@invoice-maker/storage";
import { PDF_READY } from "@invoice-maker/pdf";
import { tokens } from "@invoice-maker/templates";

export function App() {
  const wired = CURRENCIES.length > 0 && STORAGE_READY && PDF_READY;
  return (
    <main style={{ padding: tokens.space.lg }}>
      <h1>Invoice Maker</h1>
      <p>
        Workspace scaffold {wired ? "wired" : "broken"} — {CURRENCIES.length}{" "}
        currencies, e.g. {formatMoney(123456, "USD")}.
      </p>
    </main>
  );
}
