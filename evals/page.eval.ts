import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

/**
 * The Page view's evals. Each one is a defect the owner saw in the running
 * app (2026-11-16), reproduced the way it happened — real keys, a real IME
 * composition, the production build in Chrome — and checked by what the
 * user saw, not by how the code is built. If one fails, the defect is back.
 */

const LIBRARY = fileURLToPath(new URL("./.fixtures/library.zip", import.meta.url));
const LS001 = "doc-ls-001";
const LONG = "doc-300-lines";

/** A fresh profile: restore the fixture library through the app's own Setup screen, then open `doc`. */
async function open(page: Page, doc: string): Promise<void> {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(LIBRARY);
  await expect(page.getByRole("table").first()).toBeVisible({ timeout: 30_000 });
  await page.goto(`/#/doc/${doc}`);
  await expect(page.locator(".pv-field").first()).toBeAttached({ timeout: 30_000 });
}

/** The page's field box whose accessible name starts with `label`. */
const field = (page: Page, label: string) => page.locator(`.pv-field[aria-label^="${label}"]`).first();

/** The text a field box announces after its name (`Item: Instrumentation run 02` → `Instrumentation run 02`). */
async function valueOf(page: Page, name: string, nth: number): Promise<string> {
  return page.evaluate(
    ([n, i]) => {
      const box = [...document.querySelectorAll(".pv-field")].filter((e) => e.getAttribute("aria-label")?.startsWith(`${n}: `))[i as number];
      return box?.getAttribute("aria-label")?.slice((n as string).length + 2) ?? "";
    },
    [name, nth] as const,
  );
}

