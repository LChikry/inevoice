import { Font } from "@react-pdf/renderer";

/**
 * The bundled typeface for the react-pdf render path: Inter (OFL), so nothing
 * relies on a system Helvetica.
 *
 * `new URL(…, import.meta.url)` is how Vite is told about an asset — a relative
 * `.ttf` import would not typecheck. In the app and worker bundles it resolves
 * to an http(s) URL, which react-pdf fetches. In Node it resolves to `file://…`,
 * which Node's `fetch` refuses outright ("not implemented"), and that single
 * line is what kept the whole export path untestable outside a browser.
 *
 * `@react-pdf/font`'s `FontSource._load` falls back to `fontkit.open(src)` — a
 * filesystem read — for any `src` that is neither a data URL nor a URL, so Node
 * gets a plain path instead. `packages/pdf/src/merge.ts`'s `readAsset` solves
 * the same problem the same way; both sites build the `node:` specifier at
 * runtime so bundlers do not pull a Node builtin into the worker chunk, where
 * the branch is dead.
 */

const WEIGHTS = [400, 500, 600, 700] as const;

const fontUrl = (weight: number) =>
  new URL(`../../assets/fonts/Inter-${weight}.ttf`, import.meta.url);

async function fontSource(url: URL): Promise<string> {
  if (url.protocol !== "file:") return url.href;
  const specifier = "node:url";
  const { fileURLToPath } = (await import(/* @vite-ignore */ specifier)) as {
    fileURLToPath: (u: URL) => string;
  };
  return fileURLToPath(url);
}

let registered: Promise<void> | undefined;

async function register(): Promise<void> {
  const fonts = await Promise.all(
    WEIGHTS.map(async (fontWeight) => ({
      src: await fontSource(fontUrl(fontWeight)),
      fontWeight,
    })),
  );
  Font.register({ family: "Inter", fonts });
  // Invoices read better without hyphenation.
  Font.registerHyphenationCallback((word) => [word]);
}

/**
 * Register the bundled typeface. Idempotent, and **must have resolved before
 * anything renders `InvoiceDocument`** — react-pdf silently falls back to
 * Helvetica for an unregistered family. `renderInvoicePdf` is the one place
 * that renders it, and awaits this first.
 */
export function registerFonts(): Promise<void> {
  registered ??= register();
  return registered;
}
