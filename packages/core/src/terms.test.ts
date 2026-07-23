import { describe, expect, it } from "vitest";
import { dueDateFromTerms } from "./terms";

describe("dueDateFromTerms", () => {
  it("due on receipt = issue date", () => {
    expect(dueDateFromTerms("receipt", "2026-04-17")).toBe("2026-04-17");
  });
  it("net presets add days", () => {
    expect(dueDateFromTerms("net15", "2026-04-17")).toBe("2026-05-02");
    expect(dueDateFromTerms("net30", "2026-01-15")).toBe("2026-02-14");
  });
  it("rolls over months and years", () => {
    expect(dueDateFromTerms("net45", "2026-12-01")).toBe("2027-01-15");
    expect(dueDateFromTerms("net30", "2028-01-31")).toBe("2028-03-01"); // leap year
  });
  it("rejects invalid dates", () => {
    expect(() => dueDateFromTerms("net30", "not-a-date")).toThrow();
  });
});
