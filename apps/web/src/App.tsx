import { lazy, Suspense } from "react";
import { useStorageState } from "./data";
import { EditorPage } from "./editor/EditorPage";
import { HomePage } from "./home/HomePage";
import { ImportDropZone } from "./ImportDropZone";
import { useRoute } from "./router";
import { SettingsPage } from "./settings/SettingsPage";
import { StorageError } from "./ui/StorageError";

// The v3 app (decision 19), in development builds only: the constant folds
// to false in production and the import goes with it.
const NextRoot = import.meta.env.DEV
  ? lazy(() => import("./next/NextRoot").then((m) => ({ default: m.NextRoot })))
  : undefined;

export function App() {
  const route = useRoute();
  const storage = useStorageState();

  if (route.name === "next" && NextRoot) {
    return (
      <Suspense fallback={<div className="loading">Loading…</div>}>
        <NextRoot />
      </Suspense>
    );
  }

  if (storage.status === "opening") return <div className="loading">Loading…</div>;
  if (storage.status === "failed") return <StorageError details={storage.details} />;
  return (
    <>
      <Screen route={route} />
      <ImportDropZone />
    </>
  );
}

function Screen({ route }: { route: ReturnType<typeof useRoute> }) {
  switch (route.name) {
    case "editor":
      return <EditorPage key={route.invoiceId} invoiceId={route.invoiceId} />;
    case "settings":
      return <SettingsPage />;
    case "home":
    case "next":
      return <HomePage />;
  }
}
