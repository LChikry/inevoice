import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { itemTitle, launch, LS001, openDrawn, restoreFixture } from "./desktop.helpers";

/**
 * The desktop library's safety (PLAN DT2), on the built app: what the user
 * typed survives the app being killed, and restoring a snapshot never
 * loses an invoice issued since. Both are lost data if they regress — the
 * first by any write path that holds a change back (a debounce, a batch
 * written later, a weaker `synchronous`), the second by a restore that
 * only swaps the file.
 */

test.skip(process.platform !== "darwin", "the desktop evals launch the macOS Electron binary");

let profile: string;
test.beforeEach(() => {
  profile = realpathSync(mkdtempSync(join(tmpdir(), "inevoice-desktop-library-eval-")));
});
test.afterEach(() => rmSync(profile, { recursive: true, force: true }));

/** Every process of the app — main, the utility process, the window's — killed at once, as a crash or a force quit does. */
async function killAll(app: ElectronApplication): Promise<void> {
  const pids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.pid));
  const main = app.process().pid!;
  for (const pid of new Set([...pids, main])) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
  await expect.poll(() => [...new Set([...pids, main])].filter(alive)).toEqual([]);
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function integrity(file: string): string {
  const db = new DatabaseSync(file);
  const r = db.prepare("PRAGMA integrity_check").get()?.["integrity_check"];
  db.close();
  return String(r);
}

/** LS-001's second line's title field, its caret at the end. */
async function editSecondTitle(page: Page): Promise<void> {
  await page.locator('.pv-field[aria-label^="Item: Instrumentation run 02"]').first().click();
  await page.keyboard.press("Meta+ArrowRight");
}

test("killed while typing: the library is whole, and holds what was typed a second before", async () => {
  test.setTimeout(150_000);
  let { app, page } = await launch(profile);
  await restoreFixture(page);
  let expected = "Instrumentation run 02";
  for (const round of ["one", "two", "three"]) {
    await openDrawn(page, LS001);
    await expect.poll(() => itemTitle(page, 1)).toBe(expected);
    await editSecondTitle(page);
    // Typed, and left on screen for over a second: it must survive.
    await page.keyboard.type(` ${round}`, { delay: 30 });
    expected += ` ${round}`;
    await page.waitForTimeout(1200);
    // Typing on when the app dies: these may or may not survive, but the library must be whole.
    const typing = page.keyboard.type(" xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", { delay: 15 }).catch(() => undefined);
    await page.waitForTimeout(120 + Math.floor(Math.random() * 200));
    await killAll(app);
    await typing;

    expect(integrity(join(profile, "library.sqlite")), "the library after the kill").toBe("ok");
    ({ app, page } = await launch(profile));
    await expect(page.getByRole("table").first()).toBeVisible({ timeout: 30_000 });
    await openDrawn(page, LS001);
    const title = await itemTitle(page, 1);
    // What was typed before the pause is there; of what came after, a beginning at most.
    expect(title.startsWith(expected), `"${title}" holds "${expected}"`).toBe(true);
    expect(/^( x*)?$/.test(title.slice(expected.length)), `"${title}" after "${expected}"`).toBe(true);
    expected = title;
  }
  await app.close();
  expect(integrity(join(profile, "library.sqlite"))).toBe("ok");
});

