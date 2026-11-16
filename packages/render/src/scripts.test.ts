import { describe, expect, it } from "vitest";
import { fontsToLoad, hanPreference, type OptionalFontId } from "./scripts";

const none = new Set<OptionalFontId>();

describe("fontsToLoad", () => {
  it("loads nothing for characters no optional font is for", () => {
    expect(fontsToLoad([], none)).toEqual([]);
    expect(fontsToLoad(["🍵", "✓", "ॐ"], none)).toEqual([]);
  });

  it("takes Korean for Hangul and Japanese for kana, whatever is preferred", () => {
    expect(fontsToLoad(["한", "글"], none, "sc")).toEqual(["kr"]);
    expect(fontsToLoad(["か", "ナ"], none, "sc")).toEqual(["jp"]);
    expect(fontsToLoad(["한", "か"], none)).toEqual(["kr", "jp"]);
  });

  it("takes the preferred font for Han characters, Simplified Chinese when nothing says", () => {
    expect(fontsToLoad(["日", "本", "語"], none)).toEqual(["sc"]);
    expect(fontsToLoad(["日", "本", "語"], none, "jp")).toEqual(["jp"]);
    expect(fontsToLoad(["、", "Ａ"], none, "tc")).toEqual(["tc"]);
    // Outside the BMP too (extension B).
    expect(fontsToLoad(["𠮷"], none, "jp")).toEqual(["jp"]);
  });

  it("waits for a font already being loaded to cover the Han characters beside its own", () => {
    // Kana names the script: the kanji beside it are Japanese.
    expect(fontsToLoad(["日", "本", "の"], none, "sc")).toEqual(["jp"]);
  });

  it("goes on to the next font while characters stay missing, and stops when none is left", () => {
    expect(fontsToLoad(["们"], new Set<OptionalFontId>(["jp"]), "jp")).toEqual(["sc"]);
    expect(fontsToLoad(["们"], new Set<OptionalFontId>(["jp", "sc"]))).toEqual(["tc"]);
    expect(fontsToLoad(["们"], new Set<OptionalFontId>(["jp", "sc", "tc"]))).toEqual(["kr"]);
    expect(fontsToLoad(["们"], new Set<OptionalFontId>(["jp", "sc", "tc", "kr"]))).toEqual([]);
    expect(fontsToLoad(["한"], new Set<OptionalFontId>(["kr"]))).toEqual([]);
  });
});

describe("hanPreference", () => {
  it("goes by the client's country, then the business's, then the browser's languages", () => {
    expect(hanPreference(["JP", "MA"], ["en-US"])).toBe("jp");
    expect(hanPreference([undefined, "TW"], ["ja"])).toBe("tc");
    expect(hanPreference(["HK"], [])).toBe("tc");
    expect(hanPreference(["KR"], [])).toBe("kr");
    expect(hanPreference(["CN"], [])).toBe("sc");
    expect(hanPreference(["FR", "MA"], ["fr-FR", "ja-JP"])).toBe("jp");
    expect(hanPreference([], ["zh-Hant-TW"])).toBe("tc");
    expect(hanPreference([], ["zh-TW"])).toBe("tc");
    expect(hanPreference([], ["zh-CN"])).toBe("sc");
    expect(hanPreference([], ["ko"])).toBe("kr");
    expect(hanPreference(["FR"], ["en"])).toBeUndefined();
  });
});
