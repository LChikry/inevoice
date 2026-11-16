import {
  COUNTRY_CODES,
  countryName,
  formatAmount,
  formatDecimal,
  parseAmount,
  parseDecimal,
  TERMS_PRESETS,
  termsLabel,
  UNIT_CODES,
  unitLabel,
  VAT_CATEGORIES,
  VAT_CATEGORY_CODES,
  type Address,
  type CurrencyCode,
  type Language,
  type LineTax,
  type Terms,
} from "@inevoice/core";
import type { FieldMap, FieldTarget } from "@inevoice/document";
import type { FieldBox } from "@inevoice/render";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useCommand } from "../engine";
import { codec } from "./codec";
import { fieldCommand, withCityLine } from "./fieldCommands";
import type { Layout } from "./PageCanvas";

/**
 * **Editing on the page** (task PV2): a box over every value the page
 * prints; clicking one, or tabbing to it, lays an input exactly over the
 * printed text — same font, size, weight, colour and alignment — and every
 * keystroke is a command, so the page reflows under the text as it is typed.
 *
 * Keys: Tab / Shift+Tab move in reading order (the order the page reports
 * its fields); Enter commits a single-line field; Esc puts back the value it
 * had when the field was opened; ↑ ↓ move between lines in the items table.
 * Ctrl/Cmd+Z is the engine's, everywhere. IME composition is respected:
 * nothing is sent until a composition ends.
 */

export interface PageEditorProps {
  documentId: string;
  layout: Layout;
  fieldMap: FieldMap;
  currency: CurrencyCode;
  language: Language;
  editable: boolean;
  /** A field the caller wants opened (a line being added). */
  focusRequest?: FocusRequest;
  /** Told which line the focused field belongs to, for the line tools. */
  onLineFocus?: (lineId: string | undefined) => void;
  /**
   * Told which field has focus (its box or its input), and `undefined` once
   * focus has left the page's fields — so a field being added from "Add to
   * the page" can be put away when the user leaves it empty.
   */
  onFocusField?: (id: string | undefined) => void;
}

/** A field to open, told by a new `nonce`. */
export type FocusRequest =
  /**
   * Open the title of a line the engine has not made yet: at once, placed
   * by `newLine`, moving to its own box when the page has laid it out.
   */
  | { kind: "newLine"; id: string; nonce: number; newLine: NewLine }
  /** Open a field the page is about to lay out (one added from "Add to the page"): its input shows once it is. */
  | { kind: "field"; id: string; nonce: number }
  /** Close that field (its line was refused). */
  | { kind: "close"; id: string; nonce: number };

/**
 * The open field: its id, which of its boxes (a field may print twice);
 * for a line not laid out yet, the line, and a Tab or arrow pressed before
 * it was (`then`, done once it is); `typed`, what it opens with.
 */
interface Active {
  id: string;
  occurrence: number;
  newLine?: NewLine;
  then?: Exclude<Done, "blur">;
  typed?: string;
}

/**
 * A line being added: the line it follows, its title's value, and — when
 * the table has no line to place it by — where its title will start (px on
 * the paper, the "Add line" button's place).
 */
