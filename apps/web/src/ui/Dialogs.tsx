import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/**
 * In-app replacements for `confirm` / `prompt` / `alert` / ad-hoc toasts.
 *
 * Promise-shaped on purpose, so a call site reads exactly like the native one
 * it replaces (`if (!(await ui.confirm({…}))) return;`) — the reason the native
 * calls survived this long was that every alternative wanted the caller turned
 * inside out into callbacks and open/closed state.
 */

interface ConfirmRequest {
  kind: "confirm";
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Renders the confirm button as destructive. */
  danger?: boolean;
}

interface PromptRequest {
  kind: "prompt";
  title: string;
  label?: string;
  placeholder?: string;
  initial?: string;
  confirmLabel?: string;
}

interface AlertRequest {
  kind: "alert";
  title: string;
  body?: string;
}

type Request = ConfirmRequest | PromptRequest | AlertRequest;

interface Entry {
  request: Request;
  resolve: (value: unknown) => void;
}

export interface Ui {
  confirm(options: Omit<ConfirmRequest, "kind">): Promise<boolean>;
  prompt(options: Omit<PromptRequest, "kind">): Promise<string | undefined>;
  alert(options: Omit<AlertRequest, "kind">): Promise<void>;
  toast(message: string, durationMs?: number): void;
}

const UiContext = createContext<Ui | undefined>(undefined);

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error("useUi must be used inside <UiProvider>");
  return ui;
}

const DEFAULT_TOAST_MS = 4_000;
let nextToastId = 0;

export function UiProvider({ children }: { children: ReactNode }) {
  // A queue rather than a single slot: two prompts racing (an import that
  // collides while an export is warning, say) must both get an answer.
  const [queue, setQueue] = useState<Entry[]>([]);
  const [toasts, setToasts] = useState<Array<{ id: number; message: string }>>([]);

  const push = useCallback((request: Request) => {
    return new Promise<unknown>((resolve) => {
      setQueue((q) => [...q, { request, resolve }]);
    });
  }, []);

  const settle = useCallback((value: unknown) => {
    setQueue((q) => {
      q[0]?.resolve(value);
      return q.slice(1);
    });
  }, []);

  const ui = useMemo<Ui>(
    () => ({
      confirm: (options) => push({ kind: "confirm", ...options }) as Promise<boolean>,
      prompt: (options) => push({ kind: "prompt", ...options }) as Promise<string | undefined>,
      alert: (options) => push({ kind: "alert", ...options }).then(() => undefined),
      toast: (message, durationMs = DEFAULT_TOAST_MS) => {
        const id = nextToastId++;
        setToasts((t) => [...t, { id, message }]);
        setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), durationMs);
      },
    }),
    [push],
  );

  const active = queue[0];

  return (
    <UiContext.Provider value={ui}>
      {children}
      {active && <DialogHost key={queue.length} request={active.request} onSettle={settle} />}
      {toasts.length > 0 && (
        <div className="toast-stack">
          {toasts.map((t) => (
            <div key={t.id} className="import-toast">
              {t.message}
            </div>
          ))}
        </div>
      )}
    </UiContext.Provider>
  );
}

function DialogHost({
  request,
  onSettle,
}: {
  request: Request;
  onSettle: (value: unknown) => void;
}) {
  const [text, setText] = useState(request.kind === "prompt" ? (request.initial ?? "") : "");

  const cancelValue = request.kind === "confirm" ? false : undefined;
  const cancel = () => onSettle(cancelValue);
  const accept = () => onSettle(request.kind === "prompt" ? text : true);

  return (
    <div className="modal-backdrop" onMouseDown={cancel}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") cancel();
          if (e.key === "Enter" && request.kind !== "alert") accept();
        }}
      >
        <h2>{request.title}</h2>

        {request.kind !== "prompt" && request.body && <p className="modal-body">{request.body}</p>}

        {request.kind === "prompt" && (
          <label className="field">
            {request.label && <span>{request.label}</span>}
            <input
              autoFocus
              value={text}
              placeholder={request.placeholder}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}

        <div className="modal-actions">
          {request.kind !== "alert" && (
            <button type="button" className="btn-ghost" onClick={cancel}>
              {(request.kind === "confirm" && request.cancelLabel) || "Cancel"}
            </button>
          )}
          <button
            type="button"
            autoFocus={request.kind !== "prompt"}
            className={
              request.kind === "confirm" && request.danger ? "btn-primary danger" : "btn-primary"
            }
            onClick={accept}
          >
            {(request.kind !== "alert" && request.confirmLabel) || "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
