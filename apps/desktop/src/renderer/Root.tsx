import { EngineClient } from "@inevoice/engine";
import { AppShell, armThrow, EngineProvider, RenderBench, RenderProvider, reportError, StorageError } from "@inevoice/ui";
import "@inevoice/ui/page.css";
import "@inevoice/ui/app.css";
import { useEffect, useState } from "react";
import { enginePortTransport } from "./transport";

/**
 * The desktop app: the same `packages/ui` as the web, its engine in the
 * utility process. The window's one client talks to it over the port main
 * gives this window (`enginePortTransport`); the page renderer is a worker
 * in this window, as on the web.
 */
const transport = enginePortTransport((m, reason) => console.error("[engine client] dropped an invalid message", reason, m));
const client = new EngineClient(transport, {
  onInvalid: (m, reason) => console.error("[engine client] dropped an invalid message", reason, m),
});
window.inevoice.connectEngine();
// Quitting waits for this window's commands to be answered (each answer is durable).
window.inevoice.onQuit(() => Promise.race([client.settled(), new Promise<void>((r) => setTimeout(r, 2500))]));
window.addEventListener("pagehide", () => client.close(), { once: true });

if (__DEV_TOOLS__) {
  (globalThis as unknown as { __throwIn?: (region: string) => void }).__throwIn = armThrow;
  void import("./dev/seed").then((m) => m.installSeed(transport));
}

const createRenderWorker = () => new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module", name: "inevoice-render" });

export function Root() {
  const [connected, setConnected] = useState(client.connected);
  const [failure, setFailure] = useState<string | undefined>();
  useEffect(() => {
    const offConn = client.onConnection(setConnected);
    setConnected(client.connected);
    const offNotice = client.onNotice((n) => {
      if (n.level === "error") {
        reportError(new Error(n.message), "library", { inline: true });
        setFailure(n.message);
      } else console.info("[engine]", n.message);
    });
    const offFailed = window.inevoice.onEngineFailed((message) => {
      reportError(new Error(message), "library", { inline: true });
      setFailure(message);
    });
    return () => {
      offConn();
      offNotice();
      offFailed();
    };
  }, []);

  if (__DEV_TOOLS__ && location.hash.startsWith("#/bench")) {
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
        <AppShell base="#" />
      </RenderProvider>
    </EngineProvider>
  );
}
