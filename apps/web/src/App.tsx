import { useEffect, useRef } from "react";
import { useStorageState } from "./data";
import { EditorPage } from "./editor/EditorPage";
import { HomePage } from "./home/HomePage";
import { ImportDropZone } from "./ImportDropZone";
import { useRoute } from "./router";
import { SettingsPage } from "./settings/SettingsPage";
import { useUi } from "./ui/Dialogs";
import { StorageBlocked, StorageError } from "./ui/StorageError";

export function App() {
  const route = useRoute();
  const storage = useStorageState();
  useFormerDataNotice(storage.status === "ready" && storage.formerKept);

  if (storage.status === "opening") return <div className="loading">Loading…</div>;
  if (storage.status === "blocked") return <StorageBlocked />;
  if (storage.status === "failed") return <StorageError details={storage.details} />;
  return (
    <>
      <Screen route={route} />
      <ImportDropZone />
    </>
  );
}

/**
 * Says so, once per load, when the database under the app's former name
 * holds data that is not in this one — an older build wrote to it after the
 * move, or a build this one cannot read did. It says only what is true and
 * safe: following "export it there, import it here" would re-add every
 * invoice the two share under a fresh id, so that is not suggested — an
 * in-app way out is a follow-up.
 */
function useFormerDataNotice(formerKept: boolean) {
  const ui = useUi();
  const shown = useRef(false);
  useEffect(() => {
    if (!formerKept || shown.current) return;
    shown.current = true;
    void ui.alert({
      title: "An older copy of your data was kept",
      body:
        "This browser also holds data stored under this app's former name, from before it " +
        "was called Inevoice. It was not merged into what you see here, so nothing here could " +
        "be overwritten. It is still in this browser and nothing was deleted; the version of " +
        "the app that saved it can still open it.",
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
