import { broadcastTransport, EngineClient } from "@inevoice/engine";
import { ENGINE_CHANNEL } from "../names";
import { registerLibrary } from "./registerLibrary";

/**
 * Development only: `__seedRegister(n)` adds `n` generated documents
 * (`registerLibrary`) to the library, after `__seedFixture()`, whose
 * business they belong to. They arrive as one backup through the engine's
 * `importArchive` — the path a restore takes — so the seed writes nothing
 * the engine has not checked.
 */
export async function seedRegister(n = 10_000): Promise<void> {
  const t0 = performance.now();
  const { archive: blob, documents, issued, payments } = await registerLibrary(n);
  const built = performance.now() - t0;
  const client = new EngineClient(broadcastTransport(ENGINE_CHANNEL));
  await new Promise<void>((resolve) => {
    if (client.connected) resolve();
    else {
      const off = client.onConnection((c) => {
        if (c) {
          off();
          resolve();
        }
      });
    }
  });
  try {
    const t1 = performance.now();
    const r = await client.execute({ type: "importArchive", file: blob });
    if (!r.ok) throw new Error(`[seed] import: ${r.error.message}`);
    console.info(
      `[dev] register seed: ${documents} documents (${issued} issued, ${payments} payments) built in ${Math.round(built)} ms, imported in ${Math.round(performance.now() - t1)} ms`,
      r.value,
    );
  } finally {
    client.close();
  }
}
