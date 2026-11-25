import { FIXTURE_IDS } from "@inevoice/document";
import { broadcastTransport, EngineClient } from "@inevoice/engine";
import { seedWorkedExample } from "@inevoice/ui/dev";
import { ENGINE_CHANNEL, ENGINE_HOLDER, DATABASE } from "../names";

/**
 * Development only: `__seedFixture()` in the console wipes the library and
 * seeds the worked example (`seedWorkedExample`, shared with the desktop
 * app): the business, two clients, LS-001 and a 300-line draft for the
 * performance checks.
 *
 * The wipe deletes the database
 * outright: this tab's engine worker is stopped first (its lock passes on),
 * the database is deleted, and the page reloads; the reloaded page sees the
 * flag below and sends the commands to the fresh engine.
 */

/**
 * The seed's progress across the reload: "wiped" (send the commands), then
 * "sending:<n>" while they go. A page that loads mid-send was reloaded under
 * the seed (a development server reloads when it re-optimises its
 * dependencies): it wipes and starts again, three times at most.
 */
const FLAG = "inevoice-seed";

/** Starts the wipe; the reload finishes it (`finishSeed`). */
export async function seedNext(): Promise<void> {
  const holder = window as unknown as Record<string, { client: EngineClient; worker: Worker } | undefined>;
  const started = holder[ENGINE_HOLDER];
  if (started) {
    started.client.close();
    started.worker.terminate();
    delete holder[ENGINE_HOLDER];
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DATABASE);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("Could not delete the database"));
    req.onblocked = () => reject(new Error("Another Inevoice tab holds the library: close it, then run __seedFixture() again"));
  });
  if (!sessionStorage.getItem(FLAG)?.startsWith("sending")) sessionStorage.setItem(FLAG, "wiped");
  else sessionStorage.setItem(FLAG, sessionStorage.getItem(FLAG)!.replace(/^sending/, "wiped"));
  location.hash = `#/doc/${FIXTURE_IDS.ls001}`;
  location.reload();
}

/** After a reload: finishes a seed that was started, or starts again one that was cut short. */
let resumed = false;
export async function resumeSeed(): Promise<void> {
  // Once per page: a development build runs the effect that calls this twice.
  if (resumed) return;
  resumed = true;
  let flag: string | null;
  try {
    flag = sessionStorage.getItem(FLAG);
  } catch {
    return;
  }
  if (!flag) return;
  const tries = Number(/:(\d+)$/.exec(flag)?.[1] ?? 0);
  if (flag.startsWith("wiped")) return finishSeed(tries);
  // Cut short while sending: wipe again, unless that keeps happening.
  if (tries >= 3) {
    sessionStorage.removeItem(FLAG);
    throw new Error("[seed] the page reloaded under the seed three times; run __seedFixture() again");
  }
  return seedNext();
}

/**
 * Sends the seed's commands. A client of its own, closed at the end, so
 * the seeding is not in the view's undo history.
 */
async function finishSeed(tries: number): Promise<void> {
  sessionStorage.setItem(FLAG, `sending:${tries + 1}`);
  const client = new EngineClient(broadcastTransport(ENGINE_CHANNEL));
  try {
    await seedWorkedExample(client);
    sessionStorage.removeItem(FLAG);
    console.info("[dev] seeded: LS-001 and a 300-line draft");
  } catch (err) {
    sessionStorage.removeItem(FLAG);
    throw err;
  } finally {
    client.close();
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __seedFixture: (() => Promise<void>) | undefined;
  // eslint-disable-next-line no-var
  var __seedRegister: ((n?: number) => Promise<void>) | undefined;
}

/** Puts `__seedFixture()` on the window (development only). */
export function installSeed(): void {
  globalThis.__seedFixture = seedNext;
  // Loaded on first use: it carries the archive writer and the issuing rules.
  globalThis.__seedRegister = (n) => import("./registerSeed").then((m) => m.seedRegister(n));
  console.info("[dev] run __seedFixture() to wipe the library and seed the worked example; then __seedRegister(10000) adds 10,000 documents for the register");
}
