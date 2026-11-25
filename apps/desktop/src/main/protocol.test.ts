import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY, contentType, policyFor, resolveAppFile } from "./protocol";

const root = realpathSync(mkdtempSync(join(tmpdir(), "inevoice-app-")));
mkdirSync(join(root, "assets"));
writeFileSync(join(root, "index.html"), "<!doctype html>");
writeFileSync(join(root, "assets", "main-abc.js"), "");
writeFileSync(join(root, "assets", "a b.ttf"), "");
const outside = mkdtempSync(join(tmpdir(), "inevoice-outside-"));
writeFileSync(join(outside, "secret.txt"), "secret");
symlinkSync(join(outside, "secret.txt"), join(root, "assets", "link.txt"));

describe("the app protocol's files", () => {
  it("serves the app's own files, the root as index.html", () => {
    expect(resolveAppFile(root, "inevoice://app/")).toBe(join(root, "index.html"));
    expect(resolveAppFile(root, "inevoice://app/index.html")).toBe(join(root, "index.html"));
    expect(resolveAppFile(root, "inevoice://app/assets/main-abc.js?v=1#x")).toBe(join(root, "assets", "main-abc.js"));
    expect(resolveAppFile(root, "inevoice://app/assets/a%20b.ttf")).toBe(join(root, "assets", "a b.ttf"));
  });

  it("serves nothing outside the app's folder, however the path is spelled", () => {
    for (const url of [
      "inevoice://app/../secret.txt",
      "inevoice://app/assets/%2e%2e/%2e%2e/secret.txt",
      "inevoice://app/assets/..%2f..%2fsecret.txt",
      "inevoice://app/assets/..%5c..%5csecret.txt",
      `inevoice://app/${encodeURIComponent(join(outside, "secret.txt"))}`,
      "inevoice://app/assets/link.txt",
    ]) {
      expect(resolveAppFile(root, url), url).toBeUndefined();
    }
  });

  it("serves only its own host and scheme, and no directory or missing file", () => {
    expect(resolveAppFile(root, "inevoice://other/index.html")).toBeUndefined();
    expect(resolveAppFile(root, "file:///index.html")).toBeUndefined();
    expect(resolveAppFile(root, "https://app/index.html")).toBeUndefined();
    expect(resolveAppFile(root, "inevoice://app/assets")).toBeUndefined();
    expect(resolveAppFile(root, "inevoice://app/missing.js")).toBeUndefined();
    expect(resolveAppFile(root, "inevoice://app/%E0%A4%A")).toBeUndefined();
    expect(resolveAppFile(root, "inevoice://app/a\u0000.js")).toBeUndefined();
  });

  it("names each file's type, so a script runs as one and WASM compiles while it streams", () => {
    expect(contentType("x.js")).toBe("text/javascript; charset=utf-8");
    expect(contentType("x.mjs")).toBe("text/javascript; charset=utf-8");
    expect(contentType("x.wasm")).toBe("application/wasm");
    expect(contentType("x.html")).toBe("text/html; charset=utf-8");
    expect(contentType("x.ttf")).toBe("font/ttf");
    expect(contentType("x.otf")).toBe("font/otf");
    expect(contentType("x.unknown")).toBe("application/octet-stream");
  });
});

describe("the content security policy", () => {
  const directives = new Map(
    CONTENT_SECURITY_POLICY.split(";").map((d) => {
      const [name, ...values] = d.trim().split(/\s+/);
      return [name!, values];
    }),
  );

  it("loads nothing that is not the app's, and runs no evaluated script", () => {
    expect(directives.get("default-src")).toEqual(["'none'"]);
    expect(directives.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(directives.get("object-src")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("form-action")).toEqual(["'none'"]);
    for (const [name, values] of directives) {
      expect(values, name).not.toContain("'unsafe-eval'");
      for (const v of values) expect(v, `${name} ${v}`).not.toMatch(/^(https?:|\*|ws)/);
    }
  });
});

describe("the render worker's policy", () => {
  it("adds eval for the render worker's script only: typst.ts's compiler cannot start without it", () => {
    const worker = policyFor("/app/assets/render.worker-DyyBsdHm.js");
    expect(worker).toContain("script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'");
    // The rest of the policy is the page's.
    expect(worker.replace(" 'unsafe-eval'", "")).toBe(CONTENT_SECURITY_POLICY);
  });

  it("keeps eval out of the page, every other script and every other worker", () => {
    for (const file of [
      "/app/index.html",
      "/app/assets/index-abc.js",
      "/app/assets/pdf.worker.min-DEtVeC4l.mjs",
      "/app/assets/render.worker-abc.js.map",
      "/app/assets/my-render.worker-abc.js",
      "/app/assets/render.worker.js",
    ]) {
      expect(policyFor(file), file).toBe(CONTENT_SECURITY_POLICY);
    }
  });
});
