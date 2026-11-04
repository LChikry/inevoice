import { DexieAdapter, type StorageAdapter } from "@inevoice/storage";
import { createStorageState } from "./storageState";

/** Where the first screen reads whether stored data can be used yet. */
export const storageState = createStorageState();

const dexie = new DexieAdapter();

export const storage: StorageAdapter = dexie;

// Opened on load, not on first use: a database that cannot be opened is then
// found before Home draws, and shown as such, rather than as an empty Home
// that reads as "your invoices are gone". Not a query on purpose —
// `replaceAllData` clears the whole query cache, and this must not go back to
// "opening" when it does.
dexie.open().then(storageState.opened, storageState.failed);
