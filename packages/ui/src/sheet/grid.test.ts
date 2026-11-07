import { describe, expect, it } from "vitest";
import { afterCommit, clampSelection, intentOf, rangeOf, type Key, type Selection } from "./grid";
import { parseTsv, toTsv } from "./tsv";

const size = { rows: 5, cols: 4 };
const at = (row: number, col: number): Selection => ({ anchor: { row, col }, focus: { row, col } });
const key = (k: string, mods: Partial<Key> = {}): Key => ({ key: k, shift: false, mod: false, alt: false, ...mods });
const focusAfter = (k: Key, s: Selection) => {
  const i = intentOf(k, s, size);
  return i.kind === "select" ? i.selection.focus : undefined;
};

describe("the grid's keyboard", () => {
  it("moves with the arrows, stopping at the edges, and jumps to them with Ctrl/Cmd", () => {
    expect(focusAfter(key("ArrowDown"), at(1, 1))).toEqual({ row: 2, col: 1 });
    expect(focusAfter(key("ArrowUp"), at(0, 1))).toEqual({ row: 0, col: 1 });
    expect(focusAfter(key("ArrowRight", { mod: true }), at(2, 0))).toEqual({ row: 2, col: 3 });
    expect(focusAfter(key("ArrowDown", { mod: true }), at(2, 0))).toEqual({ row: 4, col: 0 });
    expect(focusAfter(key("Home", { mod: true }), at(3, 3))).toEqual({ row: 0, col: 0 });
    expect(focusAfter(key("End"), at(3, 1))).toEqual({ row: 3, col: 3 });
  });

  it("extends a range with Shift, from the anchor", () => {
    const i = intentOf(key("ArrowRight", { shift: true }), at(1, 1), size);
    expect(i).toEqual({ kind: "select", selection: { anchor: { row: 1, col: 1 }, focus: { row: 1, col: 2 } } });
    if (i.kind !== "select") throw new Error();
    const j = intentOf(key("ArrowDown", { shift: true }), i.selection, size);
    if (j.kind !== "select") throw new Error();
    expect(rangeOf(j.selection)).toEqual({ top: 1, left: 1, bottom: 2, right: 2 });
  });

  it("tabs across and wraps to the next row; Shift+Tab back; Enter goes down", () => {
    expect(focusAfter(key("Tab"), at(1, 3))).toEqual({ row: 2, col: 0 });
    expect(focusAfter(key("Tab", { shift: true }), at(1, 0))).toEqual({ row: 0, col: 3 });
    expect(focusAfter(key("Tab"), at(4, 3))).toEqual({ row: 4, col: 3 });
    expect(focusAfter(key("Enter"), at(1, 2))).toEqual({ row: 2, col: 2 });
    expect(focusAfter(key("Enter", { shift: true }), at(1, 2))).toEqual({ row: 0, col: 2 });
  });

  it("edits with F2 or by typing, clears with Delete, fills down with Ctrl/Cmd+D, selects all", () => {
    expect(intentOf(key("F2"), at(0, 0), size)).toEqual({ kind: "edit" });
    expect(intentOf(key("7"), at(0, 0), size)).toEqual({ kind: "edit", text: "7" });
    expect(intentOf(key("é"), at(0, 0), size)).toEqual({ kind: "edit", text: "é" });
    const range: Selection = { anchor: { row: 1, col: 1 }, focus: { row: 3, col: 2 } };
    expect(intentOf(key("Delete"), range, size)).toEqual({ kind: "clear", range: { top: 1, left: 1, bottom: 3, right: 2 } });
    expect(intentOf(key("d", { mod: true }), range, size)).toEqual({ kind: "fillDown", range: { top: 1, left: 1, bottom: 3, right: 2 } });
    expect(intentOf(key("a", { mod: true }), at(2, 2), size)).toEqual({
      kind: "select",
      selection: { anchor: { row: 0, col: 0 }, focus: { row: 4, col: 3 } },
    });
    // Shortcuts that are not the grid's pass through.
    expect(intentOf(key("z", { mod: true }), at(0, 0), size)).toEqual({ kind: "none" });
    expect(intentOf(key("c", { mod: true }), at(0, 0), size)).toEqual({ kind: "none" });
  });

  it("does nothing in an empty sheet, and keeps a selection inside one that shrank", () => {
    expect(intentOf(key("ArrowDown"), at(0, 0), { rows: 0, cols: 4 })).toEqual({ kind: "none" });
    expect(clampSelection({ anchor: { row: 9, col: 1 }, focus: { row: 7, col: 9 } }, size)).toEqual({
      anchor: { row: 4, col: 1 },
      focus: { row: 4, col: 3 },
    });
  });

  it("moves on after a commit as Enter and Tab do", () => {
    expect(afterCommit(key("Enter"), at(1, 1), size).focus).toEqual({ row: 2, col: 1 });
    expect(afterCommit(key("Tab"), at(1, 3), size).focus).toEqual({ row: 2, col: 0 });
  });
});

describe("ranges on the clipboard (TSV)", () => {
  it("round-trips cells holding tabs, newlines and quotes", () => {
    const rows = [
      ["Title", "2", "1,234.50"],
      ['Say "hi"', "line one\nline two", "tab\there"],
    ];
    expect(parseTsv(toTsv(rows))).toEqual(rows);
  });

  it("reads what Excel writes: CRLF rows and a trailing newline, ragged rows padded", () => {
    expect(parseTsv("a\tb\r\nc\r\n")).toEqual([
      ["a", "b"],
      ["c", ""],
    ]);
    expect(parseTsv("")).toEqual([]);
    expect(parseTsv("single")).toEqual([["single"]]);
    expect(parseTsv('"x""y"\tz')).toEqual([['x"y', "z"]]);
  });
});
