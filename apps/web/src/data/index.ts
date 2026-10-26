/**
 * The data module — the app's whole relationship with stored state.
 *
 * This file is the only public surface. Query keys, cache lifetimes,
 * invalidation, the editor's write-through and the fact that TanStack Query is
 * involved at all are internal: **no view may import `@tanstack/react-query`**.
 * Views ask for invoices, not for a cache entry.
 *
 * The interface is domain-shaped throughout — `useInvoices()` returns
 * `{ invoices, loading }`, not a `UseQueryResult` — so swapping the cache
 * implementation would not touch a single view.
 */

export { DataProvider } from "./client";

export {
  useAnnexBytes,
  useClients,
  useInvoice,
  useInvoices,
  useProfile,
  useSaveStatus,
  useStorageState,
  useTemplates,
} from "./queries";
export type { StorageState } from "./storage";

export {
  countClientInvoices,
  createClient,
  createInvoice,
  deleteClient,
  deleteInvoice,
  deleteTemplate,
  exportAllJSONL,
  exportInvoiceJSON,
  flushInvoice,
  importBackup,
  nextNumberFor,
  replaceAllData,
  saveClient,
  saveInvoice,
  saveProfile,
  saveTemplate,
  suggestClientAcronym,
  type ExportedFileInfo,
} from "./commands";

export { loadAnnexBytes, stageAnnexBytes } from "./invoiceSaver";
export type { ApplyOptions } from "./applier";
export { downloadAllBytes } from "./download";
