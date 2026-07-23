// StorageAdapter interface + implementations.
// apps/web must depend on the interface only, never on Dexie directly.

export type { StorageAdapter } from "./adapter";
export { InMemoryAdapter } from "./memory";
export { DexieAdapter } from "./dexie";
export { createAutosaver, type Autosaver } from "./autosave";
