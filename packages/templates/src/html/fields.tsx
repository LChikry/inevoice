import { useEffect, useRef, useState, type CSSProperties } from "react";
import { currencyInfo, formatDate, type Lang } from "@invoice-maker/core";
import { color } from "../tokens";

interface BaseProps {
  value: string | undefined;
  placeholder?: string;
  onCommit: (v: string | undefined) => void;
  disabled?: boolean;
  style?: CSSProperties;
  className?: string;
}

function useDraft(value: string | undefined) {
  const [draft, setDraft] = useState(value ?? "");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(value ?? "");
  }, [value, editing]);
  return { draft, setDraft, editing, setEditing };
}

/** Invisible inline input; commits on blur/Enter, sizes to its content. */
export function TextField({ value, placeholder, onCommit, disabled, style, className }: BaseProps) {
  const { draft, setDraft, setEditing } = useDraft(value);
  return (
    <input
      className={`inv-field ${className ?? ""}`}
      style={style}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      onFocus={() => setEditing(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const v = draft.trim();
        onCommit(v === "" ? undefined : v);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** Multiline sibling of TextField (addresses, notes). */
export function AreaField({ value, placeholder, onCommit, disabled, style, className }: BaseProps) {
  const { draft, setDraft, setEditing } = useDraft(value);
  return (
    <textarea
      className={`inv-field inv-area ${className ?? ""}`}
      style={style}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      rows={1}
      onFocus={() => setEditing(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const v = draft.trim();
        onCommit(v === "" ? undefined : v);
      }}
    />
  );
}

interface MoneyFieldProps {
  /** Integer minor units. */
  value: number | undefined;
  currency: string;
  onCommit: (minor: number | undefined) => void;
  placeholder?: string;
  disabled?: boolean;
  style?: CSSProperties;
  /** Lowest amount accepted, in minor units; anything below is raised to it. */
  min?: number;
}

function minorToDecimal(minor: number, exponent: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor).toString().padStart(exponent + 1, "0");
  return exponent === 0
    ? `${sign}${abs}`
    : `${sign}${abs.slice(0, -exponent)}.${abs.slice(-exponent)}`;
}

function decimalToMinor(text: string, exponent: number): number | undefined {
  const clean = text.replace(/[,\s]/g, "");
  if (!/^-?\d*\.?\d*$/.test(clean) || clean === "" || clean === "-") return undefined;
  const negative = clean.startsWith("-");
  const [intPart = "0", fracPart = ""] = clean.replace("-", "").split(".");
  const frac = (fracPart + "0".repeat(exponent)).slice(0, exponent);
  const minor = Number(`${intPart}${frac}`);
  return Number.isSafeInteger(minor) ? (negative ? -minor : minor) : undefined;
}

/** Money amount in major units ("1234.56"); stores integer minor units. */
export function MoneyField({
  value,
  currency,
  onCommit,
  placeholder,
  disabled,
  style,
  min,
}: MoneyFieldProps) {
  const { exponent } = currencyInfo(currency);
  const display = value === undefined ? "" : minorToDecimal(value, exponent);
  const { draft, setDraft, setEditing } = useDraft(display);
  return (
    <input
      className="inv-field inv-num"
      style={style}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      inputMode="decimal"
      onFocus={() => setEditing(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (draft.trim() === "") return onCommit(undefined);
        const minor = decimalToMinor(draft, exponent);
        if (minor === undefined) return setDraft(display);
        const clamped = min !== undefined ? Math.max(min, minor) : minor;
        // The draft still holds what was typed; show what was actually kept.
        if (clamped !== minor) setDraft(minorToDecimal(clamped, exponent));
        onCommit(clamped);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

interface NumFieldProps {
  value: number | undefined;
  onCommit: (n: number | undefined) => void;
  placeholder?: string;
  disabled?: boolean;
  style?: CSSProperties;
  min?: number;
  max?: number;
}

/** Plain decimal number (qty, tax %, discount %). */
export function NumField({ value, onCommit, placeholder, disabled, style, min, max }: NumFieldProps) {
  const display = value === undefined ? "" : String(value);
  const { draft, setDraft, setEditing } = useDraft(display);
  return (
    <input
      className="inv-field inv-num"
      style={style}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      inputMode="decimal"
      onFocus={() => setEditing(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (draft.trim() === "") return onCommit(undefined);
        let n = Number(draft.replace(/,/g, ""));
        if (!Number.isFinite(n)) return setDraft(display);
        if (min !== undefined) n = Math.max(min, n);
        if (max !== undefined) n = Math.min(max, n);
        onCommit(n);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

type DateFieldProps = {
  lang: Lang;
  placeholder?: string;
  disabled?: boolean;
  style?: CSSProperties;
} & (
  | {
      /** The date may be cleared: an emptied picker commits `undefined`. */
      required?: false;
      /** ISO date YYYY-MM-DD. */
      value: string | undefined;
      onCommit: (iso: string | undefined) => void;
    }
  | {
      /**
       * The date always has a value: an emptied picker commits nothing and the
       * field keeps what it had. `onCommit` is typed to match, so a required
       * invoice field cannot be handed `undefined` — which the editor's `patch`
       * would otherwise take as "delete this key".
       */
      required: true;
      value: string;
      onCommit: (iso: string) => void;
    }
);

/** Shows "17 April 2026"; clicking opens a native date picker. */
export function DateField(props: DateFieldProps) {
  const { value, lang, placeholder, disabled, style } = props;
  const [picking, setPicking] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!picking) return;
    ref.current?.focus();
    // Opening the picker is a convenience the browser may refuse: it needs a
    // user gesture and throws without one (and always, in a cross-origin
    // frame). Thrown from an effect, with no error boundary above, that
    // unmounted the entire app. The focused input is usable either way.
    try {
      ref.current?.showPicker?.();
    } catch {
      /* typed entry still works */
    }
  }, [picking]);

  if (picking) {
    return (
      <input
        ref={ref}
        type="date"
        className="inv-field inv-date"
        style={style}
        defaultValue={value ?? ""}
        required={props.required === true}
        onChange={(e) => {
          const iso = e.target.value;
          if (iso !== "") props.onCommit(iso);
          else if (!props.required) props.onCommit(undefined);
        }}
        onBlur={() => setPicking(false)}
      />
    );
  }
  const text = formatDate(value, lang);
  return (
    <button
      type="button"
      className="inv-field inv-datebtn"
      style={style}
      disabled={disabled}
      onClick={() => setPicking(true)}
    >
      {text !== "" ? text : <span style={{ color: color.faint }}>{placeholder}</span>}
    </button>
  );
}

/** Small gray "+ something" affordance; hidden when locked. */
export function AddAffordance({
  label,
  onClick,
  hidden,
}: {
  label: string;
  onClick: () => void;
  hidden?: boolean;
}) {
  if (hidden) return null;
  return (
    <button type="button" className="inv-add" onClick={onClick}>
      + {label}
    </button>
  );
}
