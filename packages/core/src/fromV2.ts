// The conversion from the v2 model to v3, reachable as `@inevoice/core/from-v2`.
//
// Its own entry because it is the one module that reads both models: v3's
// modules import nothing from v2 (README invariant 13), and neither entry
// should carry the other's code. The database migration (task M3,
// `@inevoice/storage/v3`) and the importer of v2 exports (M5) both use it.
// It goes when v2 does.

export {
  CONVERSION_RULES,
  convertV2,
  type AnnexFile,
  type ConversionOptions,
  type Converted,
  type MigrationReport,
  type ReportEntry,
  type V2Rows,
} from "./fromV2/convert";
