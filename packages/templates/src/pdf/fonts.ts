import { Font } from "@react-pdf/renderer";

// URL-based asset references (Vite resolves these in app and worker bundles;
// relative imports of .ttf files would not typecheck).
const fontUrl = (file: string) =>
  new URL(`../../assets/fonts/${file}`, import.meta.url).href;

let registered = false;

/** Bundled Inter (OFL) — no reliance on system Helvetica. Idempotent. */
export function registerFonts() {
  if (registered) return;
  registered = true;
  Font.register({
    family: "Inter",
    fonts: [
      { src: fontUrl("Inter-400.ttf"), fontWeight: 400 },
      { src: fontUrl("Inter-500.ttf"), fontWeight: 500 },
      { src: fontUrl("Inter-600.ttf"), fontWeight: 600 },
      { src: fontUrl("Inter-700.ttf"), fontWeight: 700 },
    ],
  });
  // Invoices read better without hyphenation.
  Font.registerHyphenationCallback((word) => [word]);
}
