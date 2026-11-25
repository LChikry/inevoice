import { portTransport, type Transport } from "@inevoice/engine";
import { ENGINE_PORT_MESSAGE } from "../shared/bridge";

/**
 * The window's transport to the engine: the port main gave it, straight to
 * the utility process. A restarted engine sends a new port (the preload
 * posts it to this window); the transport moves to it, and the engine's
 * `leader` makes every view resubscribe and resend what was unanswered.
 * What is posted before the first port arrives waits for it.
 */
export function enginePortTransport(onInvalid: (message: unknown, reason: string) => void): Transport {
  let port: MessagePort | undefined;
  const waiting: unknown[] = [];
  const handlers = new Set<(message: unknown) => void>();
  window.addEventListener("message", (e: MessageEvent) => {
    // Only this window's own message (the preload's), never another frame's.
    if (e.source !== window || e.origin !== location.origin) return;
    if ((e.data as { type?: unknown } | null)?.type !== ENGINE_PORT_MESSAGE) return;
    const next = e.ports[0];
    if (!next) return;
    port?.close();
    port = next;
    port.onmessage = (m: MessageEvent) => {
      for (const h of handlers) h(m.data);
    };
    port.start();
    for (const m of waiting.splice(0)) port.postMessage(m);
  });
  return portTransport(
    {
      post: (m) => (port ? port.postMessage(m) : void waiting.push(m)),
      listen: (h) => {
        handlers.add(h);
        return () => void handlers.delete(h);
      },
      close: () => port?.close(),
    },
    { onInvalid },
  );
}