export interface NewLine {
  after: string | undefined;
  value: string;
  at?: { left: number; top: number };
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A field's box in the paper's px. */
function boxRect(f: FieldBox, layout: Layout): Rect {
  const top = (layout.offsets[f.page - 1] ?? 0) + f.y;
  const right = f.align.includes("right");
  const center = f.align.includes("center");
  const textW = Math.max(f.textW, f.empty ? f.textW : 12);
  const left = right ? f.x + f.w - textW : center ? f.x + (f.w - textW) / 2 : f.x;
  return { left: left * layout.k, top: top * layout.k, width: textW * layout.k, height: Math.max(f.h, f.size * 1.2) * layout.k };
}

/** The label a screen reader hears for a field: what it is, from its id (a custom column's, from its name). */
export function describe(id: string, target?: FieldTarget): string {
  if (target?.label) return target.label;
  const parts = id.split(".");
  const last = parts[parts.length - 1]!;
  const names: Record<string, string> = {
    title: "Item",
    description: "Description",
    quantity: "Quantity",
    unitPrice: "Unit price",
    tax: "Tax",
    unit: "Unit",
    name: "Name",
    issueDate: "Issue date",
    dueDate: "Due date",
    terms: "Terms",
    notes: "Notes",
    thankYou: "Thank-you line",
    footerText: "Footer text",
    email: "Email",
    phone: "Phone",
    country: "Country",
    city: "Postal code and city",
    holder: "Account holder",
    bankName: "Bank",
    iban: "IBAN",
    bic: "BIC / SWIFT",
    rib: "RIB",
    accountNumber: "Account number",
    routingCode: "Routing code",
  };
  const n = Number(last);
  const what = !Number.isInteger(n)
    ? (names[last] ?? last)
    : parts[parts.length - 2] === "lines"
      ? `Address line ${n + 1}`
      : parts[parts.length - 2] === "taxIds"
        ? `Tax ID ${n + 1}`
        : `${parts[parts.length - 2] ?? ""} ${n + 1}`;
  const who = parts[0] === "buyer" ? "Client " : parts[0] === "seller" ? "Your " : "";
  return `${who}${who ? what.charAt(0).toLowerCase() + what.slice(1) : what}`.trim();
}

/** What a field holds, read out after its name. */
function spoken(target: FieldTarget | undefined, empty: boolean, currency: CurrencyCode, language: Language): string {
  if (empty || !target) return "empty";
  const v = target.value;
  if (target.type === "tax") return `${formatDecimal((v as LineTax).rate)}%`;
  if (target.type === "terms") {
    const t = v as Terms | null;
    return !t ? "empty" : t.kind === "preset" ? termsLabel(language, t.preset) : t.text;
  }
  if (target.type === "cityLine") {
    const a = v as Address;
    return [a.postalCode, a.city].filter(Boolean).join(" ") || "empty";
  }
  if (target.type === "country") return typeof v === "string" ? countryName(v, language) || v : "empty";
  const shown = codec(target, currency).show(target.value);
  return shown ? shown.replace(/\s+/g, " ").slice(0, 80) : "set";
}

export function PageEditor({ documentId, layout, fieldMap, currency, language, editable, focusRequest, onLineFocus, onFocusField }: PageEditorProps) {
  const fields = layout.fields.filter((f) => fieldMap[f.id] !== undefined);
  const [active, setActive] = useState<Active | undefined>();
  const boxRefs = useRef(new Map<string, HTMLDivElement>());

  const keyOf = (id: string, occurrence: number) => `${id}#${occurrence}`;
  const indexed = (() => {
    const seen = new Map<string, number>();
    return fields.map((f) => {
      const occurrence = seen.get(f.id) ?? 0;
      seen.set(f.id, occurrence + 1);
      return { f, occurrence, key: keyOf(f.id, occurrence) };
    });
  })();

  /** Text typed while a move waits for the page (see `then`), for the field it opens. */
  const typedAhead = useRef("");
  const layerRef = useRef<HTMLDivElement>(null);
  const waiting = useRef(false);
  waiting.current = active?.then !== undefined;
  // While a move waits, what is typed is held, not inserted into the field
  // being left. At `beforeinput`, where every insertion passes — keys,
  // IME commits, dictation, pasted text — not at keydown, which some never fire.
  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const hold = (e: InputEvent) => {
      // A composition's text cannot be held (its events cannot be
      // cancelled): it goes into the field being left, once, where it is
      // seen and saved — never also into the next field.
      if (!waiting.current || !e.inputType.startsWith("insert") || e.inputType === "insertCompositionText" || !e.data) return;
      e.preventDefault();
      typedAhead.current += e.data;
    };
    el.addEventListener("beforeinput", hold, true);
    return () => el.removeEventListener("beforeinput", hold, true);
  }, []);

  // `typed` opens one input once: a remount of the same field must not send it again.
  useEffect(() => {
    if (active?.typed) setActive((cur) => (cur?.typed ? withoutKey(cur, "typed") : cur));
  }, [active?.typed]);

  // A wait that does not end (the page could not be drawn) gives up after
  // two seconds: the field stays where it is, and what was held is typed
  // into it — never swallowed.
  useEffect(() => {
    if (!active?.then) return;
    const timer = setTimeout(() => {
      const held = typedAhead.current;
      typedAhead.current = "";
      setActive((cur) => (cur ? withoutKey(cur, "then") : cur));
      // execCommand is the one way to insert as typing does (undoable, with input events).
      if (held) document.execCommand("insertText", false, held);
    }, 2000);
    return () => clearTimeout(timer);
  }, [active?.then]);

  const open = (id: string, occurrence = 0, typed?: string) => {
    if (!editable) return;
    setActive({ id, occurrence, ...(typed ? { typed } : {}) });
  };

  // A request is taken during render, not in an effect: the input then
  // mounts, and takes focus, in the same commit as the click or the key
  // that asked for it — before the next keystroke arrives. (Waiting for the
  // engine's answer and the page's layout lost what was typed meanwhile.)
  const [handled, setHandled] = useState(() => focusRequest?.nonce);
  if (focusRequest && focusRequest.nonce !== handled) {
    setHandled(focusRequest.nonce);
    if (focusRequest.kind === "close") {
      if (active?.id === focusRequest.id) setActive(undefined);
    } else if (editable) {
      setActive(
        focusRequest.kind === "newLine"
          ? { id: focusRequest.id, occurrence: 0, newLine: focusRequest.newLine }
          : { id: focusRequest.id, occurrence: 0 },
      );
    }
  }

  // Which field has focus, for the caller (`onFocusField`). Leaving is told
  // a moment later, and only if focus has not come back: closing an input
  // passes focus through the body for a frame on its way back to the box.
  const activeId = useRef<string | undefined>(undefined);
  activeId.current = active?.id;
  const focusCallback = useRef(onFocusField);
  focusCallback.current = onFocusField;
  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const into = (e: FocusEvent) => {
      clearTimeout(leaving);
      const box = (e.target as HTMLElement).closest<HTMLElement>("[data-field]");
      focusCallback.current?.(box?.dataset.field ?? activeId.current);
    };
    const out = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
      clearTimeout(leaving);
      leaving = setTimeout(() => {
        if (!el.contains(document.activeElement)) focusCallback.current?.(undefined);
      }, 150);
    };
    el.addEventListener("focusin", into);
    el.addEventListener("focusout", out);
    return () => {
      clearTimeout(leaving);
      el.removeEventListener("focusin", into);
      el.removeEventListener("focusout", out);
    };
  }, []);

  // The line tools follow the line being edited.
  useEffect(() => {
    if (active) onLineFocus?.(fieldMap[active.id]?.lineId ?? lineOf(active.id));
  }, [active?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (from: { id: string; occurrence: number }, step: 1 | -1, typed?: string) => {
    const i = indexed.findIndex((x) => x.f.id === from.id && x.occurrence === from.occurrence);
    const next = indexed[i + step];
    if (next) open(next.f.id, next.occurrence, typed);
    else {
      setActive(undefined);
      boxRefs.current.get(keyOf(from.id, from.occurrence))?.focus();
    }
  };

  /** ↑ ↓ in the items table: the same column on the line above or below. */
  const moveLine = (from: { id: string }, step: 1 | -1, typed?: string): boolean => {
    const target = fieldMap[from.id];
    if (!target?.lineId) return false;
    const column = from.id.split(".").slice(2).join(".");
    const lineIds = [...new Set(fields.map((f) => fieldMap[f.id]?.lineId).filter((x): x is string => !!x))];
    const next = lineIds[lineIds.indexOf(target.lineId) + step];
    if (!next) return false;
    const id = `lines.${next}.${column}`;
    if (!fieldMap[id]) return false;
    open(id, 0, typed);
    return true;
  };

  /** What the open field asked for when it finished. */
  const finish = (was: Active, how: Done) => {
    // A field the page has not laid out yet has neither a next field nor a
    // box to return focus to: a move, Enter or Esc waits for the layout,
    // and what is typed meanwhile is kept for the field the move opens.
    if (was.newLine && !laidOut && how !== "blur") {
      typedAhead.current = "";
      setActive({ ...was, then: how });
      return;
    }
    const typed = typedAhead.current || undefined;
    typedAhead.current = "";
    if (how === "next") move(was, 1, typed);
    else if (how === "prev") move(was, -1, typed);
    else if (how === "down") {
      if (!moveLine(was, 1, typed)) close(was, true);
    } else if (how === "up") {
      if (!moveLine(was, -1, typed)) close(was, true);
    } else close(was, how === "commit" || how === "revert");
  };

  const laidOut = active && indexed.find((x) => x.f.id === active.id && x.occurrence === active.occurrence)?.f;
  // A new line's title, until the page lays it out: where it will print.
  const activeBox = laidOut ?? (active?.newLine ? newLineBox(active.id, active.newLine, layout) : undefined);
  const activeTarget: FieldTarget | undefined =
    active && (fieldMap[active.id] ?? (active.newLine ? newLineTarget(active.id, active.newLine.value) : undefined));

  useEffect(() => {
    if (!active) return;
    // Laid out: from now on it is a field like any other — and a move that
    // waited for it goes ahead.
    if (active.newLine && laidOut) {
      const plain = { id: active.id, occurrence: active.occurrence };
      if (active.then) finish(plain, active.then);
      else setActive(plain);
    }
    // The open field went away (its line deleted, an undo, an added field
    // put away): close it. One still being laid out has its target already.
    else if (!active.newLine && !laidOut && !fieldMap[active.id]) setActive(undefined);
  }, [active, laidOut, fieldMap]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Closes `was` if it is still the open field. A blur can arrive after Tab
   * has already opened the next field; it must not close that one.
   */
  const close = (was: { id: string; occurrence: number }, refocus: boolean) => {
    setActive((cur) => (cur && cur.id === was.id && cur.occurrence === was.occurrence ? undefined : cur));
    // Back to the field's box — unless focus has moved on meanwhile (a line
    // added with Ctrl/Cmd+Enter opened its own field).
    if (refocus) {
      requestAnimationFrame(() => {
        const at = document.activeElement;
        if (!at || at === document.body) boxRefs.current.get(keyOf(was.id, was.occurrence))?.focus();
      });
    }
  };

  return (
    <div className="pv-fields" ref={layerRef}>
      {indexed.map(({ f, occurrence, key }) => {
        const r = boxRect(f, layout);
        return (
          <div
            key={key}
            ref={(el) => {
              if (el) boxRefs.current.set(key, el);
              else boxRefs.current.delete(key);
            }}
            className={`pv-field${f.empty ? " pv-field-empty" : ""}`}
            data-field={f.id}
            role="button"
            tabIndex={editable ? 0 : -1}
            aria-label={`${describe(f.id, fieldMap[f.id])}: ${spoken(fieldMap[f.id], f.empty, currency, language)}`}
            aria-disabled={!editable || undefined}
            style={{ left: r.left - 2, top: r.top - 1, width: r.width + 4, height: r.height + 2 }}
            onClick={() => open(f.id, occurrence)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " " || e.key === "F2") {
                e.preventDefault();
                open(f.id, occurrence);
              } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
                // Typing on a focused field starts editing it, with that key
                // (a text field takes it as its new value; a list, to pick by).
                const type = fieldMap[f.id]?.type;
                if (type !== undefined && TYPED_INTO.has(type)) {
                  e.preventDefault();
                  open(f.id, occurrence, e.key);
                } else open(f.id, occurrence);
              }
            }}
          />
        );
      })}
      {active && activeBox && activeTarget ? (
        <FieldInput
          key={keyOf(active.id, active.occurrence)}
          documentId={documentId}
          box={activeBox}
          rect={boxRect(activeBox, layout)}
          k={layout.k}
          target={activeTarget}
          currency={currency}
          language={language}
          {...(active.typed ? { typed: active.typed } : {})}
          onDone={(how) => finish(active, how)}
        />
      ) : null}
    </div>
  );
}

