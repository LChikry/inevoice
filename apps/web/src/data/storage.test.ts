import "fake-indexeddb/auto";
import { DexieAdapter } from "@inevoice/storage";
import { expect, it, vi } from "vitest";

/**
 * The app's own storage module, against a browser where another tab of the
 * app is already moving a pre-rename database and a connection that never
 * lets go holds it. This tab gets no "blocked" event of its own — its open of
 * the old database just queues — so only the deadline can tell the user.
 * One case per file: the module opens its database once, on load.
 */
it("shows 'blocked' while the old database's open waits on another tab, then 'ready'", async () => {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("invoice-maker", 10); // as the v1 build left it
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("invoices", { keyPath: "id" });
      db.createObjectStore("clients", { keyPath: "id" }).createIndex("acronym", "acronym");
      db.createObjectStore("templates", { keyPath: "id" });
      db.createObjectStore("kv", { keyPath: "key" }).put({
        key: "profile",
        value: { from: { name: "Me" }, footer: {} },
      });
    };
    req.onsuccess = () => {
      req.result.close();
      resolve();
    };
    req.onerror = () => reject(req.error);
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const holder = await new Promise<IDBDatabase>((resolve) => {
    const req = indexedDB.open("invoice-maker");
    req.onsuccess = () => resolve(req.result);
  });
  const otherTab = new DexieAdapter().open(); // its v1 → v4 upgrade waits on the holder

  const { storage, storageState } = await import("./storage");
  const seen: string[] = [storageState.get().status];
  storageState.subscribe(() => seen.push(storageState.get().status));
  await vi.waitFor(() => expect(storageState.get().status).toBe("blocked"), { timeout: 3000 });

  holder.close();
  await vi.waitFor(() => expect(storageState.get().status).toBe("ready"), { timeout: 3000 });
  await otherTab;
  expect(seen).toEqual(["opening", "blocked", "ready"]);
  expect((await storage.getProfile())?.from.name).toBe("Me");
});
