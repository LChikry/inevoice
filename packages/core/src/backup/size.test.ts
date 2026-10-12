import { describe, expect, it } from "vitest";
import { base64Size, OVERSIZE_BACKUP_BYTES, oversizeWarning } from "./size";

describe("oversizeWarning", () => {
  it("says nothing up to and including the threshold", () => {
    expect(oversizeWarning("Backup is", 0)).toBeUndefined();
    expect(oversizeWarning("Backup is", OVERSIZE_BACKUP_BYTES)).toBeUndefined();
  });

  it("names the subject and the size once past it", () => {
    expect(oversizeWarning("Export is", 30 * 1024 * 1024)).toBe(
      "Export is 30.0 MB — embedded PDF annexes make base64 backups about 33% " +
        "larger than the originals.",
    );
  });
});

describe("base64Size", () => {
  it("matches what btoa actually produces, padding included", () => {
    for (const n of [0, 1, 2, 3, 4, 100, 1000]) {
      expect(base64Size(n)).toBe(btoa("x".repeat(n)).length);
    }
  });

  it("puts raw annexes over the limit before they reach it themselves", () => {
    // 20 MB of PDFs is under the threshold raw, and over it as a backup.
    const raw = 20 * 1024 * 1024;
    expect(raw).toBeLessThan(OVERSIZE_BACKUP_BYTES);
    expect(oversizeWarning("Backup is", base64Size(raw))).toBeDefined();
  });
});