/** The field types whose editor is a text input (`TextInputOver`). */
const TYPED_INTO = new Set<FieldTarget["type"]>(["text", "multiline", "money", "quantity", "percent", "custom"]);

type Done = "commit" | "revert" | "next" | "prev" | "up" | "down" | "blur";

function withoutKey<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  const { [key]: _gone, ...rest } = value;
  return rest;
}

/** The line id in a field id `lines.<id>.<column>`. */
function lineOf(fieldId: string): string | undefined {
  return /^lines\.([^.]+)\./.exec(fieldId)?.[1];
}

/**
 * Where a line's title will print before the page has laid the line out:
 * the title box of line `after` (else the last line), moved down one row;
 * in a table with no line, at `at` in the body text's style. Close enough
 * for the few frames until the real box replaces it.
 */
function newLineBox(id: string, line: NewLine, layout: Layout): FieldBox | undefined {
  const titles = layout.fields.filter((f) => /^lines\.[^.]+\.title$/.test(f.id));
  const anchor = (line.after && titles.find((f) => f.id === `lines.${line.after}.title`)) || titles[titles.length - 1];
  if (!anchor) {
    if (!line.at) return undefined;
    const y = line.at.top / layout.k;
    const page = Math.max(1, layout.offsets.filter((o) => o <= y).length);
    return {
      id,
      page,
      x: line.at.left / layout.k,
      y: y - (layout.offsets[page - 1] ?? 0),
      w: 240,
      textW: 0,
      h: 13,
      size: 10,
      weight: 400,
      font: "Inter",
      color: "#111111",
      caps: false,
      align: "left",
      empty: true,
    };
  }
  const bottomOf = (title: FieldBox) =>
    Math.max(...layout.fields.filter((f) => f.page === title.page && lineOf(f.id) === lineOf(title.id)).map((f) => f.y + f.h));
  // The space between one row's last text and the next row's title.
  const i = titles.indexOf(anchor);
  const [prev, next] = titles[i + 1] ? [anchor, titles[i + 1]] : [titles[i - 1], anchor];
  const gap = prev && next && next.page === prev.page ? Math.max(0, next.y - bottomOf(prev)) : anchor.size;
  return { ...anchor, id, y: bottomOf(anchor) + gap, textW: 0, empty: true };
}

