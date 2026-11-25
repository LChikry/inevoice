import type { Session, WebContents, WebPreferences } from "electron";
import { APP_HOST, APP_ORIGIN, APP_SCHEME } from "../shared/bridge";

/**
 * The security baseline (Electron's checklist, PLAN DT1): what every window
 * is created with, and the locks every web contents gets.
 */

/** Every window's preferences: isolated, sandboxed, no Node, web security on. */
export function windowPreferences(preload: string): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    spellcheck: true,
  };
}

/**
 * Whether `url` is the app's own: `inevoice://app/…`, no port, no user.
 * By scheme and host, not by `origin`: Node's URL gives a scheme it does
 * not know the origin "null" (Chromium, which registered it as standard,
 * says `inevoice://app`).
 */
export function isAppUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

/**
 * The one permission granted: writing text the app chose to the clipboard
 * ("Copy details" on an error). Everything else — camera, microphone,
 * notifications, geolocation, reading the clipboard, HID, serial, USB — is
 * refused, asked or checked. (Paste is a user gesture, not a permission.)
 */
const GRANTED = new Set(["clipboard-sanitized-write"]);

export function lockSession(session: Session, log: (message: string) => void): void {
  session.setPermissionRequestHandler((wc, permission, callback, details) => {
    const ok = GRANTED.has(permission) && isAppUrl(details.requestingUrl);
    if (!ok) log(`refused permission "${permission}" asked by ${details.requestingUrl || wc.getURL()}`);
    callback(ok);
  });
  session.setPermissionCheckHandler((_wc, permission, requestingOrigin) => GRANTED.has(permission) && requestingOrigin === APP_ORIGIN);
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, callback) => callback({}));
}

/**
 * Locks a web contents in the app: no navigation away (a link, a dropped
 * file, a script), no new window, no `<webview>`. A refused attempt is
 * logged, so a defect that tries one is seen.
 */
export function lockContents(contents: WebContents, log: (message: string) => void): void {
  const refuseNavigation = (event: { preventDefault(): void; url: string }) => {
    if (isAppUrl(event.url)) return;
    event.preventDefault();
    log(`refused navigation to ${event.url}`);
  };
  contents.on("will-navigate", refuseNavigation);
  contents.on("will-redirect", refuseNavigation);
  contents.on("will-frame-navigate", refuseNavigation);
  contents.setWindowOpenHandler(({ url }) => {
    log(`refused a new window for ${url}`);
    return { action: "deny" };
  });
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
    log("refused a <webview>");
  });
}
