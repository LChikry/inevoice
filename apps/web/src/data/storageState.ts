/** Whether the app can use its stored data yet: what the first screen waits on. */
export type StorageState =
  | { status: "opening" }
  /** Another tab or window holds the database open, and the move waits for it. */
  | { status: "blocked" }
  /** `formerKept`: an older build's database holds data that is not in this one. */
  | { status: "ready"; formerKept: boolean }
  | { status: "failed"; details: string };

/**
 * The state of one open of the database, fed by the adapter's callbacks and
 * read by the first screen. Once ready or failed it never changes again — a
 * late "blocked" (the adapter's housekeeping can still be waiting on another
 * tab after the open) is not the user's concern.
 */
export function createStorageState() {
  let state: StorageState = { status: "opening" };
  const listeners = new Set<() => void>();
  const settle = (next: StorageState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const settled = () => state.status === "ready" || state.status === "failed";

  return {
    get: (): StorageState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    blocked(): void {
      if (!settled() && state.status !== "blocked") settle({ status: "blocked" });
    },
    opened(report: { former: string }): void {
      if (report.former === "kept") {
        console.warn("An older copy of the data was kept: it holds rows this database does not.");
      }
      settle({ status: "ready", formerKept: report.former === "kept" });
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
