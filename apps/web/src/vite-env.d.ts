/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

declare module "*.css";

/** The app's version (package.json), defined by Vite at build time. */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** "1" in a performance build: the dev tools (seed, bench) in production code. */
  readonly VITE_DEV_TOOLS?: string;
}
