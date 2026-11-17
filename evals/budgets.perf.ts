import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Measured, not asserted: each number is written to `evals/.perf/` and
 * printed. Times are from the input's own timestamp to the frame that
 * shows its result (a commit seen by a MutationObserver, then the next
 * animation frame and the task after it — just past the paint), so they
 * are what the user waits, not what a function costs.
 */

const LIBRARY = fileURLToPath(new URL("./.fixtures/perf.zip", import.meta.url));
const OUT = fileURLToPath(new URL("./.perf/", import.meta.url));
const RATES = [1, 4] as const;

type Stats = { n: number; median: number; p95: number; max: number };
const stats = (xs: number[]): Stats => {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? NaN;
  return { n: s.length, median: Math.round(at(0.5)), p95: Math.round(at(0.95)), max: Math.round(s[s.length - 1] ?? NaN) };
};

/**
 * In the page: from each input of `types` (trusted, or any `change`) to just
 * past the paint after `target` next changes — counting only changes inside
 * an element matching `within`, when given (the page's SVG, not the input).
 */
async function watch(page: Page, target: string, types: string[], within = "", changes = ""): Promise<void> {
  await page.evaluate(
    ([sel, kinds, inside, changed]) => {
      // `changes`: only a change of this element's text counts — a keystroke
      // that leaves the result as it was shows nothing new, and must not be
      // timed to whatever changes next (the first harness run did: 330 ms).
      let text = changed ? document.querySelector(changed as string)?.textContent : undefined;
      const w = window as unknown as { __lat: number[]; __pending: number | undefined };
      w.__lat = [];
      w.__pending = undefined;
      for (const k of kinds as string[]) {
        addEventListener(k, (e) => {
          if ((e.isTrusted || e.type === "change") && w.__pending === undefined) w.__pending = e.timeStamp;
        }, { capture: true });
      }
      new MutationObserver((records) => {
        if (inside && !records.some((m) => (m.target as Element).closest?.(inside as string) || m.target.parentElement?.closest(inside as string))) return;
        if (changed) {
          const now = document.querySelector(changed as string)?.textContent;
          if (now === text) return;
          text = now;
        }
        const t0 = w.__pending;
        if (t0 === undefined) return;
        w.__pending = undefined;
        requestAnimationFrame(() => {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => w.__lat.push(performance.now() - t0);
          ch.port2.postMessage(0);
        });
      }).observe(document.querySelector(sel as string)!, { subtree: true, childList: true, attributes: true, characterData: true });
    },
    [target, types, within, changes] as const,
  );
}
const taken = (page: Page) => page.evaluate(() => (window as unknown as { __lat: number[] }).__lat.splice(0));

async function restore(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(LIBRARY);
  await expect(page.locator(".reg-table")).toBeVisible({ timeout: 10 * 60_000 });
}

