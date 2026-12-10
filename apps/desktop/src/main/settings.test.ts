import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Settings } from "./settings";

let dir: string;
let file: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "inevoice-settings-")));
  file = join(dir, "settings.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the desktop's settings file", () => {
  it("starts from the defaults, and keeps a change", () => {
    const logs: string[] = [];
    const s = new Settings(file, (m) => logs.push(m));
    expect(s.current).toEqual({ pdfFolder: null });
    s.set({ pdfFolder: "/Users/me/Invoices" });
    expect(new Settings(file, () => {}).current.pdfFolder).toBe("/Users/me/Invoices");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ pdfFolder: "/Users/me/Invoices" });
    expect(logs).toEqual([]);
  });

  it("uses the defaults, and says so, for a file that is not valid", () => {
    for (const bad of ["{ not json", JSON.stringify({ pdfFolder: "relative/path" }), JSON.stringify({ pdfFolder: 42 })]) {
      writeFileSync(file, bad);
      const logs: string[] = [];
      expect(new Settings(file, (m) => logs.push(m)).current).toEqual({ pdfFolder: null });
      expect(logs).toHaveLength(1);
    }
  });

  it("refuses to keep a relative folder", () => {
    const s = new Settings(file, () => {});
    expect(() => s.set({ pdfFolder: "Invoices" })).toThrow();
    expect(s.current.pdfFolder).toBeNull();
  });
});
