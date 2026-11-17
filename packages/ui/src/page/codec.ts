import { formatAmount, formatDecimal, parseAmount, parseDecimal, type CurrencyCode } from "@inevoice/core";
import type { FieldTarget } from "@inevoice/document";

/**
 * How a value of each text-like field type is shown in an input and read
 * back — one place, so the Page view's editor and the Sheet view's cells
 * parse "1,234.50" or "2.5" the same way. `read` gives `undefined` for text
 * that is not a value yet ("12.", "-"): the caller keeps what is stored.
 */
export function codec(target: FieldTarget, currency: CurrencyCode): { show: (v: unknown) => string; read: (t: string) => unknown | undefined } {
  switch (target.type) {
    case "money":
      return { show: (v) => (typeof v === "number" ? formatAmount(v, currency) : ""), read: (t) => (t.trim() === "" ? 0 : parseAmount(t, currency)) };
    case "quantity":
      return { show: (v) => (typeof v === "string" ? formatDecimal(v) : ""), read: (t) => parseDecimal(t) };
    case "percent":
      return { show: (v) => (typeof v === "string" ? formatDecimal(v) : ""), read: (t) => parseDecimal(t.replace("%", ""), { maxScale: 4 }) };
    case "custom":
      if (target.columnType === "money") return codec({ ...target, type: "money" }, currency);
      if (target.columnType === "number" || target.columnType === "percent") {
        return { show: (v) => (typeof v === "string" ? formatDecimal(v) : ""), read: (t) => (t.trim() === "" ? null : parseDecimal(t.replace("%", ""), { signed: true })) };
      }
      if (target.columnType === "duration") {
        return {
          show: (v) => (typeof v === "number" ? `${Math.floor(v / 3600)}:${String(Math.floor((v % 3600) / 60)).padStart(2, "0")}` : ""),
          read: (t) => {
            if (t.trim() === "") return null;
            const m = /^(\d+)(?::(\d{1,2}))?$/.exec(t.trim());
            return m ? Number(m[1]) * 3600 + Number(m[2] ?? 0) * 60 : undefined;
          },
        };
      }
      if (target.columnType === "date") {
        // An ISO date, as the date input gives it; other text is not a date yet (the cell keeps its value).
        return { show: (v) => (typeof v === "string" ? v : ""), read: (t) => (t.trim() === "" ? null : /^\d{4}-\d{2}-\d{2}$/.test(t.trim()) ? t.trim() : undefined) };
      }
      return { show: (v) => (typeof v === "string" ? v : ""), read: (t) => (t === "" ? null : t) };
    default:
      return { show: (v) => (typeof v === "string" ? v : ""), read: (t) => t };
  }
}
