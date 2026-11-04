import { useStorageState } from "./data";
import { EditorPage } from "./editor/EditorPage";
import { HomePage } from "./home/HomePage";
import { ImportDropZone } from "./ImportDropZone";
import { useRoute } from "./router";
import { SettingsPage } from "./settings/SettingsPage";
import { StorageError } from "./ui/StorageError";

export function App() {
  const route = useRoute();
  const storage = useStorageState();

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
      return <HomePage />;
  }
}
