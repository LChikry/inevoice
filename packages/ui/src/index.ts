// The v3 app's views (PLAN target architecture: packages/ui). They talk only
// to the engine, through `EngineProvider`'s client.
export { EngineProvider, ErrorReportContext, useCommand, useEngine, useQuery, useUndoShortcuts } from "./engine";
export { ParsedInput, TextArea, TextInput } from "./fields";
export { RenderProvider, useRenderClient } from "./render";
export { armThrow, catchUnhandled, ErrorBoundary, ErrorNotices, reportError } from "./errors";
export { RenderBench } from "./next/RenderBench";
export { AppShell, parseRoute, type Route } from "./app/AppShell";
export { StorageError } from "./app/StorageError";
export { DocumentScreen } from "./page/DocumentScreen";
export {
  ComputerContext,
  useComputer,
  type ComputerLibrary,
  type LibraryStatus,
  type Outcome,
  type SnapshotInfo,
  type SnapshotKind,
} from "./app/computer";