/** What a new line's title edits, before the engine's view of the line arrives. */
function newLineTarget(id: string, value: string): FieldTarget | undefined {
  const lineId = lineOf(id);
  return lineId ? { path: ["lines", { id: lineId }, "title"], type: "text", value, lineId } : undefined;
}


function FieldInput({
  documentId,
  box,
  rect,
  k,
  target,
  currency,
  language,
  typed,
  onDone,
}: {
  documentId: string;
  box: FieldBox;
  rect: Rect;
  k: number;
  target: FieldTarget;
  currency: CurrencyCode;
  language: Language;
  /** Text typed before the input opened: it replaces the value. */
  typed?: string;
  onDone: (how: Done) => void;
}) {
  const run = useCommand();
  const original = useRef(target.value);
  // The last value sent: Esc must put the original back even before the
  // engine's echo has arrived (a new line's title, typed at once).
  const sent = useRef<{ value: unknown } | undefined>(undefined);
  const send = (value: unknown, continues = false) => {
    sent.current = { value };
    const command = fieldCommand(documentId, target, value);
    void run(continues && command.type === "editDocument" ? { ...command, continues: true } : command);
  };
  const revert = () => {
    const now = JSON.stringify(sent.current ? sent.current.value : target.value);
    if (now !== JSON.stringify(original.current) || JSON.stringify(target.value) !== JSON.stringify(original.current)) {
      send(original.current);
    }
    onDone("revert");
  };

  const right = box.align.includes("right");
  const fontFamily = `"${box.font}", "Noto Sans", "Noto Sans Arabic", sans-serif`;
  // A right-aligned value (a number in a column) gets room to its left for
  // longer numbers; a left-aligned one, the width of its column.
  const width = right ? Math.max(rect.width, 60 * k) : Math.max(box.w * k, rect.width);
  const style: CSSProperties = {
    left: right ? rect.left + rect.width - width : rect.left,
    top: rect.top,
    width,
    minHeight: rect.height,
    // Longhands only: a `font` shorthand beside `lineHeight` makes React warn and may reset it.
    fontFamily,
    fontSize: box.size * k,
    fontWeight: box.weight,
    lineHeight: 1.36,
    color: box.empty ? undefined : box.color,
    textAlign: right ? "right" : box.align.includes("center") ? "center" : "left",
    letterSpacing: box.caps ? `${0.8 * k}px` : undefined,
    textTransform: box.caps ? "uppercase" : undefined,
  };

  const keys = (e: KeyboardEvent, multiline: boolean) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      revert();
    } else if (e.key === "Tab") {
      e.preventDefault();
      onDone(e.shiftKey ? "prev" : "next");
    } else if (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onDone("commit");
    } else if (!multiline && (e.key === "ArrowDown" || e.key === "ArrowUp") && !e.shiftKey) {
      e.preventDefault();
      onDone(e.key === "ArrowDown" ? "down" : "up");
    }
  };

  switch (target.type) {
    case "date":
      return (
        <input
          type="date"
          className="pv-input pv-input-control"
          style={{ ...style, width: Math.max(rect.width, 150) }}
          aria-label={describe(box.id, target)}
          autoFocus
          defaultValue={typeof target.value === "string" ? target.value : ""}
          onChange={(e) => {
            // The date input reports "" while a date is half typed: wait for a whole one.
            if (e.target.value) send(e.target.value);
            else if (target.optional && !e.target.validity.badInput) send(null);
          }}
          onKeyDown={(e) => keys(e, false)}
          onBlur={() => onDone("blur")}
        />
      );
    case "terms":
      return (
        <TermsInput
          style={style}
          value={(target.value as Terms | null) ?? null}
          language={language}
          onChange={send}
          onKeyDown={(e) => keys(e, false)}
          onDone={onDone}
        />
      );
    case "unit":
      return (
        <select
          className="pv-input pv-input-control"
          style={{ ...style, width: Math.max(rect.width, 130) }}
          autoFocus
          aria-label="Unit"
          defaultValue={String(target.value)}
          onChange={(e) => send(e.target.value)}
          onKeyDown={(e) => keys(e, false)}
          onBlur={() => onDone("blur")}
        >
          {UNIT_CODES.map((u) => (
            <option key={u} value={u}>
              {unitLabel(u, language) || "— (count)"} · {u}
            </option>
          ))}
        </select>
      );
    case "country":
      return (
        <select
          className="pv-input pv-input-control"
          style={{ ...style, width: Math.max(rect.width, 200) }}
          autoFocus
          aria-label="Country"
          defaultValue={typeof target.value === "string" ? target.value : ""}
          onChange={(e) => send(e.target.value || null)}
          onKeyDown={(e) => keys(e, false)}
          onBlur={() => onDone("blur")}
        >
          <option value="">No country</option>
          {[...COUNTRY_CODES]
            .map((c) => ({ c, name: countryName(c, language) || c }))
            .sort((a, b) => a.name.localeCompare(b.name, language))
            .map(({ c, name }) => (
              <option key={c} value={c}>
                {name}
              </option>
            ))}
        </select>
      );
    case "tax":
      return (
        <TaxInput
          style={style}
          value={target.value as LineTax}
          onChange={send}
          onKeyDown={(e) => keys(e, false)}
          onDone={onDone}
        />
      );
    case "cityLine":
      return (
        <CityInput
          style={style}
          k={k}
          value={target.value as Address}
          onChange={(a) => send(a)}
          onKeyDown={(e) => keys(e, false)}
          onDone={onDone}
        />
      );
    default:
      return (
        <TextInputOver
          style={style}
          target={target}
          box={box}
          currency={currency}
          {...(typed ? { typed } : {})}
          onChange={send}
          onKeyDown={keys}
          onDone={onDone}
        />
      );
  }
}

