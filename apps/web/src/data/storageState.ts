/** Whether the app can use its stored data yet: what the first screen waits on. */
export type StorageState =
  | { status: "opening" }
  | { status: "ready" }
  | { status: "failed"; details: string };

/**
 * The state of the database's one open, fed by the adapter and read by the
 * first screen. Once ready or failed it never changes again.
 */
export function createStorageState() {
  let state: StorageState = { status: "opening" };
  const listeners = new Set<() => void>();
  const settle = (next: StorageState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  return {
    get: (): StorageState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    opened(): void {
      settle({ status: "ready" });
    },
    failed(err: unknown): void {
      console.error("Could not open the database.", err);
      settle({
        status: "failed",
        details: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      });
    },
  };
}
