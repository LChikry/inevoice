import { describe, expect, it } from "vitest";
import { AssetHashSchema, AssetSchema, assetHash } from "./asset";

const ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"; // SHA-256("abc")

describe("assetHash", () => {
  it("names bytes by their SHA-256, in lower-case hex", async () => {
    expect(await assetHash(new TextEncoder().encode("abc"))).toBe(ABC);
  });

  it("gives the same bytes the same name, wherever they came from", async () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([0, 1, 2, 3]).subarray(1);
    expect(await assetHash(a)).toBe(await assetHash(b));
  });
});

describe("AssetHashSchema", () => {
  it("accepts one spelling of a SHA-256 only", () => {
    expect(AssetHashSchema.safeParse(ABC).success).toBe(true);
    for (const bad of [ABC.toUpperCase(), ABC.slice(1), `${ABC}0`, `sha256:${ABC}`, ""]) {
      expect(AssetHashSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("AssetSchema", () => {
  const pdf = { hash: ABC, mediaType: "application/pdf", size: 48213, originalName: "survey.pdf" };

  it("describes a stored binary", () => {
    expect(AssetSchema.safeParse(pdf).success).toBe(true);
    // A rendered PDF or a pasted image has no original name.
    const { originalName: _, ...unnamed } = pdf;
    expect(AssetSchema.safeParse(unnamed).success).toBe(true);
  });

  it("holds only the types the app can use, and a real size", () => {
    expect(AssetSchema.safeParse({ ...pdf, mediaType: "application/zip" }).success).toBe(false);
    for (const size of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(AssetSchema.safeParse({ ...pdf, size }).success, String(size)).toBe(false);
    }
    expect(AssetSchema.safeParse({ ...pdf, originalName: "" }).success).toBe(false);
  });
});
