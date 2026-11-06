import { useEffect, useRef, useState, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";

/**
 * Inputs whose value is the engine's. Typing shows at once (the input keeps
 * what was typed) and every change is sent as it happens — no commit on
 * blur, so nothing typed is lost to a crash or a closed tab. A value from the
 * engine that is not the echo of what this input sent (an undo, another
 * tab's edit) replaces what is shown.
 */
function useEngineText(value: string, onChange: (next: string) => void) {
  const [shown, setShown] = useState(value);
  const sent = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (value === sent.current) return; // our own edit, coming back
    sent.current = undefined;
    setShown(value);
  }, [value]);
  return {
    value: shown,
    change: (next: string) => {
      setShown(next);
      sent.current = next;
      onChange(next);
    },
  };
}

type TextProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onValue: (next: string) => void;
};

export function TextInput({ value, onValue, ...rest }: TextProps) {
  const t = useEngineText(value, onValue);
  return <input {...rest} value={t.value} onChange={(e) => t.change(e.target.value)} />;
}

type AreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onValue: (next: string) => void;
};

export function TextArea({ value, onValue, ...rest }: AreaProps) {
  const t = useEngineText(value, onValue);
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
