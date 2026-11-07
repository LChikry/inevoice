import type { EngineClient } from "@inevoice/engine";
import { reportError } from "@inevoice/ui";
import { useRef, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

/**
 * The offline app's updates (task Q2). The service worker precaches the app;
 * when a new version has been fetched, it waits, and this offers to switch.
 * Nothing reloads a tab on its own:
 *
 * - "Reload" first waits (up to `SETTLE_MS`) for every command this tab sent
 *   to be answered — durable — then covers the page so nothing more is
 *   typed, and activates the new version; this tab then reloads.
 * - Another tab, which the new version now also controls, is not reloaded
 *   under its user (the library's default): it says the app was updated
 *   elsewhere and offers the same "Reload".
 *
 * Production builds only: development has no service worker.
 */
const SETTLE_MS = 10_000;

export function UpdateBanner({ client }: { client: EngineClient }) {
  const initiated = useRef(false);
  const [elsewhere, setElsewhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stuck, setStuck] = useState(false);
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError: (err: unknown) => void reportError(err, "offline app"),
    // The new version took control: this tab asked for it, or another did.
    onNeedReload: () => {
      if (initiated.current) location.reload();
      else setElsewhere(true);
    },
  });

  /** Waits for this tab's commands, then switches (`activate`) or just reloads. */
  const reload = (activate: boolean) => {
    setBusy(true);
    setStuck(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new Error("not settled")), SETTLE_MS);
    });
    void Promise.race([client.settled(), timeout])
      .then(() => {
        clearTimeout(timer);
        initiated.current = true;
        if (activate) return updateServiceWorker(true);
        location.reload();
        return undefined;
      })
      .catch(() => {
        setBusy(false);
        setStuck(true);
      });
  };

  const cover = busy ? <div className="update-cover" aria-busy="true" aria-label="Reloading" /> : null;
  const note = stuck ? (
    <span role="alert">The last change has not been saved yet, so the app did not reload. Try again in a moment.</span>
  ) : null;

  if (needRefresh || elsewhere) {
    return (
      <>
        {cover}
        <div className="update-banner" role="status">
          <span>{elsewhere ? "Inevoice was updated in another tab." : "A new version of Inevoice is ready."}</span>
          {note}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => reload(needRefresh && !elsewhere)}>
            {busy ? "Saving, then reloading…" : "Reload"}
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            disabled={busy}
            onClick={() => {
              setNeedRefresh(false);
              setElsewhere(false);
            }}
          >
            Later
          </button>
        </div>
      </>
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