test.describe("the page while typing", () => {
  // The owner's screen recording: on every keystroke the page was painted
  // for one frame at the SVG's own size (smaller, to the left), then
  // snapped back — a patch rewrites the SVG root's `style`, and the size
  // came back only in a React effect, a task later.
  for (const doc of [LS001, LONG]) {
    test(`never paints a frame of the page at another size (${doc})`, async ({ page }) => {
      await open(page, doc);
      await page.evaluate(() => {
        const w = window as unknown as { __unsized: number; __widths: number[]; __stop: boolean };
        w.__unsized = 0;
        w.__widths = [];
        w.__stop = false;
        const stage = document.querySelector(".pv-stage")!;
        // At the end of each task that changed the page, the SVG has its size…
        new MutationObserver(() => {
          const svg = stage.querySelector("svg");
          if (svg && (svg.style.width === "" || svg.style.height === "")) w.__unsized++;
        }).observe(stage, { subtree: true, childList: true, attributes: true });
        // …and every frame painted shows it at the same width.
        const frame = () => {
          const svg = stage.querySelector("svg");
          if (svg) w.__widths.push(Math.round(svg.getBoundingClientRect().width * 2) / 2);
          if (!w.__stop) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      await field(page, "Item: Instrumentation run 02").click();
      await page.keyboard.press("End");
      await page.keyboard.type(" typed one key at a time", { delay: 60 });
      await page.waitForTimeout(1500);
      const { unsized, widths } = await page.evaluate(() => {
        const w = window as unknown as { __unsized: number; __widths: number[]; __stop: boolean };
        w.__stop = true;
        return { unsized: w.__unsized, widths: w.__widths };
      });
      expect(widths.length).toBeGreaterThan(30);
      expect(unsized, "patches that left the page unsized at the end of their task").toBe(0);
      expect([...new Set(widths)], "the page's painted widths while typing").toHaveLength(1);
    });
  }

  // The owner's screenshot: the hover box sat half a line above its text.
  // typst.ts rounds the SVG's viewBox up to whole points; sized from the
  // exact page width, the drawing was shrunk and centred, and the boxes
  // drifted up to 10 px at the ends of a long document.
  test("puts every field box on its text, from the first page to the last", async ({ page }) => {
    await open(page, LONG);
    // The drift grew toward both ends: the first page, and the last pages of lines.
    for (const where of ["top", "end"] as const) {
      await page.locator(".pv-scroll").evaluate((el, w) => (el.scrollTop = w === "top" ? 0 : el.scrollHeight - 2.5 * el.clientHeight), where);
      await page.waitForTimeout(500);
      const offsets = await page.evaluate(() => {
        const texts = [...document.querySelectorAll(".pv-stage svg g.typst-text")].map((g) => g.getBoundingClientRect());
        return [...document.querySelectorAll(".pv-field")]
          .map((e) => e.getBoundingClientRect())
          .filter((b) => b.top > 80 && b.bottom < innerHeight - 20)
          .slice(0, 40)
          .map((b) => {
            const mid = (b.top + b.bottom) / 2;
            const near = texts
              .filter((g) => g.left >= b.left - 4 && g.left <= b.right && g.bottom > b.top - 30 && g.top < b.bottom + 30)
              .map((g) => (g.top + g.bottom) / 2 - mid);
            near.sort((x, y) => Math.abs(x) - Math.abs(y));
            return near[0];
          })
          .filter((d): d is number => d !== undefined);
      });
      expect(offsets.length, `fields sampled at the ${where}`).toBeGreaterThan(10);
      expect(Math.max(...offsets.map(Math.abs)), `the furthest box from its text at the ${where}, px`).toBeLessThan(2.5);
    }
  });
});

test.describe("Cmd/Ctrl+Z", () => {
  /** Opens a title on the page, its text selected (as a click does). */
  async function openTitle(page: Page, title: string): Promise<void> {
    await field(page, `Item: ${title}`).click();
    await expect(page.locator("input.pv-input")).toBeFocused();
  }

  // The owner's IME test: Japanese typed over a selected title took two
  // undo steps (title → empty → old). The composition clears the
  // selection as it starts and commits seconds later, past the 1.5 s in
  // which keystrokes join one step.
  test("undoes a whole IME composition, and what it replaced, in one step", async ({ page }) => {
    await open(page, LS001);
    const cdp: CDPSession = await page.context().newCDPSession(page);
    await openTitle(page, "Instrumentation run 02");
    // macOS's Japanese IME clears the selection as an edit of its own just
    // before the composition starts (the owner's run: one undo step left
    // the title empty). Chrome's emulated IME does not, so that edit is
    // made here as the IME made it: deleted, then composing at once.
    await page.keyboard.press("Backspace");
    for (const text of ["に", "にほ", "にほん", "にほんご"]) {
      await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await page.waitForTimeout(600);
    }
    // Converting and choosing takes the user a while: well past the typing window.
    await page.waitForTimeout(1200);
    await cdp.send("Input.insertText", { text: "日本語" });
    await page.keyboard.press("Tab");
    await expect.poll(() => valueOf(page, "Item", 1)).toBe("日本語");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => valueOf(page, "Item", 1)).toBe("Instrumentation run 02");
  });

  // The owner's Arabic keyboard: on a non-Latin layout the key is the
  // layout's letter (ئ on the Z key), so the shortcut was not recognised
  // and fell through to the field's own undo.
  test("undoes from a non-Latin keyboard layout", async ({ page }) => {
    await open(page, LS001);
    const cdp = await page.context().newCDPSession(page);
    await openTitle(page, "Instrumentation run 03");
    await page.keyboard.type("مرحبا", { delay: 40 });
    await page.keyboard.press("Tab");
    await expect.poll(() => valueOf(page, "Item", 2)).toBe("مرحبا");
    const meta = process.platform === "darwin" ? 4 : 2; // CDP modifiers: Meta 4, Ctrl 2
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ئ", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: meta });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ئ", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: meta });
    await expect.poll(() => valueOf(page, "Item", 2)).toBe("Instrumentation run 03");
  });

  test("undoes two fields' edits one field at a time, newest first", async ({ page }) => {
    await open(page, LS001);
    await openTitle(page, "Instrumentation run 02");
    await page.keyboard.type("First", { delay: 30 });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1700); // a pause: the next field is a step of its own anyway
    await openTitle(page, "Instrumentation run 03");
    await page.keyboard.type("Second", { delay: 30 });
    await page.keyboard.press("Enter");
    await expect.poll(() => valueOf(page, "Item", 2)).toBe("Second");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => valueOf(page, "Item", 2)).toBe("Instrumentation run 03");
    expect(await valueOf(page, "Item", 1)).toBe("First");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => valueOf(page, "Item", 1)).toBe("Instrumentation run 02");
  });
});
