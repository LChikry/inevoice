import { broadcastTransport, EngineClient } from "@inevoice/engine";
import { AppShell, armThrow, EngineProvider, RenderBench, RenderProvider, reportError, StorageError } from "@inevoice/ui";
import "@inevoice/ui/page.css";
import "@inevoice/ui/app.css";
import { useEffect, useState } from "react";
import { ENGINE_CHANNEL, ENGINE_HOLDER } from "./names";
import { UpdateBanner } from "./UpdateBanner";

/**
 * The app. This tab starts its engine worker — which serves only if it wins
 * the engine lock — and talks to whichever engine serves, over the engine
 * channel (PLAN decision 22).
 */
// Kept on the window, not in the module: a hot reload of this module in
// development must not start a second worker and client beside the first.
const KEY = ENGINE_HOLDER;
type Started = { client: EngineClient; worker: Worker };

function start(): Started {
  const holder = window as unknown as Record<string, Started | undefined>;
  holder[KEY] ??= {
    worker: new Worker(new URL("./workers/engine.worker.ts", import.meta.url), { type: "module", name: "inevoice-engine" }),
    client: new EngineClient(broadcastTransport(ENGINE_CHANNEL), {
      onInvalid: (m, reason) => console.error("[engine client] dropped an invalid message", reason, m),
    }),
  };
  // The engine forgets this view's history and subscriptions when it goes.
  const { client } = holder[KEY];
  window.addEventListener("pagehide", () => client.close(), { once: true });
  return holder[KEY];
}

// Development only: `__throwIn("page")` makes a region throw, to see its fallback.
if (import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === "1") {
  (globalThis as unknown as { __throwIn?: (region: string) => void }).__throwIn = armThrow;
}

export function Root() {
  const { client } = start();
  const [connected, setConnected] = useState(client.connected);
  const [failure, setFailure] = useState<string | undefined>();
  useEffect(() => {
    const offConn = client.onConnection(setConnected);
    // The engine may have answered between the first render and this effect.
    setConnected(client.connected);
    // Development: a `__seedFixture()` that wiped the library and reloaded.
    if (import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === "1") {
      void import("./dev/seed").then((m) => m.resumeSeed()).catch((err: unknown) => console.error(err));
    }
    const offNotice = client.onNotice((n) => {
      if (n.level === "error") {
        reportError(new Error(n.message), "library", { inline: true });
        setFailure(n.message);
      } else console.info("[engine]", n.message);
    });
    return () => {
      offConn();
      offNotice();
    };
  }, [client]);

  const createRenderWorker = () =>
    new Worker(new URL("./workers/render.worker.ts", import.meta.url), { type: "module", name: "inevoice-render" });
  if ((import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === "1") && location.hash.startsWith("#/bench")) {
    return (
      <RenderProvider createWorker={createRenderWorker}>
        <RenderBench />
      </RenderProvider>
    );
  }
  if (failure) return <StorageError details={failure} hint="closing any other Inevoice tabs first can help" />;
  if (!connected) return <div className="loading">Loading…</div>;
  return (
    <EngineProvider client={client}>
      <RenderProvider createWorker={createRenderWorker}>
        <AppShell base="#" />
        {import.meta.env.PROD ? <UpdateBanner client={client} /> : null}
      </RenderProvider>
    </EngineProvider>
  );
}
