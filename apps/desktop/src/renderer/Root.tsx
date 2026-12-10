import { EngineClient } from "@inevoice/engine";
import { AppShell, armThrow, ComputerContext, EngineProvider, RenderBench, RenderProvider, reportError, StorageError } from "@inevoice/ui";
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
    // A copy that could not be saved in the issued-PDF folder is said where the user is, not only in Settings.
    let saidProblem: string | undefined;
    const offStatus = window.inevoice.library.onStatus((s) => {
      const problem = s.pdfFolder.problem;
      // Not while Settings is open: its "This computer" card says it already.
      const inSettings = location.hash.startsWith("#/settings");
      if (problem !== undefined && problem !== saidProblem && !inSettings) reportError(new Error(problem), "the issued-PDF folder");
      saidProblem = problem;
    });
    const offFailed = window.inevoice.onEngineFailed((message) => {
      reportError(new Error(message), "library", { inline: true });
      setFailure(message);
    });
    return () => {
      offConn();
      offNotice();
      offStatus();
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
  // The library's snapshots and the issued-PDF folder (DT2): Settings, and the error screen's way out.
  let screen;
  if (failure) screen = <StorageError details={failure} />;
  else if (!connected) screen = <div className="loading">Loading…</div>;
  else
    screen = (
      <EngineProvider client={client}>
        <RenderProvider createWorker={createRenderWorker}>
          <AppShell base="#" />
        </RenderProvider>
      </EngineProvider>
    );
  return <ComputerContext.Provider value={window.inevoice.library}>{screen}</ComputerContext.Provider>;
}
