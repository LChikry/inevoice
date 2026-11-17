import type { DocumentView } from "@inevoice/engine";
import { DELIMITERS, ENCODINGS, type DateOrder, type DecimalMark, type Delimiter, type Encoding } from "@inevoice/formats/table";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useCommand } from "../engine";
import type { Line } from "@inevoice/core";
import { sheetColumns, type SheetColumn } from "./columns";
import {
  CLIENT_TARGETS,
  columnLetter,
  guessMapping,
  guessReading,
  lineTargets,
  linesEdit,
  MAX_IMPORT_CELLS,
  MAX_IMPORT_ROWS,
  planClients,
  planLines,
  readCell,
  readCsvBytes,
  type FileSettings,
  type Target,
  type Unread,
} from "./importTable";

/**
 * **Import from a spreadsheet** (task SV4): lines into a document, or
 * clients into the library, from a CSV or an Excel workbook. Everything
 * guessed is shown and correctable — the text's encoding and delimiter, the
 * numbers' decimal mark, the dates' order, the headings row, which column
 * fills which field — and the rows are previewed as they will come in, every
 * cell that cannot be read named. Importing is one command and one undo
 * step, so it asks for no confirmation; the message after it says how to
 * take it back.
 */
export type ImportDialogProps =
  | { kind: "lines"; documentId: string; view: DocumentView; onDone: (message: string) => void; onClose: () => void }
  | { kind: "clients"; savedNames: readonly string[]; onDone: (message: string) => void; onClose: () => void };

/** A spreadsheet past this is not a list of lines or clients; refused before it is read. */
const MAX_FILE = 20 * 1024 * 1024;

interface Source {
  name: string;
  /** A CSV's bytes, read again when the encoding or delimiter changes; absent for a workbook. */
  bytes?: Uint8Array;
  rows: string[][];
  settings: FileSettings;
}

const DELIMITER_LABEL: Record<Delimiter, string> = { ",": "Comma", ";": "Semicolon", "\t": "Tab", "|": "Vertical bar" };
const ENCODING_LABEL: Record<Encoding, string> = {
  "utf-8": "UTF-8",
  "windows-1252": "Windows (Western)",
  macintosh: "Mac Roman",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};
const DATE_LABEL: Record<DateOrder, string> = { dmy: "Day first (17/04/2026)", mdy: "Month first (04/17/2026)", ymd: "Year first (2026/04/17)" };

