import { FIXTURE_IDS } from "@inevoice/document";
import { EngineClient, type Transport } from "@inevoice/engine";
import { seedWorkedExample } from "@inevoice/ui/dev";

/**
 * Development tools builds only: `__seedFixture()` (or Developer › Seed the
 * worked example) wipes the library and seeds the worked example. Main
 * stops the engine, deletes the library file and starts a fresh engine;
 * the page reloads, and the reloaded page sends the seed's commands
 * through a client of its own (so they are in no view's undo history).
 */
const FLAG = "inevoice-seed";

export function installSeed(transport: Transport): void {
  globalThis.__seedFixture = async () => {
    const dev = window.inevoice.dev;
    if (!dev) throw new Error("Not a development tools build");
    await dev.resetLibrary();
    sessionStorage.setItem(FLAG, "wiped");
    location.hash = `#/doc/${FIXTURE_IDS.ls001}`;
    location.reload();
  };
  if (sessionStorage.getItem(FLAG) !== "wiped") {
    console.info("[dev] run __seedFixture() (Developer › Seed the worked example) to wipe the library and seed the worked example");
    return;
  }
  sessionStorage.removeItem(FLAG);
  const client = new EngineClient(transport);
  void seedWorkedExample(client)
    .then(() => console.info("[dev] seeded: LS-001 and a 300-line draft"))
    .catch((err: unknown) => console.error(err))
    .finally(() => client.close());
}

declare global {
  // eslint-disable-next-line no-var
  var __seedFixture: (() => Promise<void>) | undefined;
}
