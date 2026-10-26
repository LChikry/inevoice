import { DexieAdapter, type StorageAdapter } from "@inevoice/storage";
import { createStorageState } from "./storageState";

/** Where the first screen reads whether stored data can be used yet. */
export const storageState = createStorageState();

const dexie = new DexieAdapter(undefined, { onBlocked: storageState.blocked });

/**
 * Every read and write waits for the database to open, and opening first
 * moves in the data of the builds from before the rename — so nothing can
 * touch the database before that is settled, whoever calls first.
 */
export const storage: StorageAdapter = dexie;

// Started on load, not on first render: the move, if there is one, begins as
// early as it can. Not a query on purpose — `replaceAllData` clears the whole
// query cache, and this must not go back to "opening" when it does.
dexie.open().then(storageState.opened, storageState.failed);
