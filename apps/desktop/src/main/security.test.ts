import { describe, expect, it } from "vitest";
import { isAppUrl, windowPreferences } from "./security";

describe("the app's own URLs", () => {
  it("are inevoice://app's, wherever in the app", () => {
    // Node's URL gives a custom scheme the origin "null": the check cannot be by origin.
    expect(isAppUrl("inevoice://app/index.html")).toBe(true);
    expect(isAppUrl("inevoice://app/#/doc/ls-001")).toBe(true);
    expect(isAppUrl("inevoice://app/assets/render.worker-x.js")).toBe(true);
  });

  it("are no other host, scheme or look-alike", () => {
    for (const url of [
      "inevoice://other/index.html",
      "inevoice://app.evil.com/",
      "inevoice://app:8080/",
      "inevoice://user@app/",
      "https://app/index.html",
      "file:///Users/me/index.html",
      "devtools://devtools/bundled/inspector.html",
      "about:blank",
      "",
      "not a url",
    ]) {
      expect(isAppUrl(url), url).toBe(false);
    }
  });
});

describe("every window's preferences", () => {
  it("isolate the page, sandbox it and give it no Node", () => {
    const p = windowPreferences("/preload.cjs");
    expect(p).toMatchObject({
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
    });
    expect(p).not.toHaveProperty("enableBlinkFeatures");
  });
});
