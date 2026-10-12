// react-pdf's browser build references `window`, which doesn't exist in a
// Web Worker. Must be imported before anything that pulls in @react-pdf.
(globalThis as { window?: unknown }).window ??= globalThis;

export {};
