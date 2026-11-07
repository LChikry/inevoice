/**
 * **The Sheet view's grid model** (task SV1): which cells are selected, and
 * what each key does to that — pure, so every rule is tested without a
 * browser. The component turns the `Intent` a key gives into a selection,
 * an edit or a command.
 *
 * The keyboard is a spreadsheet's: arrows move, Shift+arrows extend,
 * Ctrl/Cmd+arrows jump to the edge, Home/End to the row's ends (with
 * Ctrl/Cmd, the sheet's), Tab/Shift+Tab across (wrapping to the next row),
 * Enter/Shift+Enter down and up, F2 edits, typing replaces, Delete clears,
 * Ctrl/Cmd+D fills down, Ctrl/Cmd+A selects all, Escape collapses the
 * selection. Copy, cut and paste are the browser's clipboard events.
 */

export interface Cell {
  row: number;
  col: number;
}

/** The anchor is where a selection started; the focus is the active cell, which Shift+keys move. */
export interface Selection {
  anchor: Cell;
  focus: Cell;
}

export interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface Size {
  rows: number;
  cols: number;
}

export interface Key {
  key: string;
  shift: boolean;
  /** Ctrl, or Cmd on a Mac. */
  mod: boolean;
  alt: boolean;
}

export type Intent =
  | { kind: "select"; selection: Selection }
  /** Start editing the focused cell: with its value (F2), or replacing it with `text` (typing). */
  | { kind: "edit"; text?: string }
  | { kind: "clear"; range: Range }
  | { kind: "fillDown"; range: Range }
  | { kind: "none" };

export function rangeOf(s: Selection): Range {
  return {
    top: Math.min(s.anchor.row, s.focus.row),
    bottom: Math.max(s.anchor.row, s.focus.row),
    left: Math.min(s.anchor.col, s.focus.col),
    right: Math.max(s.anchor.col, s.focus.col),
  };
}

export function inRange(r: Range, c: Cell): boolean {
  return c.row >= r.top && c.row <= r.bottom && c.col >= r.left && c.col <= r.right;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** A selection kept inside a sheet of `size` (rows deleted under it, a sheet emptied). */
export function clampSelection(s: Selection, size: Size): Selection {
  const fit = (c: Cell): Cell => ({ row: clamp(c.row, 0, Math.max(0, size.rows - 1)), col: clamp(c.col, 0, Math.max(0, size.cols - 1)) });
  return { anchor: fit(s.anchor), focus: fit(s.focus) };
}

/** What `key` does with the selection `s` in a sheet of `size`, not editing. */
export function intentOf(key: Key, s: Selection, size: Size): Intent {
  if (size.rows === 0 || size.cols === 0) return { kind: "none" };
  const { focus } = s;
  const lastRow = size.rows - 1;
  const lastCol = size.cols - 1;
  const to = (row: number, col: number, extend: boolean): Intent => {
    const f = { row: clamp(row, 0, lastRow), col: clamp(col, 0, lastCol) };
    return { kind: "select", selection: { anchor: extend ? s.anchor : f, focus: f } };
  };
  if (key.alt) return { kind: "none" };
  switch (key.key) {
    case "ArrowUp":
      return to(key.mod ? 0 : focus.row - 1, focus.col, key.shift);
    case "ArrowDown":
      return to(key.mod ? lastRow : focus.row + 1, focus.col, key.shift);
    case "ArrowLeft":
      return to(focus.row, key.mod ? 0 : focus.col - 1, key.shift);
    case "ArrowRight":
      return to(focus.row, key.mod ? lastCol : focus.col + 1, key.shift);
    case "Home":
      return to(key.mod ? 0 : focus.row, 0, key.shift);
    case "End":
      return to(key.mod ? lastRow : focus.row, lastCol, key.shift);
    case "PageUp":
      return to(focus.row - 20, focus.col, key.shift);
    case "PageDown":
      return to(focus.row + 20, focus.col, key.shift);
    case "Tab": {
      // Across the row, then on to the next (or back to the previous) row's end.
      const i = focus.row * size.cols + focus.col + (key.shift ? -1 : 1);
      const n = clamp(i, 0, size.rows * size.cols - 1);
      return to(Math.floor(n / size.cols), n % size.cols, false);
    }
    case "Enter":
      if (key.mod) return { kind: "none" };
      return to(focus.row + (key.shift ? -1 : 1), focus.col, false);
    case "F2":
      return { kind: "edit" };
    case "Escape":
      return to(focus.row, focus.col, false);
    case "Delete":
    case "Backspace":
      return { kind: "clear", range: rangeOf(s) };
  }
  if (key.mod && !key.shift && key.key.toLowerCase() === "d") return { kind: "fillDown", range: rangeOf(s) };
  if (key.mod && !key.shift && key.key.toLowerCase() === "a") {
    return { kind: "select", selection: { anchor: { row: 0, col: 0 }, focus: { row: lastRow, col: lastCol } } };
  }
  // A printable character starts editing, replacing what the cell held.
  if (!key.mod && key.key.length === 1) return { kind: "edit", text: key.key };
  return { kind: "none" };
}

/** Where the focus goes after an edit is committed with `key` (Enter, Tab and their Shift forms). */
export function afterCommit(key: Key, s: Selection, size: Size): Selection {
  const intent = intentOf({ ...key, mod: false, alt: false }, { anchor: s.focus, focus: s.focus }, size);
  return intent.kind === "select" ? intent.selection : s;
}
