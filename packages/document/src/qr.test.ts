import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { QUIET_ZONE, qrSvg } from "./qr";

/** The drawing read back as pixels — `scale` px a module — the way a camera would see it. */
function pixels(svg: string, scale = 4): { data: Uint8ClampedArray; width: number; height: number } {
  const n = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)?.[1]);
  const dark = new Set<string>();
  const d = /<path[^>]* d="([^"]*)"/.exec(svg)![1]!;
  for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
    const [x, y, w] = [Number(m[1]), Number(m[2]), Number(m[3])];
    for (let i = 0; i < w; i++) dark.add(`${x + i},${y}`);
  }
  const width = n * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let py = 0; py < width; py++) {
    for (let px = 0; px < width; px++) {
      if (dark.has(`${Math.floor(px / scale)},${Math.floor(py / scale)}`)) {
        const o = (py * width + px) * 4;
        data[o] = data[o + 1] = data[o + 2] = 0;
      }
    }
  }
  return { data, width, height: width };
}

describe("a QR code as the page draws it", () => {
  const epc = ["BCD", "002", "1", "SCT", "AGRIFRPP", "Atelier Lune SARL", "FR7630006000011234567890189", "EUR1234.56", "", "", "ACME-26-0001"].join("\n");

  it("decodes back to exactly the text, UTF-8 included", () => {
    for (const text of [epc, "https://paypal.me/atelierlune/1234.56", "Zahlung an Müller & Söhne — Rechnung №7"]) {
      const { data, width, height } = pixels(qrSvg(text).svg);
      expect(jsQR(data, width, height)?.data).toBe(text);
    }
  });

  it("has a white quiet zone of four modules all round, drawn in the image so it scans on a shaded section", () => {
    const { svg, modules } = qrSvg(epc);
    expect(QUIET_ZONE).toBe(4);
    expect(svg).toContain(`viewBox="0 0 ${modules + 8} ${modules + 8}"`);
    expect(svg).toMatch(/<rect width="\d+" height="\d+" fill="#fff"\/>/);
    const xs = [...svg.matchAll(/M(\d+) (\d+)h(\d+)/g)].flatMap((m) => [Number(m[1]), Number(m[1]) + Number(m[3]) - 1, Number(m[2])]);
    expect(Math.min(...xs)).toBe(4);
    expect(Math.max(...xs)).toBe(modules + 3);
  });

  it("stays small enough to scan for the longest link a document holds", () => {
    expect(qrSvg("https://example.com/" + "x".repeat(280)).modules).toBeLessThanOrEqual(69);
  });
});
