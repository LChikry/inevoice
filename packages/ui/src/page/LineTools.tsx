import type { DocumentView } from "@inevoice/engine";
import type { FieldBox } from "@inevoice/render";
import { useEffect, useRef, useState } from "react";
import { useCommand } from "../engine";
import type { Layout } from "./PageCanvas";

/**
 * **Lines, on the page** (task PV3): beside each line of the items table, in
 * the page's left margin, a handle to drag it and a menu — add a line below,
 * duplicate, move up or down, cite an annex, delete — and under the table,
 * "Add line". Every action is a command, so each one undoes.
 *
 * Keyboard, from any field of a line (the editor tells which line has focus):
 * Alt+↑ / Alt+↓ move it, Ctrl/Cmd+Enter adds a line below it,
 * Ctrl/Cmd+Shift+D duplicates it, Ctrl/Cmd+Shift+Backspace deletes it. The
 * menu button (focusable) offers the same.
 */

interface Row {
  lineId: string;
  index: number;
  top: number;
  bottom: number;
}

/** Each line's row on the paper, px, from its fields' boxes. */
export function lineRows(layout: Layout, lineIds: string[]): Row[] {
  const byLine = new Map<string, FieldBox[]>();
  for (const f of layout.fields) {
    const m = /^lines\.([^.]+)\./.exec(f.id);
    if (!m) continue;
    const list = byLine.get(m[1]!) ?? [];
    list.push(f);
    byLine.set(m[1]!, list);
  }
  const rows: Row[] = [];
  lineIds.forEach((lineId, index) => {
    const boxes = byLine.get(lineId);
    if (!boxes?.length) return;
    const tops = boxes.map((b) => ((layout.offsets[b.page - 1] ?? 0) + b.y) * layout.k);
    const bottoms = boxes.map((b) => ((layout.offsets[b.page - 1] ?? 0) + b.y + b.h) * layout.k);
    rows.push({ lineId, index, top: Math.min(...tops), bottom: Math.max(...bottoms) });
  });
  return rows;
}

