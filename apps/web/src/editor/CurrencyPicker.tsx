import { useEffect, useMemo, useRef, useState } from "react";
import {
  CURRENCIES,
  PINNED_CURRENCIES,
  currencyDisplayName,
} from "@invoice-maker/core";

interface Props {
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
}

export function CurrencyPicker({ value, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    inputRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = CURRENCIES.filter(
      (c) =>
        q === "" ||
        c.code.toLowerCase().includes(q) ||
        currencyDisplayName(c.code).toLowerCase().includes(q),
    );
    const pinned = matches.filter((c) =>
      (PINNED_CURRENCIES as readonly string[]).includes(c.code),
    );
    const rest = matches.filter(
      (c) => !(PINNED_CURRENCIES as readonly string[]).includes(c.code),
    );
    pinned.sort(
      (a, b) =>
        (PINNED_CURRENCIES as readonly string[]).indexOf(a.code) -
        (PINNED_CURRENCIES as readonly string[]).indexOf(b.code),
    );
    return [...pinned, ...rest];
  }, [query]);

  return (
    <div ref={rootRef} className="topbar-picker">
      <button
        type="button"
        className="topbar-btn"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        title="Invoice currency"
      >
        {value} ▾
      </button>
      {open && (
        <div className="topbar-dropdown">
          <input
            ref={inputRef}
            className="topbar-search"
            placeholder="Search currency…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="topbar-list">
            {entries.map((c) => (
              <button
                key={c.code}
                type="button"
                className={`topbar-item ${c.code === value ? "active" : ""}`}
                onClick={() => {
                  onChange(c.code);
                  setOpen(false);
                }}
              >
                <span className="code">{c.code}</span>
                <span className="name">{currencyDisplayName(c.code)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
