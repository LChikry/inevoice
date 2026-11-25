import React from "react";
import { createRoot } from "react-dom/client";
import { catchUnhandled, ErrorBoundary, reportError } from "@inevoice/ui";
import "@inevoice/ui/shell.css";
import { Root } from "./Root";

// What nothing else catches goes to the error sink, from the very start.
catchUnhandled();

// As the web app's entry: React's reports reach the error sink with what they are.
createRoot(document.getElementById("root")!, {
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
