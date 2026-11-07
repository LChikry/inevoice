import { Component, createRef, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from "react";

/**
 * **The error sink** (task Q3): every error the app does not handle where
 * it happens — a region that failed to render, a command the engine
 * refused, an uncaught exception, a promise rejected with no one listening —
 * goes to `reportError(error, context)`. It logs it, and keeps a short list
 * the app shows as notices, each with what failed and its details to copy
 * into a bug report. DT6 will send them on as crash reports, with consent.
 *
 * **One report per cause.** The same message from the same place within
 * `DEDUP_MS` counts as the same error: it is counted, not logged or shown
 * again — a render loop or a retrying request must not bury everything else.
 */

export interface Reported {
  id: number;
  /** Where it happened, in words: "page", "command editDocument", "uncaught". */
  context: string;
  message: string;
  /** What to paste into a bug report: the stack, the context, the time. */
  details: string;
  /** How many times it happened, counted once per `DEDUP_MS` window. */
  count: number;
  at: number;
  /** Shown where it happened (a region's fallback), so not again as a notice. */
  inline: boolean;
}

export interface ErrorSink {
  report(error: unknown, context: string, options?: { inline?: boolean }): Reported;
  dismiss(id: number): void;
  list(): readonly Reported[];
  subscribe(listener: () => void): () => void;
}

/** The same error from the same place within this long is counted, not reported again. */
export const DEDUP_MS = 10_000;
/** The notices kept: the newest. */
export const KEPT = 20;

export function createErrorSink(options: { now?: () => number; log?: (context: string, error: unknown) => void } = {}): ErrorSink {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((context, error) => console.error(`[${context}]`, error));
  let items: Reported[] = [];
  let seq = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of listeners) l();
  };
  return {
    report(error, context, options = {}) {
      const message = messageOf(error);
      const t = now();
      const inline = options.inline ?? false;
      const same = items.find((r) => r.context === context && r.message === message && r.inline === inline && t - r.at < DEDUP_MS);
      if (same) {
        const next = { ...same, count: same.count + 1, at: t };
        items = items.map((r) => (r.id === same.id ? next : r));
        emit();
        return next;
      }
      log(context, error);
      const stack = error instanceof Error && error.stack ? error.stack : message;
      const r: Reported = {
        id: ++seq,
        context,
        message,
        details: `${context} — ${new Date(t).toISOString()}\n${stack}`,
        count: 1,
        at: t,
        inline,
      };
      items = [r, ...items].slice(0, KEPT);
      emit();
      return r;
    },
    dismiss(id) {
      items = items.filter((r) => r.id !== id);
      emit();
    },
    list: () => items,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/** The app's one sink. */
export const errors = createErrorSink();

export function reportError(error: unknown, context: string, options?: { inline?: boolean }): Reported {
  return errors.report(error, context, options);
}

/** The notices to show, newest first. */
export function useReportedErrors(): readonly Reported[] {
  return useSyncExternalStore(errors.subscribe, errors.list, errors.list);
}

/**
 * Sends what nothing else caught to the sink: uncaught exceptions and
 * rejections nobody handled. Returns the uninstall.
 */
export function catchUnhandled(target: Window = window): () => void {
  const onError = (e: ErrorEvent) => void reportError(e.error ?? e.message, "uncaught");
  const onRejection = (e: PromiseRejectionEvent) => void reportError(e.reason, "unhandled rejection");
  target.addEventListener("error", onError);
  target.addEventListener("unhandledrejection", onRejection);
  return () => {
    target.removeEventListener("error", onError);
    target.removeEventListener("unhandledrejection", onRejection);
  };
}

// ---- regions ---------------------------------------------------------------

/**
 * Development only: `__throwIn("page")` makes that region throw on its next
 * render, to see its fallback while the rest of the app keeps working.
 */
const armed = new Set<string>();
const armedListeners = new Set<() => void>();
export function armThrow(region: string): void {
  armed.add(region);
  for (const l of armedListeners) l();
}

function Tripwire({ region }: { region: string }) {
  useSyncExternalStore(
    (l) => {
      armedListeners.add(l);
      return () => void armedListeners.delete(l);
    },
    () => armed.has(region),
    () => false,
  );
  // Throws until its boundary has caught it (React retries a failed render
  // once before giving up on it, so a one-shot throw would never be seen).
  if (armed.has(region)) throw new Error(`Thrown on purpose in “${region}” (__throwIn)`);
  return null;
}

interface BoundaryProps {
  /** The region, in the words the fallback uses: "the page", "the documents list". */
  region: string;
  /** Its short id, for `__throwIn` and the report's context. */
  id: string;
  /** A way out besides "Try again", where the region holds the only one (a screen's Back). */
  wayOut?: { label: string; go: () => void };
  children: ReactNode;
}

/**
 * A region of the app that may fail alone: if anything in it throws while
 * rendering, it shows what failed — with "Try again" and "Copy details" —
 * and the rest of the app keeps working. The error goes to the sink.
 */
interface BoundaryState {
  /** What was thrown: the fallback shows from the very next render. */
  error?: unknown;
  /** Its report, once made (with the component stack in its details). */
  failed?: Reported | undefined;
}

export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = {};
  private readonly fallback = createRef<HTMLDivElement>();

  override componentDidUpdate(_: BoundaryProps, before: BoundaryState): void {
    // Focus was in the region that failed and went with it: put it on what replaced it.
    if (before.error === undefined && this.state.error !== undefined) {
      const at = document.activeElement;
      if (!at || at === document.body) this.fallback.current?.focus();
    }
  }

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    armed.delete(this.props.id);
    const failed = reportError(error, this.props.id, { inline: true });
    // The component stack says where in the region: it goes in the details.
    this.setState({ failed: { ...failed, details: `${failed.details}\n${info.componentStack ?? ""}` } });
  }

  override render(): ReactNode {
    const { error, failed } = this.state;
    if (error !== undefined || failed) {
      const message = failed?.message ?? (error instanceof Error ? error.message : String(error));
      return (
        <div className="region-failed" role="alert" tabIndex={-1} ref={this.fallback}>
          <p>
            <strong>{capitalize(this.props.region)} could not be shown.</strong> What you had saved is safe; an edit
            in progress there may need typing again.
          </p>
          <p className="region-failed-why">{message}</p>
          <div className="region-failed-actions">
            <button type="button" className="btn" onClick={() => this.setState({ error: undefined, failed: undefined })}>
              Try again
            </button>
            {this.props.wayOut ? (
              <button type="button" className="btn btn-quiet" onClick={this.props.wayOut.go}>
                {this.props.wayOut.label}
              </button>
            ) : null}
            <CopyDetails details={failed?.details ?? message} />
          </div>
        </div>
      );
    }
    return (
      <>
        <Tripwire region={this.props.id} />
        {this.props.children}
      </>
    );
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function CopyDetails({ details }: { details: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-quiet"
      onClick={() => {
        // No clipboard (an insecure page) or no permission: show the text to copy by hand.
        const byHand = () => window.prompt("Copy these details:", details);
        if (!navigator.clipboard) {
          byHand();
          return;
        }
        navigator.clipboard.writeText(details).then(() => setCopied(true), byHand);
      }}
    >
      {copied ? "Copied" : "Copy details"}
    </button>
  );
}

/** The sink's notices: what failed, how often, with its details to copy. */
export function ErrorNotices() {
  const list = useReportedErrors().filter((r) => !r.inline);
  if (list.length === 0) return null;
  return (
    <section className="error-notices" aria-label="Problems">
      {list.slice(0, 3).map((r) => (
        <div key={r.id} className="error-notice" role="alert">
          <p>
            {r.message}
            {r.count > 1 ? <span className="muted"> (×{r.count})</span> : null}
          </p>
          <div className="region-failed-actions">
            <CopyDetails details={r.details} />
            <button type="button" className="btn btn-quiet" onClick={() => errors.dismiss(r.id)}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
