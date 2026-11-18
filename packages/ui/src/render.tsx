import { RenderClient } from "@inevoice/render";
import { createContext, useContext, type ReactNode } from "react";

/**
 * Where the views get the page renderer. The app supplies a function that
 * starts the render worker; the client is made the first time a page is
 * shown, so the Typst WASM never loads on a screen without pages.
 */
const RenderContext = createContext<(() => Worker) | null>(null);
let client: RenderClient | undefined;

export function RenderProvider({ createWorker, children }: { createWorker: () => Worker; children: ReactNode }) {
  return <RenderContext.Provider value={createWorker}>{children}</RenderContext.Provider>;
}

/** The app's one render client, started on first use. */
export function useRenderClient(): RenderClient {
  const create = useContext(RenderContext);
  if (!create) throw new Error("useRenderClient outside a RenderProvider");
  client ??= new RenderClient(create);
  return client;
}

/** The app's way to start a render worker: for a second client of one's own (the design gallery's previews). */
export function useRenderWorkerFactory(): () => Worker {
  const create = useContext(RenderContext);
  if (!create) throw new Error("useRenderWorkerFactory outside a RenderProvider");
  return create;
}