export function LineTools({
  documentId,
  view,
  layout,
  focusedLine,
  onAdding,
  onAddFailed,
}: {
  documentId: string;
  view: DocumentView;
  layout: Layout;
  focusedLine: string | undefined;
  /**
   * A line is being added (told before the command is even sent): open its
   * title now, below `after`, holding `title` — so what is typed straight
   * after the click or the shortcut lands in it.
   */
  onAdding: (line: { id: string; after: string | undefined; title: string; at?: { left: number; top: number } }) => void;
  /** The engine refused that line: close its editor. */
  onAddFailed: (lineId: string) => void;
}) {
  const run = useCommand();
  const lines = view.document.lines;
  const rows = lineRows(layout, lines.map((l) => l.id));
  const [menu, setMenu] = useState<string | undefined>();
  const [drag, setDrag] = useState<{ lineId: string; to: number } | undefined>();
  const edit = (e: Parameters<typeof run>[0]) => void run(e);
  const newId = () => crypto.randomUUID();
  const addButton = useRef<HTMLButtonElement>(null);

  const add = (after?: string) => {
    const id = newId();
    // No line to place it by: where the "Add line" button is.
    const button = addButton.current;
    const at = rows.length === 0 && button ? { left: button.offsetLeft, top: button.offsetTop } : undefined;
    onAdding({ id, after: after ?? lines[lines.length - 1]?.id, title: "", ...(at ? { at } : {}) });
    void run({
      type: "editDocument",
      id: documentId,
      edit: { op: "addLine", id, ...(after ? { after } : {}) },
    }).then((r) => r.ok || onAddFailed(id));
  };
  const moveTo = (lineId: string, to: number) =>
    edit({ type: "editDocument", id: documentId, edit: { op: "moveLine", lineId, to: Math.max(0, to) } });
  const remove = (lineId: string) => edit({ type: "editDocument", id: documentId, edit: { op: "removeLine", lineId } });
  const duplicate = (lineId: string) => {
    const id = newId();
    onAdding({ id, after: lineId, title: lines.find((l) => l.id === lineId)?.title ?? "" });
    void run({ type: "editDocument", id: documentId, edit: { op: "duplicateLine", lineId, id } }).then((r) => r.ok || onAddFailed(id));
  };

  // The keyboard, for the line whose field has focus.
  const focused = useRef(focusedLine);
  focused.current = focusedLine;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const lineId = focused.current;
      if (!lineId) return;
      // Keys pressed in the Sheet view are the sheet's, whatever line the page last had.
      if ((e.target as Element | null)?.closest?.(".sheet")) return;
      const i = lines.findIndex((l) => l.id === lineId);
      if (i < 0) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        moveTo(lineId, e.key === "ArrowUp" ? i - 1 : i + 1);
      } else if (mod && e.key === "Enter") {
        e.preventDefault();
        add(lineId);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicate(lineId);
      } else if (mod && e.shiftKey && e.key === "Backspace") {
        e.preventDefault();
        remove(lineId);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }); // re-bound each render: it reads the current lines

  const insertionIndex = (y: number): number => {
    let to = rows.length;
    for (const r of rows) {
      if (y < (r.top + r.bottom) / 2) {
        to = r.index;
        break;
      }
    }
    return to;
  };

  const last = rows[rows.length - 1];
  // Where the table ends (the program reports it): "Add line" goes there when
  // there is no line to place it under.
  const end = layout.fields.find((f) => f.id === "items.end");
  const addTop = last ? last.bottom + 8 : end ? ((layout.offsets[end.page - 1] ?? 0) + end.y) * layout.k + 8 : 0;
  // Under the table, at its left edge (the first line's title).
  const firstTitle = layout.fields.find((f) => /^lines\.[^.]+\.title$/.test(f.id));
  const titleLeft = firstTitle ? firstTitle.x * layout.k : 48 * layout.k;
  const annexes = view.document.annexes;
  const handleX = -Math.max(30, 34 * Math.min(1, layout.k));

  return (
    <div
      className="pv-lines"
      onDragOver={(e) => {
        if (!drag) return;
        e.preventDefault();
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setDrag({ ...drag, to: insertionIndex(e.clientY - rect.top) });
      }}
      onDrop={(e) => {
        if (!drag) return;
        e.preventDefault();
        const from = lines.findIndex((l) => l.id === drag.lineId);
        // Dropping below itself: the line leaves its place first.
        const to = drag.to > from ? drag.to - 1 : drag.to;
        if (to !== from) moveTo(drag.lineId, to);
        setDrag(undefined);
      }}
    >
      {rows.map((r) => (
        <div
          key={r.lineId}
          className={`pv-line-tools${focusedLine === r.lineId || menu === r.lineId ? " is-active" : ""}`}
          style={{ top: r.top, height: r.bottom - r.top, left: handleX }}
        >
          <button
            type="button"
            className="pv-handle"
            draggable
            aria-label={`Line ${r.index + 1}: drag to move`}
            title="Drag to move (Alt+↑ / Alt+↓)"
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", r.lineId);
              setDrag({ lineId: r.lineId, to: r.index });
            }}
            onDragEnd={() => setDrag(undefined)}
          >
            ⋮⋮
          </button>
          <button
            type="button"
            className="pv-handle"
            aria-haspopup="menu"
            aria-expanded={menu === r.lineId}
            aria-label={`Line ${r.index + 1}: actions`}
            onClick={() => setMenu(menu === r.lineId ? undefined : r.lineId)}
          >
            ⋯
          </button>
          {menu === r.lineId ? (
            <LineMenu
              onClose={() => setMenu(undefined)}
              items={[
                { label: "Add line below", keys: "Ctrl/Cmd+Enter", run: () => add(r.lineId) },
                { label: "Duplicate", keys: "Ctrl/Cmd+Shift+D", run: () => duplicate(r.lineId) },
                { label: "Move up", keys: "Alt+↑", run: () => moveTo(r.lineId, r.index - 1), disabled: r.index === 0 },
                { label: "Move down", keys: "Alt+↓", run: () => moveTo(r.lineId, r.index + 1), disabled: r.index === lines.length - 1 },
                ...annexes.map((a, i) => ({
                  label: `${lines[r.index]?.citations.includes(a.id) ? "Uncite" : "Cite"} annex ${String.fromCharCode(65 + i)}${a.title ? ` — ${a.title}` : ""}`,
                  run: () => edit({ type: "editDocument", id: documentId, edit: { op: "toggleCitation", lineId: r.lineId, annexId: a.id } }),
                })),
                { label: "Delete line", keys: "Ctrl/Cmd+Shift+⌫", run: () => remove(r.lineId), danger: true },
              ]}
            />
          ) : null}
        </div>
      ))}
      {drag && rows.length > 0 ? (
        <div
          className="pv-drop-line"
          style={{ top: drag.to < rows.length ? rows.find((r) => r.index === drag.to)!.top - 2 : last!.bottom + 2 }}
          aria-hidden="true"
        />
      ) : null}
      <button
        type="button"
        ref={addButton}
        className="pv-add-line"
        style={{ top: addTop, left: titleLeft }}
        onClick={() => add(last?.lineId)}
      >
        + Add line
      </button>
    </div>
  );
}

function LineMenu({
  items,
  onClose,
}: {
  items: Array<{ label: string; keys?: string; run: () => void; disabled?: boolean; danger?: boolean }>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="pv-menu"
      role="menu"
      onKeyDown={(e) => {
        const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          buttons[(i + 1) % buttons.length]?.focus();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          buttons[(i - 1 + buttons.length) % buttons.length]?.focus();
        }
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          className={it.danger ? "is-danger" : undefined}
          disabled={it.disabled}
          onClick={() => {
            it.run();
            onClose();
          }}
        >
          <span>{it.label}</span>
          {it.keys ? <kbd>{it.keys}</kbd> : null}
        </button>
      ))}
    </div>
  );
}