test("the budgets, plain and at 4× CPU throttling", async ({ page }) => {
  const results: Record<string, unknown> = {};
  mkdirSync(OUT, { recursive: true });
  const file = `${OUT}/budgets-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  /** Written after every section: a run that fails keeps what it measured. */
  const save = () => writeFileSync(file, JSON.stringify(results, null, 2));
  const t0 = Date.now();
  await restore(page);
  results.restoreSeconds = Math.round((Date.now() - t0) / 1000);
  save();
  const cdp: CDPSession = await page.context().newCDPSession(page);

  for (const rate of RATES) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    const r: Record<string, unknown> = {};

    // ---- The register at 10,000 documents (SV3: open ≤ 1.5 s, filter ≤ 100 ms).
    const opens: number[] = [];
    for (let i = 0; i < 3; i++) {
      await page.goto("/#/");
      await page.reload();
      await expect(page.locator(".reg-table tbody tr").first()).toBeVisible({ timeout: 60_000 });
      const painted = await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            new PerformanceObserver((l) => {
              const e = l.getEntries().find((x) => (x as PerformanceEntry & { identifier?: string }).identifier === "register") as (PerformanceEntry & { renderTime: number }) | undefined;
              if (e) resolve(e.renderTime);
            }).observe({ type: "element", buffered: true });
            setTimeout(() => resolve(NaN), 5000);
          }),
      );
      opens.push(painted);
    }
    r.registerOpenPaintedMs = stats(opens);

    await watch(page, ".home", ["change", "keydown"], "", ".reg-count");
    const state = page.getByRole("combobox", { name: "State" });
    for (const v of ["overdue", "paid", "all", "drafts", "open", "all"]) {
      await state.selectOption(v);
      await page.waitForTimeout(400);
    }
    r.stateFilterMs = stats(await taken(page));
    await state.selectOption("all");
    await page.waitForTimeout(300);
    await taken(page);
    const search = page.getByRole("searchbox", { name: "Search documents" });
    await search.click();
    for (const ch of "harbor") {
      await page.keyboard.press(ch);
      await page.waitForTimeout(300);
    }
    r.searchKeystrokeToRowsMs = stats(await taken(page));
    await search.fill("");
    await page.waitForTimeout(300);
    await taken(page);
    // Sorting leaves the count as it is: timed to the table's change.
    await watch(page, ".home", ["click"], ".reg-table");
    for (const name of ["Client", "Total", "Issued"]) {
      await page.getByRole("button", { name, exact: false }).first().click();
      await page.waitForTimeout(500);
    }
    r.sortClickMs = stats(await taken(page));
    results[`cpu${rate}x`] = r;
    save();

    // ---- The Sheet view at 1,000 lines (SV1: 60 fps scrolling).
    await page.goto("/#/doc/doc-1000-lines");
    await expect(page.locator(".pv-field").first()).toBeAttached({ timeout: 60_000 });
    const sheet = page.getByRole("button", { name: "Sheet", exact: true });
    if ((await sheet.getAttribute("aria-pressed")) !== "true") await sheet.click();
    const grid = page.locator(".sheet-grid");
    await expect(grid).toBeVisible();
    const box = (await grid.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.evaluate(() => {
      const w = window as unknown as { __frames: number[]; __stop: boolean };
      w.__frames = [];
      w.__stop = false;
      const f = (t: number) => {
        w.__frames.push(t);
        if (!w.__stop) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    for (let i = 0; i < 150; i++) {
      await page.mouse.wheel(0, i < 75 ? 120 : -120);
      await page.waitForTimeout(16);
    }
    const frames = await page.evaluate(() => {
      const w = window as unknown as { __frames: number[]; __stop: boolean };
      w.__stop = true;
      return w.__frames;
    });
    const gaps = frames.slice(1).map((t, i) => t - frames[i]!);
    const span = (frames[frames.length - 1]! - frames[0]!) / 1000;
    r.sheetScroll1000 = { fps: Math.round(((frames.length - 1) / span) * 10) / 10, frameMs: stats(gaps) };
    save();
    await sheet.click(); // closed again, as the page view's numbers below assume

    // ---- Typing at 300 lines (P2: an edit reaches the page ≤ 100 ms p95 at 50 lines).
    await page.goto("/#/doc/doc-300-lines");
    await expect(page.locator(".pv-field").first()).toBeAttached({ timeout: 60_000 });
    await page.locator('.pv-field[aria-label^="Item: "]').first().click();
    await expect(page.locator("input.pv-input")).toBeFocused();
    await page.keyboard.press("End");
    await watch(page, ".pv-stage", ["keydown"], "svg");
    const text = "abcdefghijklmnopqrstuvwxyz".repeat(5).slice(0, 120);
    for (const ch of text) {
      await page.keyboard.press(ch);
      await page.waitForTimeout(rate === 1 ? 150 : 300);
    }
    await page.waitForTimeout(2000);
    const typing = await taken(page);
    r.typing300 = { keyToPageMs: stats(typing), over500ms: typing.filter((x) => x > 500).length, keystrokes: text.length };
    await page.keyboard.press("Escape");

    save();
  }

  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  save();
  console.info(JSON.stringify(results, null, 2));
});
