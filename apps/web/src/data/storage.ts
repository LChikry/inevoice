import { DexieAdapter, type StorageAdapter } from "@inevoice/storage";

const dexie = new DexieAdapter();

/**
 * Every read and write waits for the database to open, and opening first
 * moves in the data of the builds from before the rename — so nothing can
 * touch the database before that is settled, whoever calls first.
 */
export const storage: StorageAdapter = dexie;

/** Whether the app can use its stored data yet: what the first screen waits on. */
export type StorageState =
  | { status: "opening" }
  /** `formerKept`: an older build's database holds data that is not in this one. */
  | { status: "ready"; formerKept: boolean }
  | { status: "failed"; details: string };

let state: StorageState = { status: "opening" };
const listeners = new Set<() => void>();

function settle(next: StorageState): void {
  state = next;
  for (const listener of listeners) listener();
}

// Started on load, not on first render: the move, if there is one, begins as
// early as it can. Not a query on purpose — `replaceAllData` clears the whole
// query cache, and this must not go back to "opening" when it does.
dexie.open().then(
  (report) => {
    if (report.former === "kept") {
      console.warn("A former database holds data this one does not; it was left as it was.");
    }
    settle({ status: "ready", formerKept: report.former === "kept" });
  },
  (err: unknown) => {
    console.error("Could not open the database.", err);
    settle({
      status: "failed",
      details: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    });
  },
);

export function subscribeStorageState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getStorageState(): StorageState {
  return state;
}
