// StorageAdapter interface + implementations.
// apps/web must depend on the interface only, never on Dexie directly.

export { MissingAnnexBytesError, type StorageAdapter } from "./adapter";
export { InMemoryAdapter } from "./memory";
export { DexieAdapter } from "./dexie";
export { createAnnexStaging, type AnnexStaging } from "./annexStaging";
export {
  createAutosaver,
  type Autosaver,
  type SaveState,
  type SaveStatus,
} from "./autosave";
