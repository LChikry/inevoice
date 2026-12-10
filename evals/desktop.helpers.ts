import { _electron, expect, type ElectronApplication, type Page } from "@playwright/test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** What the desktop evals share: the built app, launched in a profile of the test's own. */

export const APP = fileURLToPath(new URL("../apps/desktop/", import.meta.url));
export const ELECTRON = join(APP, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
export const LIBRARY = fileURLToPath(new URL("./.fixtures/library.zip", import.meta.url));
export const LS001 = "doc-ls-001";

export async function launch(profile: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await _electron.launch({ executablePath: ELECTRON, args: [APP, `--user-data-dir=${profile}`], cwd: APP });
  const page = await app.firstWindow();
  return { app, page };
}

/** Restores the evals' fixture library through the first-run screen's "Restore from a backup…". */
export async function restoreFixture(page: Page): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles(LIBRARY);
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 30_000 });
}

/** The Page view of `doc`, its pages drawn — or the reason they were not. */
export async function openDrawn(page: Page, doc: string): Promise<void> {
  await page.evaluate((id) => (location.hash = `#/doc/${id}`), doc);
  const failed = page.getByText("could not be drawn");
  await expect(page.locator(".pv-field").first().or(failed)).toBeAttached({ timeout: 30_000 });
  expect(await failed.allTextContents(), "the page's error instead of its pages").toEqual([]);
}

/** The `nth` line's title, as its field box on the page announces it (`Item: …`). */
export function itemTitle(page: Page, nth: number): Promise<string> {
  return page.evaluate((i) => {
    const box = [...document.querySelectorAll(".pv-field")].filter((e) => e.getAttribute("aria-label")?.startsWith("Item: "))[i];
    return box?.getAttribute("aria-label")?.slice("Item: ".length) ?? "";
  }, nth);
}
