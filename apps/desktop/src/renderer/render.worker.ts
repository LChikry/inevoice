// The page renderer's worker (typst.ts, WASM): the render module's web host,
// the same on the desktop — in the window's renderer process, off its main
// thread, never through main (PLAN decision 31).
import "@inevoice/render/worker";
