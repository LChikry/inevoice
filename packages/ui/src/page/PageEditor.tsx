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
} from "@inevoice/core/v3";
import type { FieldMap, FieldTarget } from "@inevoice/document";
import type { FieldBox } from "@inevoice/render";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useCommand } from "../engine";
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
  /** A field the caller wants opened (a line just added): its id. */
  focusRequest?: { id: string; nonce: number };
  /** Told which line the focused field belongs to, for the line tools. */
  onLineFocus?: (lineId: string | undefined) => void;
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

/** The label a screen reader hears for a field: what it is, from its id. */
function describe(id: string): string {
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
    country: "Country",
    city: "Postal code and city",
  };
  const who = parts[0] === "buyer" ? "Client " : parts[0] === "seller" ? "Your " : "";
  return `${who}${names[last] ?? last}`.trim();
}

export function PageEditor({ documentId, layout, fieldMap, currency, language, editable, focusRequest, onLineFocus }: PageEditorProps) {
  const fields = layout.fields.filter((f) => fieldMap[f.id] !== undefined);
  /** The open field: its id and which of its boxes (a field may print twice). */
  const [active, setActive] = useState<{ id: string; occurrence: number } | undefined>();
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

  const open = (id: string, occurrence = 0) => {
    if (!editable) return;
    setActive({ id, occurrence });
    onLineFocus?.(fieldMap[id]?.lineId);
  };

  const move = (from: { id: string; occurrence: number }, step: 1 | -1) => {
    const i = indexed.findIndex((x) => x.f.id === from.id && x.occurrence === from.occurrence);
    const next = indexed[i + step];
    if (next) open(next.f.id, next.occurrence);
    else {
      setActive(undefined);
      boxRefs.current.get(keyOf(from.id, from.occurrence))?.focus();
    }
  };

  /** ↑ ↓ in the items table: the same column on the line above or below. */
  const moveLine = (from: { id: string }, step: 1 | -1): boolean => {
    const target = fieldMap[from.id];
    if (!target?.lineId) return false;
    const column = from.id.split(".").slice(2).join(".");
    const lineIds = [...new Set(fields.map((f) => fieldMap[f.id]?.lineId).filter((x): x is string => !!x))];
    const next = lineIds[lineIds.indexOf(target.lineId) + step];
    if (!next) return false;
    const id = `lines.${next}.${column}`;
    if (!fieldMap[id]) return false;
    open(id);
    return true;
  };

  useEffect(() => {
    if (focusRequest && fieldMap[focusRequest.id]) open(focusRequest.id);
  }, [focusRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // The open field went away (its line deleted, an undo): close it.
  const activeBox = active && indexed.find((x) => x.f.id === active.id && x.occurrence === active.occurrence);
  useEffect(() => {
    if (active && !activeBox && !fieldMap[active.id]) setActive(undefined);
  }, [active, activeBox, fieldMap]);

  /**
   * Closes `was` if it is still the open field. A blur can arrive after Tab
   * has already opened the next field; it must not close that one.
   */
  const close = (was: { id: string; occurrence: number }, refocus: boolean) => {
    setActive((cur) => (cur && cur.id === was.id && cur.occurrence === was.occurrence ? undefined : cur));
    if (refocus) requestAnimationFrame(() => boxRefs.current.get(keyOf(was.id, was.occurrence))?.focus());
  };

  return (
    <div className="pv-fields">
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
            role="button"
            tabIndex={editable ? 0 : -1}
            aria-label={`${describe(f.id)}: ${f.empty ? "empty" : ""}`}
            aria-disabled={!editable || undefined}
            style={{ left: r.left - 2, top: r.top - 1, width: r.width + 4, height: r.height + 2 }}
            onClick={() => open(f.id, occurrence)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " " || e.key === "F2") {
                e.preventDefault();
                open(f.id, occurrence);
              } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
                // Typing on a focused field starts editing it.
                open(f.id, occurrence);
              }
            }}
          />
        );
      })}
      {active && activeBox ? (
        <FieldInput
          key={keyOf(active.id, active.occurrence)}
          documentId={documentId}
          box={activeBox.f}
          rect={boxRect(activeBox.f, layout)}
          k={layout.k}
          target={fieldMap[active.id]!}
          currency={currency}
          language={language}
          onDone={(how) => {
            const was = active;
            if (how === "next") move(was, 1);
            else if (how === "prev") move(was, -1);
            else if (how === "down") {
              if (!moveLine(was, 1)) close(was, true);
            } else if (how === "up") {
              if (!moveLine(was, -1)) close(was, true);
            } else close(was, how === "commit" || how === "revert");
          }}
        />
      ) : null}
    </div>
  );
}

type Done = "commit" | "revert" | "next" | "prev" | "up" | "down" | "blur";

/** How a value of each field type is shown in its input and read back. */
function codec(target: FieldTarget, currency: CurrencyCode): { show: (v: unknown) => string; read: (t: string) => unknown | undefined } {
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
      return { show: (v) => (typeof v === "string" ? v : ""), read: (t) => (t === "" ? null : t) };
    default:
      return { show: (v) => (typeof v === "string" ? v : ""), read: (t) => t };
  }
}

function FieldInput({
  documentId,
  box,
  rect,
  k,
  target,
  currency,
  language,
  onDone,
}: {
  documentId: string;
  box: FieldBox;
  rect: Rect;
  k: number;
  target: FieldTarget;
  currency: CurrencyCode;
  language: Language;
  onDone: (how: Done) => void;
}) {
  const run = useCommand();
  const original = useRef(target.value);
  const send = (value: unknown) => void run(fieldCommand(documentId, target, value));
  const revert = () => {
    if (JSON.stringify(target.value) !== JSON.stringify(original.current)) send(original.current);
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
    font: `${box.weight} ${box.size * k}px ${fontFamily}`,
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
          aria-label={box.id}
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
  onChange,
  onKeyDown,
  onDone,
}: {
  style: CSSProperties;
  target: FieldTarget;
  box: FieldBox;
  currency: CurrencyCode;
  onChange: (v: unknown) => void;
  onKeyDown: (e: KeyboardEvent, multiline: boolean) => void;
  onDone: (how: Done) => void;
}) {
  const { show, read } = codec(target, currency);
  const multiline = target.type === "multiline";
  const [text, setText] = useState(() => show(target.value));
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

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  // A textarea grows with what it holds, as the page's text does.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && multiline) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [text, multiline]);

  const commit = (t: string) => {
    const v = read(t);
    if (v === undefined) return; // not a value yet ("12.", "-"): keep what is stored
    pending.current.push(asEcho(v));
    onChange(v);
  };

  const props = {
    ref,
    className: `pv-input${box.empty ? " pv-input-empty" : ""}`,
    style,
    value: text,
    spellCheck: target.type === "text" || target.type === "multiline",
    "aria-label": box.id,
    "aria-invalid": read(text) === undefined || undefined,
    onChange: (e: { target: { value: string } }) => {
      setText(e.target.value);
      if (!composing.current) commit(e.target.value);
    },
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: (e: { currentTarget: { value: string } }) => {
      composing.current = false;
      commit(e.currentTarget.value);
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
  const inputStyle: CSSProperties = { font: style.font, lineHeight: style.lineHeight };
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
