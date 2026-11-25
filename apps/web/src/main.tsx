import React from "react";
import { createRoot } from "react-dom/client";
import { catchUnhandled, ErrorBoundary, reportError } from "@inevoice/ui";
import { Root } from "./Root";
import "@inevoice/ui/shell.css";
import "./shell.css";

// Development only: __seedFixture() wipes the library and seeds the worked
// example. The import behind this constant is dropped from production builds,
// except a performance build (`pnpm --filter @inevoice/web build:perf`, which
// sets VITE_DEV_TOOLS=1) — timings are taken on production React with the seed.
if (import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === "1") {
  void import("./dev/seed").then((m) => m.installSeed());
}

// What nothing else catches goes to the error sink, from the very start.
catchUnhandled();

// React's own reports go to the error sink with what they are: an error a
// region's boundary caught is shown by that region, not again as a notice
// (nor is React's note that it recovered by rendering again); one no
// boundary caught is a notice.
createRoot(document.getElementById("root")!, {
  // The boundary that caught it has reported it already (ErrorBoundary).
  onCaughtError: () => {},
  onRecoverableError: (error) => void reportError(error, "render (recovered)", { inline: true }),
  onUncaughtError: (error) => void reportError(error, "render"),
}).render(
  <React.StrictMode>
    {/* The last line: nothing renders a white screen (CLAUDE.md). */}
    <ErrorBoundary region="Inevoice" id="app" wayOut={{ label: "Reload the app", go: () => location.reload() }}>
      <Root />
    </ErrorBoundary>
  </React.StrictMode>,
);
