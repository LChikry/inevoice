import React from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./Root";
import "./shell.css";

// Development only: __seedFixture() wipes the library and seeds the worked
// example. The import behind this constant is dropped from production builds.
if (import.meta.env.DEV) {
  void import("./dev/seed").then((m) => m.installSeed());
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
