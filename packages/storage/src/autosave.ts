/**
 * `idle`  — everything scheduled so far is on disk.
 * `saving` — there is unsaved work: queued, debouncing, in flight or backing off.
 * `error` — the last value exhausted its retries and was dropped.
 *
 * The editor treats anything other than `idle` as "not safe to leave".
 */
export type SaveStatus = "idle" | "saving" | "error";

export interface SaveState {
  status: SaveStatus;
  /** Set while `status` is `error`; cleared as soon as a save is attempted again. */
  error?: Error;
}

export interface Autosaver<T> {
  /** Queue a save; restarts the debounce window. */
  schedule(value: T): void;
  /** Persist any pending value immediately. Never rejects — check `getState()`. */
  flush(): Promise<void>;
  /** Drop any pending value. */
  cancel(): void;
  getState(): SaveState;
  /** Observe status changes. Returns an unsubscribe function. */
  subscribe(cb: (state: SaveState) => void): () => void;
}

const DEFAULT_RETRY_DELAYS_MS = [1_000, 3_000] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Debounced autosave. Trailing-edge: the last scheduled value wins.
 *
 * Saves are serialized through a single drain loop rather than a promise chain.
 * The chain version rebuilt itself with `inFlight = inFlight.then(...)`, so one
 * rejection poisoned it permanently: every later save chained off a rejected
 * promise and silently never ran, and `void commit()` swallowed the rejection
 * so nothing surfaced. A save failure must cost you that one save, not the rest
 * of the session.
 *
 * @param retryDelaysMs backoff before each retry; its length is the retry count.
 */
export function createAutosaver<T>(
  save: (value: T) => Promise<void>,
  delayMs = 600,
  retryDelaysMs: readonly number[] = DEFAULT_RETRY_DELAYS_MS,
): Autosaver<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | undefined;
  let draining: Promise<void> | undefined;

  let state: SaveState = { status: "idle" };
  const listeners = new Set<(state: SaveState) => void>();

  function setState(status: SaveStatus, error?: Error) {
    state = error ? { status, error } : { status };
    for (const cb of listeners) cb(state);
  }

  /** Enter (or stay in) the unsaved state, clearing any error from last time. */
  function beginSaving() {
    if (state.status !== "saving") setState("saving");
  }

  function clearDebounce() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  /** Save one value, retrying on failure. Resolves to the error only if it gave up. */
  async function attemptSave(value: T): Promise<Error | undefined> {
    for (let attempt = 0; ; attempt++) {
      try {
        await save(value);
        return undefined;
      } catch (err) {
        const backoff = retryDelaysMs[attempt];
        if (backoff === undefined) return toError(err);
        await sleep(backoff);
        // A newer value arrived while we were backing off. Retrying this one
        // would be wasted work and could write stale data over the new value,
        // so hand over to the next loop iteration instead.
        if (pending) return undefined;
      }
    }
  }

  async function drain(): Promise<void> {
    if (!pending) return;
    let lastError: Error | undefined;
    while (pending) {
      const { value } = pending;
      pending = undefined;
      beginSaving();
      lastError = await attemptSave(value);
      if (lastError) setState("error", lastError);
    }
    if (!lastError) setState("idle");
  }

  function kick(): Promise<void> {
    if (draining) return draining;
    draining = drain()
      .catch(() => {
        // drain() handles its own failures; this only guards against a bug
        // above turning into an unhandled rejection.
      })
      .finally(() => {
        draining = undefined;
        // Something scheduled in the gap between the loop's last check and
        // here would otherwise sit pending with nothing to pick it up.
        if (pending) void kick();
      });
    return draining;
  }

  return {
    schedule(value: T) {
      pending = { value };
      // Unsaved from this moment, not from when the timer fires — the editor
      // must not report "saved" while an edit is still inside the debounce.
      beginSaving();
      clearDebounce();
      timer = setTimeout(() => {
        timer = undefined;
        void kick();
      }, delayMs);
    },
    async flush() {
      clearDebounce();
      await kick();
    },
    cancel() {
      clearDebounce();
      pending = undefined;
    },
    getState() {
      return state;
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
