import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fontsFor, type FontFile } from "./font-plan";
import type { OptionalFontId } from "./scripts";

const fontDir = join(__dirname, "../../document/fonts");
const file = (name: string): FontFile => ({ name, bytes: new Uint8Array(readFileSync(join(fontDir, name))) });
const base = readdirSync(fontDir).filter((f) => f.endsWith(".ttf")).map(file);
const NAMES: Record<OptionalFontId, string> = { jp: "NotoSansJP-Regular.otf", sc: "NotoSansSC-Regular.otf", tc: "NotoSansTC-Regular.otf", kr: "NotoSansKR-Regular.otf" };

function loader(unreachable: OptionalFontId[] = []) {
  const asked: OptionalFontId[] = [];
  const load = async (id: OptionalFontId) => {
    asked.push(id);
    if (unreachable.includes(id)) throw new Error("offline");
    return file(NAMES[id]);
  };
  return { asked, load };
}

describe("fontsFor (the real fonts)", () => {
  it("loads nothing for text the bundled fonts print, or that no font here prints", async () => {
    const { asked, load } = loader();
    expect(await fontsFor(["Łódź Systems", "مرحبا", "Ελληνικά", "🍵"], base, new Map(), load)).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("loads the preferred font for Han characters, and reports it as used", async () => {
    const { asked, load } = loader();
    const optional = new Map<OptionalFontId, FontFile>();
    const used = await fontsFor(["日本語"], base, optional, load, "jp");
    expect(asked).toEqual(["jp"]);
    expect(used.map((f) => f.name)).toEqual([NAMES.jp]);
    // The next document reuses it; one that needs none reports none as used.
    expect((await fontsFor(["株式会社"], base, optional, load, "jp")).map((f) => f.name)).toEqual([NAMES.jp]);
    expect(await fontsFor(["Plain"], base, optional, load, "jp")).toEqual([]);
    expect(asked).toEqual(["jp"]);
  });

  it("goes on to another font for characters the first lacks (Simplified Chinese after Japanese)", async () => {
    const { asked, load } = loader();
    const used = await fontsFor(["日本語", "我们这里"], base, new Map(), load, "jp");
    expect(asked).toEqual(["jp", "sc"]);
    expect(used.map((f) => f.name).sort()).toEqual([NAMES.jp, NAMES.sc].sort());
  });

  it("takes Korean for Hangul and Japanese for kana in one round", async () => {
    const { asked, load } = loader();
    const used = await fontsFor(["한글", "かな"], base, new Map(), load);
    expect(asked).toEqual(["kr", "jp"]);
    expect(used).toHaveLength(2);
  });

  it("never throws for a font out of reach: it makes do, and tries again next time", async () => {
    const optional = new Map<OptionalFontId, FontFile>();
    const offline = loader(["jp", "sc", "tc", "kr"]);
    expect(await fontsFor(["日本語"], base, optional, offline.load, "jp")).toEqual([]);
    expect(offline.asked).toEqual(["jp", "sc", "tc", "kr"]);
    const online = loader();
    expect((await fontsFor(["日本語"], base, optional, online.load, "jp")).map((f) => f.name)).toEqual([NAMES.jp]);
  });
});
