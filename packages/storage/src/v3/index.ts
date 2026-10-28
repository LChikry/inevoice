// The storage port for the v3 model and its adapters, reachable as
// `@inevoice/storage/v3`.
//
// A separate entry, as `@inevoice/core/v3` is: the running app still uses
// the v2 port (`StorageAdapter`, the root export) until the engine (task M4)
// moves it over, and nothing here may reach its bundle before then.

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
export { IndexedDbStorage, type OpenOptions, type OpenResult } from "./indexeddb";
export { MigrationError, type MigrationOutcome } from "./migrate";
export type { MigrationReport, ReportEntry } from "@inevoice/core/from-v2";