export function ImportDialog(props: ImportDialogProps) {
  const run = useCommand({ ownsErrors: true });
  const ref = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [source, setSource] = useState<Source | undefined>();
  const [mapping, setMapping] = useState<Array<string | undefined>>([]);
  const [skipSaved, setSkipSaved] = useState(true);
  const [state, setState] = useState<{ busy?: "reading" | "importing"; error?: string }>({});

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const columns = useMemo(
    () => (props.kind === "lines" ? sheetColumns(props.view.document, props.view.totals) : []),
    [props.kind === "lines" ? props.view : undefined], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const targets: readonly Target[] = props.kind === "lines" ? lineTargets(columns) : CLIENT_TARGETS;
  const what = props.kind === "lines" ? "lines" : "clients";

  const headings = source ? (source.settings.header ? source.rows[0] ?? [] : (source.rows[0] ?? []).map(() => "")) : [];
  const data = source ? (source.settings.header ? source.rows.slice(1) : source.rows) : [];
  const firstRow = source?.settings.header ? 2 : 1;

  const adopt = (next: Source, remap: boolean) => {
    setSource(next);
    if (remap) {
      const heads = next.settings.header ? next.rows[0] ?? [] : [];
      setMapping(next.settings.header ? guessMapping(heads, targets) : (next.rows[0] ?? []).map(() => undefined));
    }
  };

  const open = async (file: File) => {
    setState({});
    if (file.size > MAX_FILE) {
      setState({ error: `“${file.name}” is ${Math.round(file.size / 1048576)} MB: a list of ${what} that large is not one the app reads. Split it into smaller files.` });
      return;
    }
    setState({ busy: "reading" });
    try {
      const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      const isZip = head[0] === 0x50 && head[1] === 0x4b;
      if (isZip || /\.xlsx$/i.test(file.name)) {
        const { readXlsx } = await import("@inevoice/formats/xlsx");
        // Headings, the most that may come in, and one more: enough to say the sheet is too long.
        const { rows } = await readXlsx(file, { maxRows: MAX_IMPORT_ROWS + 2 });
        adopt({ name: file.name, rows, settings: guessReading(rows, undefined) }, true);
      } else if (/\.(xls|numbers|ods)$/i.test(file.name)) {
        throw new Error("The app reads CSV and Excel .xlsx files. Save it as one of those (File › Save As) and import that.");
      } else {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const read = readCsvBytes(bytes);
        adopt({ name: file.name, bytes, ...read }, true);
      }
      setState({});
    } catch (err) {
      setState({ error: `“${file.name}” could not be read. ${err instanceof Error ? err.message : String(err)}` });
    }
  };

  /** A setting corrected: a CSV is read again with it; the mapping is guessed again only when the headings change. */
  const correct = (patch: Partial<FileSettings>) => {
    if (!source) return;
    const settings = { ...source.settings, ...patch };
    if (source.bytes && (patch.encoding !== undefined || patch.delimiter !== undefined)) {
      const read = readCsvBytes(source.bytes, settings);
      adopt({ ...source, rows: read.rows, settings: read.settings }, true);
    } else adopt({ ...source, settings }, patch.header !== undefined);
  };

  const choose = (col: number, target: string | undefined) =>
    setMapping((m) => m.map((t, i) => (i === col ? target : t === target && target !== undefined ? undefined : t)));

  // The plan for every row: what the preview shows and what Import sends.
  const plan = useMemo(() => {
    if (!source) return undefined;
    const rows = data.slice(0, MAX_IMPORT_ROWS);
    if (props.kind === "lines") return { kind: "lines" as const, ...planLines(rows, mapping, columns, source.settings, firstRow) };
    const savedNames = props.savedNames;
    return { kind: "clients" as const, ...planClients(rows, mapping, { firstRow, savedNames, skipSaved, newId: () => crypto.randomUUID() }) };
  }, [source, mapping, skipSaved]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = plan ? (plan.kind === "lines" ? plan.rows.length : plan.clients.length) : 0;
  const cells = plan?.kind === "lines" ? plan.rows.reduce((n, r) => n + r.size, 0) : 0;
  const tooMany = data.length > MAX_IMPORT_ROWS || cells > MAX_IMPORT_CELLS;
  const mapped = mapping.some((t) => t !== undefined);
  const needsName = props.kind === "clients" && !mapping.includes("name");

  const doImport = async () => {
    if (!plan || count === 0) return;
    setState({ busy: "importing" });
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const r =
      props.kind === "lines" && plan.kind === "lines"
        ? await run({
            type: "editDocument",
            id: props.documentId,
            edit: linesEdit(plan, props.view.document.lines, columns, () => crypto.randomUUID()),
          })
        : plan.kind === "clients"
          ? await run({ type: "importClients", clients: plan.clients })
          : undefined;
    if (!r) return;
    if (!r.ok) {
      setState({ error: `Nothing was imported: ${r.error.problems?.map((p) => `${p.path} — ${p.message}`).join("; ") || r.error.message}` });
      return;
    }
    const left = plan.unread.length > 0 ? ` ${plural(plan.unread.length, "cell", "cells")} could not be read and ${plan.unread.length === 1 ? "was" : "were"} left empty.` : "";
    props.onDone(`Imported ${plural(count, what.slice(0, -1), what)}.${left} Undo takes the import back in one step.`);
    props.onClose();
  };

  const previewRows = data.slice(0, 6);
  const shownCols = mapping.map((t, i) => ({ t, i })).filter((c) => c.t !== undefined);
  const unreadAt = new Set((plan?.unread ?? []).map((u) => `${u.row}:${u.column}`));
  const skippedAt = new Map((plan?.kind === "clients" ? plan.skipped : []).map((x) => [x.row, x.why]));
  const labelOf = (id: string) => targets.find((t) => t.id === id)?.label ?? id;
  const byId = new Map(columns.map((c) => [c.id, c]));
  /** A line cell as it will read in the grid (`1 200,50 €` → `1,200.50`), so a wrong decimal mark shows here. */
  const asRead = (text: string, id: string): string => {
    const column = byId.get(id);
    if (!column?.edit || !source || text.trim() === "") return text;
    const value = readCell(column, text, source.settings);
    return value === undefined || value === null ? text : column.edit.text(withValue(column, value));
  };
  const lines = props.kind === "lines" ? props.view.document.lines : [];
  const fillsBlank = lines.length === 1 && lines[0]!.title === "" && !lines[0]!.description && lines[0]!.unitPrice === 0;

  return (
    <dialog ref={ref} className="dialog import-dialog" aria-labelledby={titleId} onClose={props.onClose} onCancel={props.onClose}>
      <h2 id={titleId}>{props.kind === "lines" ? "Import lines" : "Import clients"}</h2>
      {!source ? (
        <p className="dialog-lead">
          Choose a CSV file or an Excel workbook (.xlsx). You will see how it is read, and which column fills which field, before anything comes in.
        </p>
      ) : null}
      <div className="import-file">
        <button type="button" className="btn" disabled={state.busy !== undefined} onClick={() => fileInput.current?.click()}>
          {state.busy === "reading" ? "Reading…" : source ? "Choose another file…" : "Choose a file…"}
        </button>
        {source ? <span className="import-name">{source.name}</span> : null}
        <input
          ref={fileInput}
          type="file"
          accept=".csv,.tsv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void open(f);
          }}
        />
      </div>

      {source ? (
        <>
          <fieldset className="import-settings">
            <legend>How the file is read</legend>
            {source.bytes ? (
              <>
                <label>
                  <span>Text</span>
                  <select value={source.settings.encoding} onChange={(e) => correct({ encoding: e.target.value as Encoding })}>
                    {ENCODINGS.map((x) => (
                      <option key={x} value={x}>
                        {ENCODING_LABEL[x]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Columns split by</span>
                  <select value={source.settings.delimiter} onChange={(e) => correct({ delimiter: e.target.value as Delimiter })}>
                    {DELIMITERS.map((x) => (
                      <option key={x} value={x}>
                        {DELIMITER_LABEL[x]}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : null}
            <label>
              <span>Decimals</span>
              <select value={source.settings.decimalMark} onChange={(e) => correct({ decimalMark: e.target.value as DecimalMark })}>
                <option value=".">Point (1,234.50)</option>
                <option value=",">Comma (1 234,50)</option>
              </select>
            </label>
            <label>
              <span>Dates</span>
              <select value={source.settings.dateOrder} onChange={(e) => correct({ dateOrder: e.target.value as DateOrder })}>
                {(Object.keys(DATE_LABEL) as DateOrder[]).map((x) => (
                  <option key={x} value={x}>
                    {DATE_LABEL[x]}
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={source.settings.header} onChange={(e) => correct({ header: e.target.checked })} />
              <span>First row is headings</span>
            </label>
          </fieldset>

          <table className="import-map">
            <caption>Which column fills what</caption>
            <thead>
              <tr>
                <th scope="col">Column in the file</th>
                <th scope="col">First values</th>
                <th scope="col">Fills</th>
              </tr>
            </thead>
            <tbody>
              {(source.rows[0] ?? []).map((_, i) => {
                const name = headings[i]?.trim() || `Column ${columnLetter(i)}`;
                const samples = data.map((r) => r[i] ?? "").filter((v) => v.trim() !== "").slice(0, 2);
                return (
                  <tr key={i}>
                    <th scope="row">{name}</th>
                    <td className="import-samples">{samples.join(" · ") || <span className="muted">empty</span>}</td>
                    <td>
                      <select aria-label={`What “${name}” fills`} value={mapping[i] ?? ""} onChange={(e) => choose(i, e.target.value || undefined)}>
                        <option value="">Not imported</option>
                        {targets.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {mapped && previewRows.length > 0 ? (
            <div className="import-preview-wrap">
              <table className="import-preview">
                <caption>
                  As it will come in{data.length > previewRows.length ? ` (the first ${previewRows.length} of ${data.length} rows)` : ""}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Row</th>
                    {shownCols.map(({ t, i }) => (
                      <th key={i} scope="col">
                        {labelOf(t!)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((r, k) => (
                    <tr key={k} className={skippedAt.has(firstRow + k) ? "is-skipped" : undefined} title={skippedAt.has(firstRow + k) ? `Left out: ${skippedAt.get(firstRow + k)}` : undefined}>
                      <td className="num">{firstRow + k}</td>
                      {shownCols.map(({ t, i }) => {
                        const bad = unreadAt.has(`${firstRow + k}:${labelOf(t!)}`);
                        return (
                          <td key={i} className={bad ? "is-unread" : undefined} title={bad ? "Cannot be read: left empty" : undefined}>
                            {props.kind === "lines" ? asRead(r[i] ?? "", t!) : (r[i] ?? "")}
                            {bad ? <span className="visually-hidden"> (cannot be read)</span> : null}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {props.kind === "clients" ? (
            <label className="check">
              <input type="checkbox" checked={skipSaved} onChange={(e) => setSkipSaved(e.target.checked)} />
              <span>Leave out clients already saved, or listed twice (same name)</span>
            </label>
          ) : null}

          <Summary
            kind={props.kind}
            count={count}
            tooMany={tooMany}
            total={data.length}
            mapped={mapped}
            needsName={needsName}
            unread={plan?.unread ?? []}
            skipped={plan?.kind === "clients" ? plan.skipped : []}
            empty={plan?.kind === "lines" ? plan.empty : 0}
            fillsBlank={fillsBlank}
          />
        </>
      ) : null}

      {state.error ? (
        <p className="dialog-problems" role="alert">
          {state.error}
        </p>
      ) : null}

      <div className="dialog-actions">
        <button type="button" className="btn btn-quiet" onClick={() => ref.current?.close()}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!source || count === 0 || tooMany || needsName || state.busy !== undefined}
          onClick={() => void doImport()}
        >
          {state.busy === "importing" ? "Importing…" : count > 0 ? `Import ${count} ${count === 1 ? what.slice(0, -1) : what}` : `Import ${what}`}
        </button>
      </div>
    </dialog>
  );
}

function Summary(p: {
  kind: "lines" | "clients";
  count: number;
  total: number;
  tooMany: boolean;
  mapped: boolean;
  needsName: boolean;
  unread: readonly Unread[];
  skipped: ReadonlyArray<{ row: number; why: string }>;
  empty: number;
  fillsBlank: boolean;
}) {
  const what = p.kind === "lines" ? "line" : "client";
  if (p.tooMany) {
    return (
      <p className="dialog-problems" role="status">
        The file has {p.total.toLocaleString("en")} rows; up to {MAX_IMPORT_ROWS.toLocaleString("en")} rows, or {MAX_IMPORT_CELLS.toLocaleString("en")} cells, come in at once. Split it, and import each part.
      </p>
    );
  }
  if (!p.mapped) return <p className="import-summary" role="status">Choose what at least one column fills.</p>;
  if (p.needsName) return <p className="import-summary" role="status">Choose the column that holds the clients’ names: a client needs one.</p>;
  return (
    <div className="import-summary" role="status">
      <p>
        {p.count === 0
          ? `No ${what}s to import.`
          : `${p.count} ${what}${p.count === 1 ? "" : "s"} will be added${p.kind === "lines" ? (p.fillsBlank ? ", the first in the empty line already there" : " after the last line") : ""}.`}
        {p.empty > 0 ? ` ${p.empty} row${p.empty === 1 ? " has" : "s have"} nothing in the chosen columns and ${p.empty === 1 ? "is" : "are"} left out.` : ""}
      </p>
      {p.unread.length > 0 ? (
        <div className="dialog-warn">
          <p>
            {p.unread.length} cell{p.unread.length === 1 ? "" : "s"} cannot be read and will be left empty:
          </p>
          <ul>
            {p.unread.slice(0, 5).map((u) => (
              <li key={`${u.row}:${u.column}`}>
                Row {u.row}, {u.column}: “{u.text}”
              </li>
            ))}
            {p.unread.length > 5 ? <li>and {p.unread.length - 5} more</li> : null}
          </ul>
        </div>
      ) : null}
      {p.skipped.length > 0 ? (
        <div className="dialog-warn">
          <p>
            {p.skipped.length} row{p.skipped.length === 1 ? " is" : "s are"} left out:
          </p>
          <ul>
            {p.skipped.slice(0, 5).map((s) => (
              <li key={s.row}>
                Row {s.row}: {s.why}
              </li>
            ))}
            {p.skipped.length > 5 ? <li>and {p.skipped.length - 5} more</li> : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** A blank line holding `value` at `column`'s path: what the column's editor text is made from. */
function withValue(column: SheetColumn, value: unknown): Line {
  const line = { id: "preview", title: "", quantity: "0", unit: "C62", unitPrice: 0, tax: { category: "S", rate: "0" }, citations: [], custom: {} } as unknown as Record<string, unknown>;
  const path = column.edit!.path as Array<string | number>;
  let at = line;
  path.slice(0, -1).forEach((k) => {
    at = at[k] as Record<string, unknown>;
  });
  at[path[path.length - 1]!] = value;
  return line as unknown as Line;
}
