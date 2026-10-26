import { useEffect, useRef } from "react";
import { useStorageState } from "./data";
import { EditorPage } from "./editor/EditorPage";
import { HomePage } from "./home/HomePage";
import { ImportDropZone } from "./ImportDropZone";
import { useRoute } from "./router";
import { SettingsPage } from "./settings/SettingsPage";
import { useUi } from "./ui/Dialogs";
import { StorageError } from "./ui/StorageError";

export function App() {
  const route = useRoute();
  const storage = useStorageState();
  useFormerDataNotice(storage.status === "ready" && storage.formerKept);

  if (storage.status === "opening") return <div className="loading">Loading…</div>;
  if (storage.status === "failed") return <StorageError details={storage.details} />;
  return (
    <>
      <Screen route={route} />
      <ImportDropZone />
    </>
  );
}

/**
 * Says so, once per load, when an older build's database holds data that was
 * never moved into this one — it is kept, not shown, and only the user can
 * bring it in.
 */
function useFormerDataNotice(formerKept: boolean) {
  const ui = useUi();
  const shown = useRef(false);
  useEffect(() => {
    if (!formerKept || shown.current) return;
    shown.current = true;
    void ui.alert({
      title: "Older data was left untouched",
      body:
        "This browser also holds data saved by a version of this app from before it was " +
        "called Inevoice, and it is not in your invoices here. Nothing of it was changed or " +
        "deleted. To bring it in, open that version, use Export all, and import the file here.",
    });
  }, [formerKept, ui]);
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
