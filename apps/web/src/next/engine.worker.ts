/// <reference lib="webworker" />
import { broadcastTransport, Engine, serveAsLeader } from "@inevoice/engine";
import { IndexedDbStorage } from "@inevoice/storage/v3";
import { ENGINE_CHANNEL, ENGINE_LOCK, NEXT_DATABASE } from "./names";

/**
 * The engine's worker. Every tab starts one; each waits for the engine lock,
 * and only its holder opens the library and serves — one engine per origin.
 * When that tab closes, the lock passes to the next worker in line, which
 * opens the library and announces itself; the views resubscribe.
 */
const scope = self as unknown as DedicatedWorkerGlobalScope;
const name = `w${crypto.getRandomValues(new Uint32Array(2)).join("")}`.slice(0, 40);

void serveAsLeader({
  locks: scope.navigator.locks as never,
  lockName: ENGINE_LOCK,
  transport: broadcastTransport(ENGINE_CHANNEL),
  name,
  start: () => Engine.open({ storage: new IndexedDbStorage(NEXT_DATABASE), appVersion: __APP_VERSION__ }),
  onInvalid: (message, reason) => console.error("[engine] dropped an invalid message", reason, message),
  onError: (err) => console.error("[engine] could not start", err),
});
