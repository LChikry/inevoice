/**
 * The v3 app's names in this origin. Its database is `"inevoice-next"` until
 * task V1 makes the v3 app the app: the v2 app holds `"inevoice"` (README
 * invariant 20).
 */
export const NEXT_DATABASE = "inevoice-next";
export const ENGINE_LOCK = "inevoice-engine-next";
export const ENGINE_CHANNEL = "inevoice-engine-next";

/** Where this tab keeps its engine worker and client, on the window (a hot reload must not start a second). */
export const ENGINE_HOLDER = "__inevoiceNextEngine";
