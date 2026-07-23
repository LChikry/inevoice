export interface Autosaver<T> {
  /** Queue a save; restarts the debounce window. */
  schedule(value: T): void;
  /** Persist any pending value immediately. */
  flush(): Promise<void>;
  /** Drop any pending value. */
  cancel(): void;
}

/**
 * Debounced autosave. Trailing-edge: the last scheduled value wins.
 * Saves are serialized — a flush during an in-flight save awaits it.
 */
export function createAutosaver<T>(
  save: (value: T) => Promise<void>,
  delayMs = 600,
): Autosaver<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | undefined;
  let inFlight: Promise<void> = Promise.resolve();

  const commit = () => {
    if (!pending) return inFlight;
    const { value } = pending;
    pending = undefined;
    inFlight = inFlight.then(() => save(value));
    return inFlight;
  };

  return {
    schedule(value: T) {
      pending = { value };
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void commit();
      }, delayMs);
    },
    async flush() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      await commit();
    },
    cancel() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      pending = undefined;
    },
  };
}
