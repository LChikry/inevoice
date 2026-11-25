/// <reference types="vite/client" />

declare module "*.css";

/** The app's version (package.json), defined at build time. */
declare const __APP_VERSION__: string;
/** A development tools build (`build:dev-tools`): the seed, the Developer menu, the bench. */
declare const __DEV_TOOLS__: boolean;

interface Window {
  /** The preload's API (`shared/bridge.ts`). */
  readonly inevoice: import("./shared/bridge").DesktopBridge;
}
