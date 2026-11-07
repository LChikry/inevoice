/**
 * The app's names in this origin: its database, the engine's lock and its
 * channel, and where a tab keeps its engine worker.
 */
export const DATABASE = "inevoice";
export const ENGINE_LOCK = "inevoice-engine";
export const ENGINE_CHANNEL = "inevoice-engine";

/**
 * Databases earlier builds left (PLAN decision 18: no data is carried over
 * until the first public alpha). The engine deletes them before it opens
 * the library: `"inevoice-next"` (the v3 app while it grew beside v2), and
 * `"inevoice"` when it is still v2's — told by its stores, since a v3
 * database has the asset-bytes store and v2's never did.
 */
export const OLD_DATABASES = ["inevoice-next"] as const;

/** Where this tab keeps its engine worker and client, on the window (a hot reload must not start a second). */
export const ENGINE_HOLDER = "__inevoiceEngine";
