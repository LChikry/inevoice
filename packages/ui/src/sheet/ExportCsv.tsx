import type { CsvCell } from "@inevoice/formats/table";
import { useEffect, useId, useRef, useState } from "react";
import { saveFile } from "../save";

/**
 * **Export CSV** (task SV4), for the register and for a document's lines.
 * A spreadsheet opens a CSV the way its system's region writes lists: Excel
 * in English wants commas and `1234.50`, Excel in French, German and most
 * of Europe semicolons and `1234,50` — the wrong one opens as one column,
 * its numbers as text. So the button asks which, this computer's first,
 * and remembers the answer for next time (in this browser only).
 *
 * The CSV writer loads on the click: it is not on the first screen.
 */
type Layout = "comma" | "semicolon";
const KEY = "inevoice.csvLayout";

function thisComputer(): Layout {
  try {
    const decimal = new Intl.NumberFormat(navigator.language).formatToParts(1.5).find((p) => p.type === "decimal")?.value;
    return decimal === "," ? "semicolon" : "comma";
  } catch {
    return "comma";
  }
}

function remembered(): Layout | undefined {
  try {
    const v = localStorage.getItem(KEY);
    return v === "comma" || v === "semicolon" ? v : undefined;
  } catch {
    return undefined;
  }
}

const CHOICES: Record<Layout, { title: string; detail: string }> = {
  comma: { title: "Excel in English, Numbers, Google Sheets", detail: "Commas between columns, 1234.50" },
  semicolon: { title: "Excel in French, German and most of Europe", detail: "Semicolons between columns, 1234,50" },
};

export function ExportCsv({
  fileName,
  table,
  label = "Export CSV",
  disabled,
}: {
  fileName: string;
  /** The rows to write, made on the click (it may load what makes them). */
  table: () => CsvCell[][] | Promise<CsvCell[][]>;
  label?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const panelId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const local = thisComputer();
  const order: Layout[] = local === "comma" ? ["comma", "semicolon"] : ["semicolon", "comma"];
  const last = remembered();

  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLButtonElement>(`[data-layout="${last ?? local}"]`)?.focus();
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (layout: Layout) => {
    setOpen(false);
    setError(undefined);
    try {
      localStorage.setItem(KEY, layout);
    } catch {
      // Not remembered: this computer's layout is offered first next time.
    }
    try {
      const { writeCsv, CSV_LAYOUTS } = await import("@inevoice/formats/table");
      saveFile(writeCsv(await table(), CSV_LAYOUTS[layout]), fileName);
    } catch (err) {
      setError(`The CSV could not be made: ${err instanceof Error ? err.message : String(err)}. Try again.`);
    }
  };

  return (
    <div
      className="export-csv"
      ref={wrap}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          wrap.current?.querySelector<HTMLButtonElement>("button")?.focus();
        }
      }}
    >
      <button type="button" className="btn btn-quiet" aria-expanded={open} aria-controls={panelId} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open ? (
        <div className="export-csv-panel" id={panelId} role="group" aria-label="Which spreadsheet will open it">
          <p className="export-csv-lead">Which spreadsheet will open it?</p>
          {order.map((l) => (
            <button key={l} type="button" className="export-csv-choice" data-layout={l} onClick={() => void save(l)}>
              <strong>
                {CHOICES[l].title}
                {l === local ? <span className="muted"> · this computer</span> : null}
              </strong>
              <span className="muted">{CHOICES[l].detail}</span>
            </button>
          ))}
        </div>
      ) : null}
      {error ? (
        <p className="import-report" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
