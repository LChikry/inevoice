import type { Line } from "@inevoice/core";
import type { Command, DocumentView } from "@inevoice/engine";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { historyKey, useCommand } from "../engine";
import { ErrorBoundary } from "../errors";
import { sniffDateOrder, sniffDecimalMark } from "@inevoice/formats/table";
import { ColumnsPanel } from "./ColumnsPanel";
import { sheetColumns, type SheetColumn } from "./columns";
import { ExportCsv } from "./ExportCsv";
import { linesTable } from "./exportTable";
import { ImportDialog } from "./ImportDialog";
import { readCell } from "./importTable";
import { afterCommit, clampSelection, inRange, intentOf, rangeOf, type Key, type Range, type Selection } from "./grid";
import { parseTsv, toTsv } from "./tsv";

/**
 * **The Sheet view of a document's lines** (task SV1): the same lines as the
 * Page view, as a grid — every edit a command to the engine, so the page
 * follows each keystroke and Ctrl/Cmd+Z undoes from either view.
 *
 * Rows are virtualised (only those on screen are in the DOM), so a
 * thousand-line document scrolls like a short one. The grid is one focus
 * stop (`role="grid"`, the active cell named by `aria-activedescendant`), so
 * a screen reader hears each cell as the selection moves; Tab inside it
 * moves across cells, as in a spreadsheet, and leaves it at the last one.
 *
 * Keys are `grid.ts`'s. Typing in a cell sends each keystroke (one undo
 * step per cell, the engine coalescing them); Escape puts back the value
 * the cell had. A paste, a fill down or a range cleared is one command
 * (`editLines`) and one undo step; a paste past the last line adds lines.
 * A pasted range's numbers are read with the decimal mark its own cells
 * show (`1 234,50` from a French Excel, `1,234.50` from an American one).
 *
 * Above the grid (SV4): Import… (lines from a CSV or Excel file, one undo
 * step) and Export CSV (the lines as the grid shows them).
 */
const ROW_H = 32;
const HEADER_H = 30;

