import { realpathSync, statSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, sep } from "node:path";
import { APP_HOST, APP_SCHEME } from "../shared/bridge";

/**
 * The app is served from `inevoice://app/`, a privileged custom protocol,
 * never `file://`: a `file://` page may read any file the user can, and
 * every page loaded from disk would share one origin. Only the files of the
 * renderer's build folder are served, each with this policy.
 */

/**
 * The content security policy every response carries (a header, so it holds
 * for the page and for each worker, whose policy is its own script's).
 * Everything is the app's own: no remote origin, no inline or evaluated
 * script. `'wasm-unsafe-eval'` compiles Typst's and pdf.js's WASM (it allows
 * WebAssembly only, not `eval`); inline styles are React's `style`
 * attributes and the `<style>` in Typst's SVG pages; `blob:` and `data:`
 * images are the gallery's previews and the images a page prints.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * The one exception: the page renderer's worker script (and so the worker,
 * whose policy is its script's) may also evaluate strings. typst.ts 0.7's
 * WASM compiler cannot start without it — measured: at start it builds
 * six functions from strings (four stand-in file callbacks and a stand-in
 * package registry in its Rust code, `new Function('m', 'return
 * import(m)')` in its font loader), whatever is configured, so under the
 * page's policy no page could be drawn. The worker has no DOM, reaches
 * nothing but the app's own files, and evaluates only typst.ts's constant
 * strings — never user text, which reaches Typst as data (ARCHITECTURE 27). The
 * page itself, pdf.js's worker and every other script keep the strict
 * policy. Drop this when typst.ts stops evaluating strings.
 */
const RENDER_WORKER = /^render\.worker-[A-Za-z0-9_-]+\.js$/;
const RENDER_WORKER_POLICY = CONTENT_SECURITY_POLICY.replace("script-src 'self' 'wasm-unsafe-eval'", "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'");

/** The policy `file`'s response carries. */
export function policyFor(file: string): string {
  return RENDER_WORKER.test(basename(file)) ? RENDER_WORKER_POLICY : CONTENT_SECURITY_POLICY;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
};

export function contentType(file: string): string {
  return TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
}

/**
 * The file `url` names inside `root` (the renderer's build folder, as a real
 * path), or `undefined`: another scheme or host, a path that leaves `root`
 * however it is spelled (encoded dots or slashes, a symbolic link out), a
 * directory, a missing file. The root URL is `index.html` (the app routes by
 * hash, so there is no other fallback).
 */
export function resolveAppFile(root: string, url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }
  if (path.includes("\u0000") || path.includes("\\")) return undefined;
  if (path === "/" || path === "") path = "/index.html";
  const candidate = join(root, path);
  try {
    const real = realpathSync(candidate);
    const inside = relative(realpathSync(root), real);
    if (inside === "" || inside.startsWith("..") || isAbsolute(inside) || inside.split(sep).includes("..")) return undefined;
    if (!statSync(real).isFile()) return undefined;
    return real;
  } catch {
    return undefined;
  }
}
