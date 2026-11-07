// The storage port and its adapters: memory (tests) and IndexedDB (the web);
// SQLite (desktop, DT2) joins them behind the same contract suite.
// (Task V1 made it the root export, when the v2 port beside it was deleted.)

export {
  ChangesetRejected,
  TABLES,
  UnreadableRecord,
  type Change,
  type Changeset,
  type Commit,
  type DocumentQuery,
  type OperationRange,
  type Problem,
  type ProblemCode,
  type ProblemDetail,
  type StoragePort,
  type Table,
  type Tables,
  type TombstonedTable,
  type Write,
} from "./port";
export { MemoryStorage } from "./memory";
/** The store a library's file bytes live in: its presence tells a library of this model from an older one. */
export { BYTES_STORE } from "./database";
export { IndexedDbStorage } from "./indexeddb";
