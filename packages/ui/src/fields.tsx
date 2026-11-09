import { useEffect, useRef, useState, type InputHTMLAttributes, type Ref, type TextareaHTMLAttributes } from "react";

/**
 * Inputs whose value is the engine's. Typing shows at once (the input keeps
 * what was typed) and every change is sent as it happens — no commit on
 * blur, so nothing typed is lost to a crash or a closed tab. A value from the
 * engine that is not the echo of what this input sent (an undo, another
 * tab's edit) replaces what is shown.
 */
function useEngineText(value: string, onChange: (next: string) => void, normalize: (typed: string) => string = (t) => t) {
  const [shown, setShown] = useState(value);
  // What this input sent and has not yet seen come back, oldest first. Typing
  // faster than the engine answers puts several here; each echo clears the
  // ones up to it. An echo may be tidied (blank lines dropped): compared
  // normalised, and what is typed stays as typed.
  const pending = useRef<string[]>([]);
  useEffect(() => {
    const i = pending.current.findIndex((p) => normalize(p) === value);
    if (i >= 0) {
      pending.current.splice(0, i + 1);
      return;
    }
    pending.current = [];
    setShown(value);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    value: shown,
    change: (next: string) => {
      setShown(next);
      pending.current.push(next);
      onChange(next);
    },
  };
}

type TextProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  ref?: Ref<HTMLInputElement>;
  value: string;
  onValue: (next: string) => void;
  /** How the engine will store what is typed, so its echo is recognised. */
  normalize?: (typed: string) => string;
};

export function TextInput({ value, onValue, normalize, ...rest }: TextProps) {
  const t = useEngineText(value, onValue, normalize);
  return <input {...rest} value={t.value} onChange={(e) => t.change(e.target.value)} />;
}

type AreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onValue: (next: string) => void;
  /** How the engine will store what is typed, so its echo is recognised. */
  normalize?: (typed: string) => string;
};

export function TextArea({ value, onValue, normalize, ...rest }: AreaProps) {
  const t = useEngineText(value, onValue, normalize);
  return <textarea {...rest} value={t.value} onChange={(e) => t.change(e.target.value)} />;
}

/**
 * A number typed as text: sent only while what is typed parses (`parse`
 * returns `undefined` for "1." or "-"), so an unfinished number never wipes
 * the stored one; on blur the field shows the stored value again.
 */
export function ParsedInput<T>({
  value,
  format,
  parse,
  onValue,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: T;
  format: (v: T) => string;
  parse: (text: string) => T | undefined;
  onValue: (next: T) => void;
}) {
  const formatted = format(value);
  const [shown, setShown] = useState(formatted);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setShown(formatted);
    else {
      // An engine value that is not what is typed (an undo): show it.
      const typed = parse(shown);
      if (typed === undefined || format(typed) !== formatted) setShown(formatted);
    }
  }, [formatted]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      {...rest}
      value={shown}
      onFocus={(e) => {
        editing.current = true;
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        editing.current = false;
        setShown(formatted);
        rest.onBlur?.(e);
      }}
      onChange={(e) => {
        setShown(e.target.value);
        const parsed = parse(e.target.value);
        if (parsed !== undefined) onValue(parsed);
      }}
    />
  );
}