test("restoring a snapshot goes back, and keeps the invoices issued since", async () => {
  test.setTimeout(150_000);
  let { app, page } = await launch(profile);
  await restoreFixture(page);

  // A snapshot, from Settings › This computer.
  await page.evaluate(() => (location.hash = "#/settings"));
  const card = page.getByRole("region", { name: "This computer" });
  await card.getByRole("button", { name: "Take a snapshot now" }).click();
  const rows = card.getByRole("list", { name: "Snapshots, newest first" }).getByRole("listitem");
  await expect(rows.filter({ hasText: "Taken by you" })).toHaveCount(1, { timeout: 15_000 });

  // After it: a draft edited, and LS-001 issued.
  await openDrawn(page, LS001);
  await editSecondTitle(page);
  await page.keyboard.type(" (after the snapshot)");
  await page.keyboard.press("Tab");
  await expect.poll(() => itemTitle(page, 1)).toBe("Instrumentation run 02 (after the snapshot)");
  await page.getByRole("button", { name: "Issue…", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("KESTREL-26-0001");
  await dialog.getByRole("button", { name: /^Issue/ }).click();
  await expect(page.getByText("KESTREL-26-0001").first()).toBeVisible({ timeout: 30_000 });
  await openDrawn(page, "doc-300-lines");
  await page.locator('.pv-field[aria-label^="Item: "]').first().click();
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type(" (gone after restoring)");
  await page.keyboard.press("Tab");
  await expect.poll(() => itemTitle(page, 0)).toMatch(/\(gone after restoring\)$/);

  // Restored: asked once, then every window reloads on the restored library.
  await page.evaluate(() => (location.hash = "#/settings"));
  const ours = card.getByRole("listitem").filter({ hasText: "Taken by you" });
  await ours.getByRole("button", { name: /^Restore the snapshot of/ }).click();
  await expect(ours).toContainText("Invoices issued since are kept");
  let reloaded = page.waitForEvent("load");
  await ours.getByRole("button", { name: "Restore", exact: true }).click();
  await reloaded;
  const notice = page.getByRole("region", { name: "Library restored" });
  await expect(notice).toContainText("1 document issued since was kept", { timeout: 30_000 });

  // Gone back: the draft edited after the snapshot is as it was then…
  await openDrawn(page, "doc-300-lines");
  expect(await itemTitle(page, 0)).not.toMatch(/gone after restoring/);
  // …and LS-001 is issued, as it was sent, its number taken (an issued page has no field to edit: its heading and pages).
  await page.evaluate((id) => (location.hash = `#/doc/${id}`), LS001);
  await expect(page.getByRole("heading", { name: "Invoice KESTREL-26-0001" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".pv-stage svg").first()).toBeVisible({ timeout: 30_000 });
  expect(await page.getByText("could not be drawn").count()).toBe(0);

  // Undone: the library as it was before the restore comes back, the draft's edit with it.
  await page.evaluate(() => (location.hash = "#/settings"));
  reloaded = page.waitForEvent("load");
  await notice.getByRole("button", { name: "Undo restore" }).click();
  await reloaded;
  await openDrawn(page, "doc-300-lines");
  await expect.poll(() => itemTitle(page, 0)).toMatch(/\(gone after restoring\)$/);
  await app.close();

  const db = new DatabaseSync(join(profile, "library.sqlite"));
  const value = String(db.prepare("SELECT value FROM documents WHERE id = ?").get(LS001)?.["value"]);
  expect(value).toContain("Instrumentation run 02 (after the snapshot)");
  const issued = db.prepare("SELECT number FROM documents WHERE id = ?").get(LS001)?.["number"];
  const record = db.prepare("SELECT count(*) AS n FROM issued_records r JOIN asset_bytes b ON b.hash = json_extract(r.value, '$.pdf') WHERE r.id = ?").get(LS001)?.["n"];
  db.close();
  expect(issued).toBe("KESTREL-26-0001");
  expect(record, "the issued record and its PDF as sent").toBe(1);
  // Each library a restore replaced is kept, whole, one file each.
  const folder = readdirSync(join(profile, "Snapshots"));
  const before = folder.filter((f) => f.startsWith("before-restore-"));
  expect(before).toHaveLength(2);
  for (const f of before) expect(integrity(join(profile, "Snapshots", f))).toBe("ok");
  expect(folder.filter((f) => /-(wal|shm)$/.test(f))).toEqual([]);
  expect(existsSync(join(profile, "library.sqlite-wal"))).toBe(false);
});
