import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { DataProvider } from "./data";
import { UiProvider } from "./ui/Dialogs";
import "./styles.css";

// Dev-only: exposes __seedFixture() for the verification walkthrough. The
// dynamic import behind this constant is dropped from the production build.
if (import.meta.env.DEV) {
  void import("./dev/fixture").then((m) => m.installDevFixture());
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <DataProvider>
      <UiProvider>
        <App />
      </UiProvider>
    </DataProvider>
  </React.StrictMode>,
);