export function LineSheet({ documentId, view, editable }: { documentId: string; view: DocumentView; editable: boolean }) {
  const doc = view.document;
  const lines = doc.lines;
  const columns = useMemo(() => sheetColumns(doc, view.totals), [doc, view.totals]);
  const size = { rows: lines.length, cols: columns.length };
  const run = useCommand();
  const gridId = useId().replace(/:/g, "");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [selection, setSelection] = useState<Selection>({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } });
  /**
   * The cell being edited: by line and column id, so a line inserted or
   * removed meanwhile (another tab, an undo) never moves the editor onto
   * another line. `sent`: a value of this edit has gone to the engine.
   */
  const [editing, setEditing] = useState<{ lineId: string; colId: string; text: string; original: unknown; sent: boolean } | undefined>();
  const [status, setStatus] = useState("");
  // The Columns panel (SV2), open above the grid; remembered for the visit.
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const sel = clampSelection(selection, size);
  const range = rangeOf(sel);
  const focusRowRef = useRef(0);
  focusRowRef.current = sel.focus.row;

  const virtual = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 12,
    // The sticky header row sits above the rows in the same scroller: rows
    // start below it, and a row scrolled to is never left under it.
    scrollMargin: HEADER_H,
    scrollPaddingStart: HEADER_H,
    // The active cell's row is always in the DOM, so `aria-activedescendant`
    // always names a cell that exists, however far the wheel scrolled.
    rangeExtractor: (range) => {
      const rows = defaultRangeExtractor(range);
      const focus = focusRowRef.current;
      if (focus < range.count && !rows.includes(focus)) rows.push(focus);
      return rows.sort((a, b) => a - b);
    },
  });

  // The edited line went away (deleted here or in another tab, an undo): stop editing it.
  useEffect(() => {
    if (editing && !lines.some((l) => l.id === editing.lineId)) setEditing(undefined);
  }, [lines, editing]);

  // The active cell stays in view as the keyboard moves it.
  useEffect(() => {
    if (lines.length > 0) virtual.scrollToIndex(sel.focus.row, { align: "auto" });
  }, [sel.focus.row]); // eslint-disable-line react-hooks/exhaustive-deps

  const cellId = (row: number, col: number) => `${gridId}-r${row}-c${col}`;
  const editableCol = (c: SheetColumn | undefined) => editable && c?.edit !== undefined;
  /** A cell that takes typing: its column does, and no formula sets it on this line. */
  const editableCell = (c: SheetColumn | undefined, line: Line | undefined) => editableCol(c) && !(line && c?.locked?.(line));

  const send = (command: Command) => run(command);
  /** What a cell is set to: `null` (an optional field emptied) removes the key. */
  const stored = (column: SheetColumn, value: unknown) => (value === null && column.edit?.cleared === undefined ? undefined : value);
  const setCellOf = (lineId: string, column: SheetColumn | undefined, value: unknown) => {
    if (!column?.edit) return;
    const v = stored(column, value);
    void send({
      type: "editDocument",
      id: documentId,
      edit: { op: "set", path: ["lines", { id: lineId }, ...column.edit.path], ...(v === undefined ? {} : { value: v as never }) },
    });
  };

  const startEdit = (text?: string) => {
    const line = lines[sel.focus.row];
    const column = columns[sel.focus.col];
    const lockedBy = line && column?.edit ? column.locked?.(line) : undefined;
    if (line && editable && column && ((!column.edit && column.note) || lockedBy)) {
      // Typing into a computed cell: say why nothing happens, and where to change it.
      setStatus(
        lockedBy
          ? `${lockedBy} on this line: change the cells it is computed from, or its formula in Columns.`
          : column.id === "amount"
            ? "The amount is computed: quantity × unit price."
            : `${column.note}. Change its formula in Columns.`,
      );
      return;
    }
    if (!line || !editableCell(column, line)) return;
    const original = column!.edit!.get(line);
    let sent = false;
    if (text !== undefined) {
      const v = column!.edit!.read(text);
      if (v !== undefined) {
        setCellOf(line.id, column, v);
        sent = true;
      }
    }
    setEditing({ lineId: line.id, colId: column!.id, text: text ?? column!.edit!.text(line), original, sent });
  };

  const stopEdit = (refocus: boolean) => {
    setEditing(undefined);
    if (refocus) requestAnimationFrame(() => gridRef.current?.focus());
  };

  /** One command for many cells: `cells` by row and column, new lines first. */
  const editMany = async (cells: Array<{ row: number; col: number; value: unknown }>, newRows = 0): Promise<boolean> => {
    const add = Array.from({ length: newRows }, () => ({ id: crypto.randomUUID() }));
    const ids = [...lines.map((l) => l.id), ...add.map((a) => a.id)];
    const chained = add.map((a, i) => ({ id: a.id, ...(i > 0 ? { after: add[i - 1]!.id } : {}) }));
    const list = cells.flatMap(({ row, col, value }) => {
      const column = columns[col];
      const lineId = ids[row];
      // A cell a formula sets is sent too: the engine sets driven fields after
      // the whole change, so it is overwritten where the formula still has a
      // value and kept where the same paste emptied the formula's inputs.
      if (!column?.edit || !lineId) return [];
      const v = stored(column, value);
      return [{ lineId, path: column.edit.path, ...(v === undefined ? {} : { value: v as never }) }];
    });
    if (list.length === 0 && add.length === 0) return true;
    const r = await send({ type: "editDocument", id: documentId, edit: { op: "editLines", add: chained, cells: list } });
    return r.ok;
  };

  const clear = (r: Range) => {
    const cells = [];
    let locked = 0;
    for (let row = r.top; row <= r.bottom; row++) {
      for (let col = r.left; col <= r.right; col++) {
        const c = columns[col];
        const line = lines[row];
        if (!editableCol(c)) continue;
        if (line && c!.locked?.(line)) locked++;
        else cells.push({ row, col, value: c!.edit!.cleared });
      }
    }
    if (locked > 0) setStatus(`${locked} cell${locked === 1 ? " is" : "s are"} set by a formula and kept ${locked === 1 ? "its" : "their"} value.`);
    void editMany(cells);
  };

  const fillDown = (r: Range) => {
    const cells = [];
    for (let col = r.left; col <= r.right; col++) {
      const c = columns[col];
      const top = lines[r.top];
      if (!editableCol(c) || !top) continue;
      const value = c!.edit!.get(top);
      for (let row = r.top + 1; row <= r.bottom; row++) cells.push({ row, col, value: structuredClone(value) });
    }
    void editMany(cells);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing) return; // the cell's input handles its own keys
    if (status) setStatus(""); // a paste's report lasts until the next thing done
    const key: Key = { key: e.key, shift: e.shiftKey, mod: e.metaKey || e.ctrlKey, alt: e.altKey };
    // Tab past the last cell (or before the first) leaves the grid, as Tab does.
    if (e.key === "Tab") {
      const last = sel.focus.row === size.rows - 1 && sel.focus.col === size.cols - 1;
      const first = sel.focus.row === 0 && sel.focus.col === 0;
      if ((e.shiftKey && first) || (!e.shiftKey && last)) return;
    }
    const intent = intentOf(key, sel, size);
    if (intent.kind === "none") return;
    e.preventDefault();
    if (intent.kind === "select") setSelection(intent.selection);
    else if (intent.kind === "edit") startEdit(intent.text);
    else if (!editable) return;
    else if (intent.kind === "clear") clear(intent.range);
    else if (intent.kind === "fillDown") fillDown(intent.range);
  };

  const onCopy = (e: ClipboardEvent<HTMLDivElement>, cut = false) => {
    if (editing) return;
    const rows: string[][] = [];
    for (let row = range.top; row <= range.bottom; row++) {
      const line = lines[row];
      if (!line) continue;
      // What a cell holds, not how it shows (a description's line breaks, quoted by TSV).
      rows.push(columns.slice(range.left, range.right + 1).map((c) => (c.edit ? c.edit.text(line) : c.show(line, row))));
    }
    e.clipboardData.setData("text/plain", toTsv(rows));
    e.preventDefault();
    if (cut && editable) clear(range);
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || !editable) return;
    e.preventDefault();
    const rows = parseTsv(e.clipboardData.getData("text/plain"));
    if (rows.length === 0) return;
    // How the range writes its numbers and dates, by its own cells; when none tells, as typing reads them.
    const flat = rows.flat();
    const decimalMark = sniffDecimalMark(flat) ?? ".";
    const reading = { decimalMark, dateOrder: sniffDateOrder(flat) ?? (decimalMark === "," ? "dmy" : "mdy") } as const;
    const top = range.top;
    const left = range.left;
    const cells: Array<{ row: number; col: number; value: unknown }> = [];
    const unread: string[] = [];
    rows.forEach((cellsOfRow, r) =>
      cellsOfRow.forEach((text, c) => {
        const col = left + c;
        const column = columns[col];
        if (!column) return;
        if (!column.edit) return; // a computed column (Amount): what was pasted there is not data
        const value = readCell(column, text, reading);
        if (value === undefined) unread.push(`${column.label} “${text}”`);
        else cells.push({ row: top + r, col, value });
      }),
    );
    const newRows = Math.max(0, top + rows.length - lines.length);
    void editMany(cells, newRows).then((ok) => {
      // Refused, the paste changed nothing (one command): the notice says why.
      if (!ok) setStatus("Nothing was pasted: the app could not accept it (see the message).");
    });
    setSelection({
      anchor: { row: top, col: left },
      focus: { row: top + rows.length - 1, col: Math.min(columns.length - 1, left + (rows[0]?.length ?? 1) - 1) },
    });
    setStatus(
      unread.length > 0
        ? `Pasted. ${unread.length} cell${unread.length === 1 ? "" : "s"} could not be read and kept ${unread.length === 1 ? "its" : "their"} value: ${unread.slice(0, 3).join(", ")}${unread.length > 3 ? "…" : ""}`
        : `Pasted ${rows.length} row${rows.length === 1 ? "" : "s"}${newRows > 0 ? `, ${newRows} added` : ""}.`,
    );
  };

  const total = virtual.getTotalSize();
  const widths = columns.map((c) => c.width);
  const template = widths.map((w) => `${w}px`).join(" ");
  const focusLine = lines[sel.focus.row];

  /** An edit ends: kept, moved on from (Enter/Tab), put back (Escape) or left (a click elsewhere). */
  const finishEdit = (how: "move" | "revert" | "blur", key?: Key) => {
    if (!editing) return;
    const column = columns.find((c) => c.id === editing.colId);
    if (how === "revert") {
      // Whatever went out during this edit, the original goes back — the
      // engine's echo of the last keystroke may not have arrived yet.
      if (editing.sent) setCellOf(editing.lineId, column, editing.original);
    } else if (column?.edit && column.edit.read(editing.text) === undefined) {
      setStatus(`Not saved: “${editing.text}” is not a ${column.label.toLowerCase()}. The cell kept its value.`);
    }
    if (how === "move" && key) setSelection(afterCommit(key, sel, size));
    stopEdit(how !== "blur");
  };

  const focusColumn = columns[sel.focus.col];
  const focusError = focusLine ? focusColumn?.error?.(focusLine) : undefined;

  return (
    <section className="sheet" aria-label="Lines as a sheet">
      <div className="sheet-bar">
        {editable ? (
          <>
            <button type="button" className="btn btn-quiet" aria-expanded={columnsOpen} onClick={() => setColumnsOpen((o) => !o)}>
              Columns{doc.columns.length > 0 ? ` (${doc.columns.length})` : ""}
            </button>
            <button type="button" className="btn btn-quiet" aria-haspopup="dialog" onClick={() => setImporting(true)} title="Add lines from a CSV file or an Excel workbook">
              Import…
            </button>
          </>
        ) : null}
        <ExportCsv
          fileName={`${doc.number ?? `Draft ${doc.issueDate}`} lines.csv`}
          disabled={lines.length === 0}
          table={() => linesTable(doc, lines, view.totals, columns)}
        />
      </div>
      {importing ? (
        <ErrorBoundary region="the import" id="import">
          <ImportDialog
            kind="lines"
            documentId={documentId}
            view={view}
            onDone={(message) => {
              setStatus(message);
              requestAnimationFrame(() => gridRef.current?.focus());
            }}
            onClose={() => setImporting(false)}
          />
        </ErrorBoundary>
      ) : null}
      {editable && columnsOpen ? (
        <ErrorBoundary region="the columns" id="columns">
          <ColumnsPanel documentId={documentId} doc={doc} onStatus={setStatus} />
        </ErrorBoundary>
      ) : null}
      <div
        ref={(el) => {
          scrollRef.current = el;
          gridRef.current = el;
        }}
        className="sheet-scroll sheet-grid"
        role="grid"
        aria-label={`Lines, ${lines.length}`}
        aria-rowcount={lines.length + 1}
        aria-colcount={columns.length}
        aria-readonly={!editable || undefined}
        aria-multiselectable="true"
        aria-activedescendant={lines.length > 0 && !editing ? cellId(sel.focus.row, sel.focus.col) : undefined}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onCopy={(e) => onCopy(e)}
        onCut={(e) => onCopy(e, true)}
        onPaste={onPaste}
      >
        <div className="sheet-row sheet-header" role="row" aria-rowindex={1} style={{ gridTemplateColumns: template }}>
          {columns.map((c, col) => (
            <div key={c.id} role="columnheader" aria-colindex={col + 1} title={c.note} className={`sheet-cell${c.align === "right" ? " num" : ""}${c.note ? " is-computed-head" : ""}`}>
              {c.label}
            </div>
          ))}
        </div>
        <div className="sheet-body" role="rowgroup" style={{ height: Math.max(total - HEADER_H, ROW_H) }}>
          {virtual.getVirtualItems().map((v) => {
            const line = lines[v.index]!;
            return (
              <div
                key={line.id}
                role="row"
                aria-rowindex={v.index + 2}
                className={`sheet-row${editing?.lineId === line.id ? " has-editor" : ""}`}
                style={{ transform: `translateY(${v.start - HEADER_H}px)`, gridTemplateColumns: template, height: ROW_H }}
              >
                {columns.map((c, col) => {
                  const here = { row: v.index, col };
                  const active = sel.focus.row === v.index && sel.focus.col === col;
                  const selected = inRange(range, here);
                  const isEditing = editing?.lineId === line.id && editing.colId === c.id;
                  const error = c.error?.(line);
                  return (
                    <div
                      key={c.id}
                      id={cellId(v.index, col)}
                      role="gridcell"
                      aria-colindex={col + 1}
                      aria-selected={selected}
                      aria-readonly={!editableCell(c, line) || undefined}
                      aria-invalid={error ? true : undefined}
                      title={error}
                      className={`sheet-cell${c.align === "right" ? " num" : ""}${selected ? " is-selected" : ""}${active ? " is-active" : ""}${c.edit && !c.locked?.(line) ? "" : " is-computed"}${error ? " is-error" : ""}${isEditing ? " is-editing" : ""}`}
                      onMouseDown={(e) => {
                        if (isEditing) return;
                        e.preventDefault();
                        if (status) setStatus("");
                        if (editing) finishEdit("blur");
                        gridRef.current?.focus();
                        setSelection(e.shiftKey ? { anchor: sel.anchor, focus: here } : { anchor: here, focus: here });
                      }}
                      onMouseEnter={(e) => {
                        if (e.buttons === 1 && !editing) setSelection({ anchor: sel.anchor, focus: here });
                      }}
                      onDoubleClick={() => startEdit()}
                    >
                      {isEditing && editing ? (
                        <CellEditor
                          column={c}
                          text={editing.text}
                          onText={(text) => {
                            const value = c.edit!.read(text);
                            if (value !== undefined) setCellOf(line.id, c, value);
                            setEditing({ ...editing, text, sent: editing.sent || value !== undefined });
                          }}
                          onDone={finishEdit}
                        />
                      ) : (
                        c.show(line, v.index)
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      {lines.length === 0 ? <p className="sheet-empty">No lines yet. Add one on the page, or paste rows here.</p> : null}
      <p className="sheet-status" role="status" aria-live="polite">
        {status ||
          (focusLine
            ? `Line ${sel.focus.row + 1} of ${lines.length} · ${focusColumn?.label ?? ""}${focusError ? ` · ${focusError}` : focusColumn?.note ? ` · ${focusColumn.note}` : ""}${range.bottom > range.top || range.right > range.left ? ` · ${range.bottom - range.top + 1} × ${range.right - range.left + 1} selected` : ""}`
            : "")}
      </p>
    </section>
  );
}

/**
 * The editor in a cell. A description edits in a textarea, line breaks
 * kept (Alt/Shift+Enter makes one; Enter moves on, as everywhere in the
 * grid). Ctrl/Cmd+Z leaves the editor before the engine undoes, so the
 * text in it can never resend what was just undone.
 */
function CellEditor({
  column,
  text,
  onText,
  onDone,
}: {
  column: SheetColumn;
  text: string;
  onText: (text: string) => void;
  onDone: (how: "move" | "revert" | "blur", key?: Key) => void;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const invalid = column.edit!.read(text) === undefined;
  const multiline = column.id === "description";
  const props = {
    ref,
    className: `sheet-input${column.align === "right" ? " num" : ""}${multiline ? " multiline" : ""}`,
    "aria-label": column.label,
    "aria-invalid": invalid || undefined,
    value: text,
    onChange: (e: { target: { value: string } }) => onText(e.target.value),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.nativeEvent.isComposing) return;
      const key: Key = { key: e.key, shift: e.shiftKey, mod: e.metaKey || e.ctrlKey, alt: e.altKey };
      if (historyKey(e) !== undefined) {
        onDone("blur"); // the engine's Ctrl/Cmd+Z then undoes; this text is gone with the editor
        return;
      }
      if (multiline && e.key === "Enter" && (e.altKey || e.shiftKey)) return; // a line break
      if (e.key === "Escape") {
        e.preventDefault();
        onDone("revert");
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        onDone("move", key);
      }
    },
    onBlur: () => onDone("blur"),
  };
  return multiline ? <textarea {...props} rows={1} /> : <input {...props} />;
}
