import type { EngineClient } from "@inevoice/engine";
import { reportError } from "@inevoice/ui";
import { useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

/**
 * The offline app's updates (task Q2). The service worker precaches the app;
 * when a new version has been fetched, it waits, and this offers to switch.
 * Nothing reloads on its own: "Reload" first waits for every command sent to
 * be answered (durable), then activates the new version, which reloads the
 * page. Production builds only: development has no service worker.
 */
export function UpdateBanner({ client }: { client: EngineClient }) {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError: (err: unknown) => void reportError(err, "offline app"),
  });
  const [busy, setBusy] = useState(false);

  if (needRefresh) {
    return (
      <div className="update-banner" role="status">
        <span>A new version of Inevoice is ready.</span>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void client
              .settled()
              .then(() => updateServiceWorker(true))
              .catch((err: unknown) => {
                setBusy(false);
                reportError(err, "update");
              });
          }}
        >
          {busy ? "Saving, then reloading…" : "Reload"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => setNeedRefresh(false)}>
          Later
        </button>
      </div>
    );
  }
  if (offlineReady) {
    return (
      <div className="update-banner" role="status">
        <span>Inevoice now works offline on this device.</span>
        <button type="button" className="btn btn-quiet" onClick={() => setOfflineReady(false)}>
          OK
        </button>
      </div>
    );
  }
  return null;
}
