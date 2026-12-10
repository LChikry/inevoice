import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { itemTitle, launch as launchIn, LIBRARY, LS001, openDrawn } from "./desktop.helpers";

/**
 * The desktop app's evals (PLAN DT1), on what `pnpm build` last built in
 * `apps/desktop/dist`, each run in a profile of its own.
 *
 * The defect they guard, found while building DT1: under the app's content
 * security policy typst.ts's compiler could not start (it builds functions
 * from strings), and every page read "The page could not be drawn" — while
 * every test passed and the web app, which has no such policy, was fine. A
 * stricter policy, or a renamed render worker (its script alone may
 * evaluate strings), brings it back. And issuing, which renders in the
 * utility process (Node): its PDF module looked for a font file the Node
 * bundle does not carry, and no invoice could be issued.
 */

test.skip(process.platform !== "darwin", "the desktop evals launch the macOS Electron binary");

let profile: string;
test.beforeEach(() => {
  profile = realpathSync(mkdtempSync(join(tmpdir(), "inevoice-desktop-eval-")));
});
test.afterEach(() => rmSync(profile, { recursive: true, force: true }));

const launch = (): Promise<{ app: ElectronApplication; page: Page }> => launchIn(profile);

test("opens LS-001 and draws its pages, edits it through the engine, keeps the edit over a restart", async () => {
  let { app, page } = await launch();
  // The library lives in this profile, not in the user's own data folder.
  expect(await app.evaluate(({ app: a }) => a.getPath("userData"))).toBe(profile);
  await page.locator('input[type="file"]').setInputFiles(LIBRARY);
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 30_000 });
  await openDrawn(page, LS001);
  await expect(page.locator(".pv-stage svg").first()).toBeVisible();

  // An edit goes to the engine in the utility process and comes back on the page…
  const title = page.locator('.pv-field[aria-label^="Item: Instrumentation run 02"]').first();
  await title.click();
  // To the end of the title: on macOS that is Cmd+Right (End scrolls).
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type(" (desktop)");
  await page.keyboard.press("Tab");
  await expect.poll(() => itemTitle(page, 1)).toBe("Instrumentation run 02 (desktop)");
  // …and Cmd+Z takes it back (the app's menu has no Undo item to take the key).
  await page.keyboard.press("Meta+z");
  await expect.poll(() => itemTitle(page, 1)).toBe("Instrumentation run 02");
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(() => itemTitle(page, 1)).toBe("Instrumentation run 02 (desktop)");

  // Quitting waits for the engine's writes; the next start finds the edit.
  await app.close();
  ({ app, page } = await launch());
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 30_000 });
  await openDrawn(page, LS001);
  await expect.poll(() => itemTitle(page, 1)).toBe("Instrumentation run 02 (desktop)");
  await app.close();
});

test("issues LS-001: the utility process renders and stores the PDF as sent", async () => {
  const { app, page } = await launch();
  await page.locator('input[type="file"]').setInputFiles(LIBRARY);
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 30_000 });
  await openDrawn(page, LS001);
  await page.getByRole("button", { name: "Issue…", exact: true }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toContainText("KESTREL-26-0001");
  await dialog.getByRole("button", { name: /^Issue/ }).click();
  // Issued: numbered, and the draft's edit controls gone.
  await expect(page.getByText("KESTREL-26-0001").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Delete draft" })).toHaveCount(0);
  // The stored PDF holds the document's 2 pages and the annexes' 3 (read once the app has closed the library).
  await app.close();
  const db = new DatabaseSync(join(profile, "library.sqlite"));
  const row = db
    .prepare("SELECT b.bytes AS bytes FROM issued_records r JOIN asset_bytes b ON b.hash = json_extract(r.value, '$.pdf') WHERE r.id = ?")
    .get(LS001) as { bytes: Uint8Array } | undefined;
  db.close();
  expect(row, "the issued record's PDF").toBeDefined();
  expect((await PDFDocument.load(row!.bytes)).getPageCount()).toBe(5);
});

test("keeps its security baseline in the running app", async () => {
  const { app, page } = await launch();
  await expect(page.locator("body")).not.toBeEmpty();
  // No Node in the page; the preload's one API, with nothing of Electron in it.
  expect(await page.evaluate(() => [typeof (globalThis as { require?: unknown }).require, typeof (globalThis as { process?: unknown }).process])).toEqual(["undefined", "undefined"]);
  expect(await page.evaluate(() => Object.keys((window as unknown as { inevoice: object }).inevoice).sort())).toEqual([
    "connectEngine",
    "library",
    "onEngineFailed",
    "onQuit",
    "platform",
    "versions",
  ]);
  // Served from the app's own protocol with its policy, which the page obeys:
  // a string compiled by the page itself (DevTools' own evaluation is exempt) never runs.
  expect(page.url()).toMatch(/^inevoice:\/\/app\//);
  const csp = await page.evaluate(async () => (await fetch("/index.html")).headers.get("content-security-policy"));
  expect(csp).toContain("default-src 'none'");
  expect(csp).not.toContain("'unsafe-eval'");
  await page.evaluate(() => setTimeout("window.__evaluated = true", 0));
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as unknown as { __evaluated?: boolean }).__evaluated)).toBeUndefined();
  // Nowhere else to go: a link away and a new window are refused.
  expect(await page.evaluate(() => String(window.open("https://example.com/")))).toBe("null");
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "https://example.com/";
    a.id = "away";
    a.textContent = "away";
    document.body.append(a);
  });
  await page.click("#away", { noWaitAfter: true });
  await page.waitForTimeout(500);
  expect(page.url()).toMatch(/^inevoice:\/\/app\//);
  // Every permission refused.
  expect(await page.evaluate(() => Notification.requestPermission())).toBe("denied");
  // Every window: isolated, sandboxed, no Node.
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    const p = (BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }).getLastWebPreferences();
    return { contextIsolation: p["contextIsolation"], sandbox: p["sandbox"], nodeIntegration: p["nodeIntegration"], webSecurity: p["webSecurity"] };
  });
  expect(prefs).toEqual({ contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true });
  await app.close();
});