/** A text-like field: what is typed shows at once and is sent as it parses. */
function TextInputOver({
  style,
  target,
  box,
  currency,
  typed,
  onChange,
  onKeyDown,
  onDone,
}: {
  style: CSSProperties;
  target: FieldTarget;
  box: FieldBox;
  currency: CurrencyCode;
  typed?: string;
  onChange: (v: unknown, continues?: boolean) => void;
  onKeyDown: (e: KeyboardEvent, multiline: boolean) => void;
  onDone: (how: Done) => void;
}) {
  const { show, read } = codec(target, currency);
  /**
   * An IME composition is one undo step with what it replaced: the
   * selection it typed over is cleared as it starts (an edit of its own,
   * sometimes just before `compositionstart`), and its text is committed
   * at the end, often seconds later — past the engine's typing window. So
   * the end's commit continues the step when this field sent an edit as
   * the composition began (found with a real Japanese IME, 2026-11-16).
   */
  const lastSentAt = useRef(-Infinity);
  const composeStartedAt = useRef(Infinity);
  const multiline = target.type === "multiline";
  const [text, setText] = useState(() => typed ?? show(target.value));
  // Values sent and not yet seen back, oldest first: typing faster than the
  // engine answers queues several, and each echo clears those up to it.
  const pending = useRef<string[]>([]);
  const composing = useRef(false);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  // A value from the engine that is none of ours (an undo, another tab):
  // show it. Never in the middle of a composition.
  useEffect(() => {
    if (composing.current) return;
    const echo = asEcho(target.value);
    const i = pending.current.indexOf(echo);
    if (i >= 0) {
      pending.current.splice(0, i + 1);
      return;
    }
    pending.current = [];
    setText(show(target.value));
  }, [target.value]); // eslint-disable-line react-hooks/exhaustive-deps

  const typedUsed = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    if (typed && !typedUsed.current) {
      // Opened by typing: what was typed is the new value, caret after it.
      // Sent once, though a development build runs this effect twice.
      typedUsed.current = true;
      el.setSelectionRange(typed.length, typed.length);
      commit(typed);
    } else if (!typed) el.select();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A textarea grows with what it holds, as the page's text does.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && multiline) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [text, multiline]);

  const commit = (t: string, continues = false) => {
    const v = read(t);
    if (v === undefined) return; // not a value yet ("12.", "-"): keep what is stored
    pending.current.push(asEcho(v));
    lastSentAt.current = performance.now();
    onChange(v, continues);
  };

  const props = {
    ref,
    className: `pv-input${box.empty ? " pv-input-empty" : ""}`,
    style,
    value: text,
    spellCheck: target.type === "text" || target.type === "multiline",
    "aria-label": describe(box.id, target),
    "aria-invalid": read(text) === undefined || undefined,
    onChange: (e: { target: { value: string }; nativeEvent: Event }) => {
      setText(e.target.value);
      const native = e.nativeEvent as InputEvent;
      const inComposition = native.isComposing === true || (native.inputType ?? "").includes("Composition");
      if (!composing.current && !inComposition) commit(e.target.value);
    },
    onCompositionStart: () => {
      composing.current = true;
      composeStartedAt.current = performance.now();
    },
    onCompositionEnd: (e: { currentTarget: { value: string } }) => {
      composing.current = false;
      // 300 ms: the selection's clearing can arrive just before the composition starts.
      commit(e.currentTarget.value, lastSentAt.current >= composeStartedAt.current - 300);
      composeStartedAt.current = Infinity;
    },
    onKeyDown: (e: KeyboardEvent) => onKeyDown(e, multiline),
    onBlur: () => onDone("blur"),
  };
  return multiline ? <textarea {...props} rows={1} /> : <input {...props} inputMode={target.type === "text" ? undefined : "decimal"} />;
}

