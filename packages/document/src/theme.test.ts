import { describe, expect, it } from "vitest";
import { contrastRatio, fixContrast, themeContrast } from "./contrast";
import { DesignRecordSchema, FONT_FAMILIES, STARTER_DESIGN_IDS, type DesignRecord } from "./design";
import { ACCENT_SWATCHES, FONT_PAIRINGS, MARGIN_PRESETS, NEUTRAL_TONES, copyName } from "./options";
import { BASE_THEME, CLASSIC, STARTER_DESIGNS } from "./starters";

const STAMP = { hlc: { ms: 1_700_000_000_000, counter: 0 }, deviceId: "dev-a" };

function record(overrides: Partial<DesignRecord> = {}): DesignRecord {
  return {
    ...structuredClone(CLASSIC),
    id: "d1",
    name: "Classic (edited)",
    createdAt: "2026-11-17T09:00:00.000Z",
    lastChange: STAMP,
    ...overrides,
  };
}

describe("a saved design (DesignRecordSchema)", () => {
  it("is a design with its creation, clock stamp and, once deleted, its tombstone", () => {
    expect(DesignRecordSchema.safeParse(record()).success).toBe(true);
    expect(DesignRecordSchema.safeParse(record({ deletedAt: "2026-11-17T10:00:00.000Z" })).success).toBe(true);
    const { lastChange: _l, ...unstamped } = record();
    expect(DesignRecordSchema.safeParse(unstamped).success).toBe(false);
  });

  it("never takes a starter design's id: a draft naming one would be ambiguous", () => {
    for (const id of STARTER_DESIGN_IDS) expect(DesignRecordSchema.safeParse(record({ id })).success).toBe(false);
  });

  it("holds only values a design can hold: a colour is #rrggbb, a margin within range", () => {
    const bad = record();
    bad.theme = { ...bad.theme, color: { ...bad.theme.color, accent: "red" } };
    expect(DesignRecordSchema.safeParse(bad).success).toBe(false);
    expect(DesignRecordSchema.safeParse(record({ margins: { top: 4, right: 48, bottom: 48, left: 48 } })).success).toBe(false);
    expect(DesignRecordSchema.safeParse(record({ name: "" })).success).toBe(false);
  });

  it("lists the starters' ids exactly", () => {
    expect([...STARTER_DESIGN_IDS].sort()).toEqual(STARTER_DESIGNS.map((d) => d.id).sort());
  });
});

describe("contrast", () => {
  it("is WCAG's ratio of relative luminances", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(contrastRatio("#ffffff", "#767676")).toBeCloseTo(contrastRatio("#767676", "#ffffff"), 10);
  });

  it("finds nothing to say about the starter themes: they meet WCAG AA", () => {
    for (const d of STARTER_DESIGNS) expect(themeContrast(d.theme)).toEqual([]);
  });

  it("names each colour too light for its text, on the page and on the fill, with the ratio it needs", () => {
    const theme = { ...BASE_THEME, color: { ...BASE_THEME.color, muted: "#bbbbbb", accent: "#ffd400" } };
    const problems = themeContrast(theme);
    expect(problems.map((p) => [p.role, p.background])).toEqual([
      ["muted", "page"],
      ["muted", "fill"],
      ["accent", "page"],
    ]);
    const muted = problems[0]!;
    expect(muted.needs).toBe(4.5);
    expect(muted.ratio).toBeLessThan(4.5);
  });

  it("asks 3:1 of the accent while it only prints large (the title, the balance due), 4.5:1 once small", () => {
    const grey = { ...BASE_THEME, color: { ...BASE_THEME.color, accent: "#8a8a8a" } }; // 3.4:1 on white
    expect(themeContrast(grey)).toEqual([]);
    const small = { ...grey, size: { ...grey.size, total: 10 } };
    expect(themeContrast(small).map((p) => [p.role, p.needs])).toEqual([["accent", 4.5]]);
  });

  it("checks the fill only where text sits on it: a dark fill makes the ink unreadable there", () => {
    const theme = { ...BASE_THEME, color: { ...BASE_THEME.color, fill: "#333333" } };
    expect(themeContrast(theme).map((p) => [p.role, p.background])).toEqual([
      ["ink", "fill"],
      ["muted", "fill"],
    ]);
  });

  it("fixes a colour by darkening it just enough, keeping its hue", () => {
    const fixed = fixContrast("#ffd400", ["#ffffff"], 3);
    expect(contrastRatio(fixed, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(fixed, "#ffffff")).toBeLessThan(3.4);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(fixed.slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(g!);
    expect(g).toBeGreaterThan(b!);
    expect(fixContrast("#111111", ["#ffffff"], 4.5)).toBe("#111111");
    // Against a dark fill, lightening is what helps.
    expect(contrastRatio(fixContrast("#444444", ["#222222"], 4.5), "#222222")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the curated options: every one of them reads well", () => {
  it("pairs only bundled families", () => {
    for (const p of FONT_PAIRINGS) {
      expect(FONT_FAMILIES).toContain(p.heading);
      expect(FONT_FAMILIES).toContain(p.body);
    }
    expect(new Set(FONT_PAIRINGS.map((p) => p.id)).size).toBe(FONT_PAIRINGS.length);
  });

  it("offers accents and neutral tones that pass with every other curated choice", () => {
    for (const tone of NEUTRAL_TONES) {
      for (const accent of ACCENT_SWATCHES) {
        const theme = { ...BASE_THEME, color: { ...tone.colors, accent: accent.color } };
        expect(themeContrast(theme), `${tone.name} + ${accent.name}`).toEqual([]);
      }
    }
  });

  it("offers margins the schema accepts", () => {
    for (const m of MARGIN_PRESETS) {
      for (const v of Object.values(m.margins)) {
        expect(v).toBeGreaterThanOrEqual(18);
        expect(v).toBeLessThanOrEqual(144);
      }
    }
  });

  it("names a copy after its starter, numbered past the names taken", () => {
    expect(copyName("Classic", [])).toBe("Classic (edited)");
    expect(copyName("Classic", ["Classic (edited)"])).toBe("Classic (edited 2)");
    expect(copyName("Classic", ["Classic (edited)", "Classic (edited 2)"])).toBe("Classic (edited 3)");
  });
});
