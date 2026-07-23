import { describe, expect, it } from "vitest";
import { formatDate } from "./dates";

describe("formatDate", () => {
  it("spells the month in the invoice language", () => {
    expect(formatDate("2026-04-17", "en")).toBe("17 April 2026");
    expect(formatDate("2026-04-17", "fr")).toBe("17 avril 2026");
  });
  it("renders nothing for missing or invalid dates", () => {
    expect(formatDate(undefined, "en")).toBe("");
    expect(formatDate("garbage", "en")).toBe("");
  });
});