/** A value as its echo compares: cleared ("" or none) is one value. */
function asEcho(v: unknown): string {
  return JSON.stringify(v === null || v === undefined ? "" : v);
}

function TaxInput({
  style,
  value,
  onChange,
  onKeyDown,
  onDone,
}: {
  style: CSSProperties;
  value: LineTax;
  onChange: (v: LineTax) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onDone: (how: Done) => void;
}) {
  const [rate, setRate] = useState(formatDecimal(value.rate));
  const [category, setCategory] = useState(value.category);
  const root = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={root}
      className="pv-popover"
      style={{ left: style.left, top: style.top }}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node)) onDone("blur");
      }}
    >
      <label>
        <span>Rate %</span>
        <input
          autoFocus
          inputMode="decimal"
          value={rate}
          onChange={(e) => {
            setRate(e.target.value);
            const r = parseDecimal(e.target.value.replace("%", ""), { maxScale: 4 });
            if (r !== undefined) onChange({ category, rate: r });
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <label>
        <span>VAT category</span>
        <select
          value={category}
          onChange={(e) => {
            const c = e.target.value as LineTax["category"];
            setCategory(c);
            const r = parseDecimal(rate.replace("%", ""), { maxScale: 4 }) ?? value.rate;
            onChange({ category: c, rate: r });
          }}
          onKeyDown={onKeyDown}
        >
          {VAT_CATEGORY_CODES.map((c) => (
            <option key={c} value={c}>
              {c} — {VAT_CATEGORIES[c].name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function TermsInput({
  style,
  value,
  language,
  onChange,
  onKeyDown,
  onDone,
}: {
  style: CSSProperties;
  value: Terms | null;
  language: Language;
  onChange: (v: Terms | null) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onDone: (how: Done) => void;
}) {
  const [custom, setCustom] = useState(value?.kind === "custom" ? value.text : "");
  const choice = value === null ? "" : value.kind === "preset" ? value.preset : "custom";
  const root = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={root}
      className="pv-popover"
      style={{ left: style.left, top: style.top }}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node)) onDone("blur");
      }}
    >
      <label>
        <span>Terms</span>
        <select
          autoFocus
          value={choice}
          onChange={(e) => {
            const v = e.target.value;
            onChange(v === "" ? null : v === "custom" ? { kind: "custom", text: custom } : { kind: "preset", preset: v as never });
          }}
          onKeyDown={onKeyDown}
        >
          <option value="">None</option>
          {TERMS_PRESETS.map((p) => (
            <option key={p} value={p}>
              {termsLabel(language, p)}
            </option>
          ))}
          <option value="custom">Your own wording…</option>
        </select>
      </label>
      {choice === "custom" ? (
        <label>
          <span>Wording</span>
          <input
            value={custom}
            onChange={(e) => {
              setCustom(e.target.value);
              onChange({ kind: "custom", text: e.target.value });
            }}
            onKeyDown={onKeyDown}
          />
        </label>
      ) : null}
    </div>
  );
}

function CityInput({
  style,
  k,
  value,
  onChange,
  onKeyDown,
  onDone,
}: {
  style: CSSProperties;
  k: number;
  value: Address;
  onChange: (a: Address) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onDone: (how: Done) => void;
}) {
  const [postal, setPostal] = useState(value.postalCode ?? "");
  const [city, setCity] = useState(value.city ?? "");
  const root = useRef<HTMLDivElement>(null);
  const inputStyle: CSSProperties = {
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    lineHeight: style.lineHeight,
  };
  return (
    <div
      ref={root}
      className="pv-inline-pair"
      style={{ left: style.left, top: style.top, minWidth: 220 * Math.min(1, k) }}
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget as Node)) onDone("blur");
      }}
    >
      <input
        aria-label="Postal code"
        placeholder="Postal code"
        className="pv-input pv-input-static"
        style={{ ...inputStyle, width: "6em" }}
        autoFocus
        value={postal}
        onChange={(e) => {
          setPostal(e.target.value);
          onChange(withCityLine(value, e.target.value, city));
        }}
        onKeyDown={onKeyDown}
      />
      <input
        aria-label="City"
        placeholder="City"
        className="pv-input pv-input-static"
        style={{ ...inputStyle, width: "12em" }}
        value={city}
        onChange={(e) => {
          setCity(e.target.value);
          onChange(withCityLine(value, postal, e.target.value));
        }}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
