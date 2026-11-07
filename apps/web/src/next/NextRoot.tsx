import { broadcastTransport, EngineClient } from "@inevoice/engine";
import { AppShell, EngineProvider, RenderBench, RenderProvider } from "@inevoice/ui";
import "@inevoice/ui/next.css";
import "@inevoice/ui/app.css";
import { useEffect, useState } from "react";
import { StorageError } from "../ui/StorageError";
import { ENGINE_CHANNEL, ENGINE_HOLDER } from "./names";

/**
 * The v3 app beside the v2 one (PLAN decision 19), at `#/next` in
 * development builds only. This tab starts its engine worker — which serves
 * only if it wins the engine lock — and talks to whichever engine serves,
 * over the engine channel.
 */
// Kept on the window, not in the module: a hot reload of this module in
// development must not start a second worker and client beside the first.
const KEY = ENGINE_HOLDER;
type Started = { client: EngineClient; worker: Worker };

function start(): Started {
  const holder = window as unknown as Record<string, Started | undefined>;
  holder[KEY] ??= {
    worker: new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module", name: "inevoice-engine" }),
    client: new EngineClient(broadcastTransport(ENGINE_CHANNEL), {
      onInvalid: (m, reason) => console.error("[engine client] dropped an invalid message", reason, m),
    }),
  };
  // The engine forgets this view's history and subscriptions when it goes.
  const { client } = holder[KEY];
  window.addEventListener("pagehide", () => client.close(), { once: true });
  return holder[KEY];
}

export function NextRoot() {
  const { client } = start();
  const [connected, setConnected] = useState(client.connected);
  const [failure, setFailure] = useState<string | undefined>();
  useEffect(() => {
    const offConn = client.onConnection(setConnected);
    // The engine may have answered between the first render and this effect.
    setConnected(client.connected);
    // Development: a `__seedFixture()` that wiped the library and reloaded.
    if (import.meta.env.DEV) {
      void import("./seed").then((m) => (m.seedPending() ? m.finishSeed() : undefined)).catch((err: unknown) => console.error(err));
    }
    const offNotice = client.onNotice((n) => {
      if (n.level === "error") setFailure(n.message);
      else console.info("[engine]", n.message);
    });
    return () => {
      offConn();
      offNotice();
    };
  }, [client]);

  const createRenderWorker = () =>
    new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module", name: "inevoice-render" });
  if (location.hash.startsWith("#/next/bench")) {
    return (
      <RenderProvider createWorker={createRenderWorker}>
        <RenderBench />
      </RenderProvider>
    );
  }
  if (failure) return <StorageError details={failure} />;
  if (!connected) return <div className="loading">Loading…</div>;
  return (
    <EngineProvider client={client}>
      <RenderProvider createWorker={createRenderWorker}>
        <AppShell base="#/next" />
      </RenderProvider>
    </EngineProvider>
  );
}
