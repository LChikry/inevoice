import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The theme editor's budget (DS1, CLAUDE.md: an edit reaches the rendered
 * page in ≤ 100 ms p95): each kind of control changed on LS-001 through
 * the real UI — clicks and keys — timed from the input's own timestamp to
 * just past the paint after the page's SVG changes. Measured, not
 * asserted (`pnpm perf`), plain and at 4× CPU throttling; written to
 * `evals/.perf/`.
 */

const LIBRARY = fileURLToPath(new URL("./.fixtures/library.zip", import.meta.url));
const OUT = fileURLToPath(new URL("./.perf/", import.meta.url));

type Stats = { n: number; median: number; p95: number; max: number };
const stats = (xs: number[]): Stats => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? NaN;
  return { n: s.length, median: Math.round(at(0.5)), p95: Math.round(at(0.95)), max: Math.round(s[s.length - 1] ?? NaN) };
};

/** From each trusted pointer or key press to just past the paint after the page's SVG next changes. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __lat: number[]; __pending: number | undefined };
    w.__lat = [];
    w.__pending = undefined;
    for (const k of ["pointerdown", "keydown"]) {
      addEventListener(k, (e) => {
        if (e.isTrusted && w.__pending === undefined) w.__pending = e.timeStamp;
      }, { capture: true });
    }
    new MutationObserver(() => {
      const t0 = w.__pending;
      if (t0 === undefined) return;
      w.__pending = undefined;
      requestAnimationFrame(() => {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => w.__lat.push(performance.now() - t0);
        ch.port2.postMessage(0);
      });
    }).observe(document.querySelector(".pv-stage")!, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

/** Each latency so far, and a wait until `count` have come (or 5 s pass: a change that drew nothing). */
async function settle(page: Page, count: number): Promise<void> {
  await page.waitForFunction((n) => (window as unknown as { __lat: number[] }).__lat.length >= n, count, { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(150);
}

test("the theme editor: each control's change on the page, plain and at 4× CPU", async ({ page }) => {
  test.setTimeout(10 * 60_000);
  mkdirSync(OUT, { recursive: true });
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(LIBRARY);
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 60_000 });
  await page.goto("/#/doc/doc-ls-001");
  await expect(page.locator(".pv-field").first()).toBeAttached({ timeout: 60_000 });
  await page.getByRole("tab", { name: "Design" }).click();
  await watch(page);
  const cdp = await page.context().newCDPSession(page);
  const results: Record<string, Record<string, Stats>> = {};

  for (const rate of [1, 4]) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    const lat: Record<string, number[]> = {};
    const take = async (name: string) => {
      lat[name] = await page.evaluate(() => (window as unknown as { __lat: number[] }).__lat.splice(0));
    };
    // Accent: ten swatches in turn.
    const swatches = page.locator(".swatch:not(.swatch-custom)");
    for (let i = 1; i <= 10; i++) {
      await swatches.nth(i % 10).click();
      await settle(page, i);
    }
    await take("accent");
    // Fonts: every pairing, twice.
    const pairings = page.locator(".pairing");
    for (let i = 1; i <= 12; i++) {
      await pairings.nth(i % 6).click();
      await settle(page, i);
    }
    await take("pairing");
    const tones = page.locator(".tone");
    for (let i = 1; i <= 8; i++) {
      await tones.nth(i % 4).click();
      await settle(page, i);
    }
    await take("tone");
    // Spacing: the slider moved a step at a time by the keyboard.
    const range = page.locator('.design-panel input[type="range"]');
    await range.focus();
    for (let i = 1; i <= 10; i++) {
      await page.keyboard.press(i <= 5 ? "ArrowLeft" : "ArrowRight");
      await settle(page, i);
    }
    await take("density");
    // From Normal (the second): Wide, Narrow, Normal… — every click a change.
    // A click on the preset already chosen draws nothing, and would be timed
    // to the next change (the first run did: 1.95 s).
    const margins = page.locator(".segment");
    for (let i = 1; i <= 9; i++) {
      await margins.nth((i + 1) % 3).click();
      await settle(page, i);
    }
    await take("margins");
    results[`${rate}x`] = Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, stats(v)]));
    console.log(`${rate}× CPU`, JSON.stringify(results[`${rate}x`]));
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  writeFileSync(`${OUT}/design-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, JSON.stringify(results, null, 2));
});
