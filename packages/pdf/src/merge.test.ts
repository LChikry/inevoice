import { PDFDocument, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
  annexBundle,
  bannerGeometry,
  mergeWithAnnexes,
  sanitizeForBanner,
  type AnnexDocument,
} from "./merge";

const A4: [number, number] = [595, 842];

async function makePdf(
  pages: Array<{ size: [number, number]; rotate?: number }>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const p of pages) {
    const page = doc.addPage(p.size);
    if (p.rotate) page.setRotation(degrees(p.rotate));
  }
  return doc.save();
}

async function annex(
  letter: string,
  title: string,
  pages: Array<{ size: [number, number]; rotate?: number }> = [{ size: A4 }],
): Promise<AnnexDocument> {
  const bytes = await makePdf(pages);
  return {
    label: `Annex ${letter} — ${title}`,
    fileName: `${letter.toLowerCase()}.pdf`,
    data: new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }),
  };
}

async function sizesOf(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => {
    const { width, height } = p.getSize();
    return `${Math.round(width)}x${Math.round(height)}`;
  });
}

describe("annex banner encoding (F3)", () => {
  it("stamps a Polish title without throwing", async () => {
    // `Łódź` is 0x0141 — outside WinAnsi, which is what StandardFonts is
    // limited to. It used to abort the entire export.
    const invoice = await makePdf([{ size: A4 }]);
    const out = await mergeWithAnnexes(invoice, [await annex("A", "Łódź site survey")]);
    expect(out.length).toBeGreaterThan(0);
    expect(await sizesOf(out)).toHaveLength(2);
  });

  it("stamps Greek and Cyrillic titles", async () => {
    const invoice = await makePdf([{ size: A4 }]);
    await expect(
      mergeWithAnnexes(invoice, [
        await annex("A", "Ωμέγα μετρήσεις"),
        await annex("B", "Журнал измерений"),
      ]),
    ).resolves.toBeDefined();
  });

  it("never throws on a script the font has no glyphs for", async () => {
    const invoice = await makePdf([{ size: A4 }]);
    await expect(
      mergeWithAnnexes(invoice, [
        await annex("A", "تقرير الموقع"),
        await annex("B", "現場調査報告書"),
        await annex("C", "🙂 emoji title"),
      ]),
    ).resolves.toBeDefined();
  });

  it("survives an empty label", async () => {
    // The caller words the label (core's annexLabel falls back to the file
    // name), but nothing a caller passes may fail the export.
    const invoice = await makePdf([{ size: A4 }]);
    const blank = { ...(await annex("A", "x")), label: "" };
    await expect(mergeWithAnnexes(invoice, [blank])).resolves.toBeDefined();
  });
});

describe("sanitizeForBanner", () => {
  const latinOnly = (cp: number) => cp < 0x0400;

  it("passes encodable text through", () => {
    expect(sanitizeForBanner("Łódź site survey", () => true)).toBe("Łódź site survey");
  });

  it("collapses a run of unsupported codepoints into one substitute", () => {
    expect(sanitizeForBanner("Отчёт report", latinOnly)).toBe("? report");
  });

  it("keeps supported characters around a substitution", () => {
    expect(sanitizeForBanner("aЖb", latinOnly)).toBe("a?b");
  });

  it("collapses whitespace so a newline cannot break the single-line band", () => {
    expect(sanitizeForBanner("  two\nlines\t here ", () => true)).toBe("two lines here");
  });
});

describe("banner geometry per rotation (F4)", () => {
  const size = { width: 595, height: 842 };

  it("puts the band along the top for an unrotated page", () => {
    const g = bannerGeometry(size, 0);
    expect(g.band).toEqual({ x: 0, y: 842 - 26, width: 595, height: 26 });
    expect(g.text.rotate).toBe(0);
    expect(g.maxWidth).toBe(595 - 28);
  });

  it("puts the band along the left edge for a 90° page", () => {
    // Rotating the page 90° clockwise for display turns its x = 0 edge into
    // the visual top; a band at y = height − 26 would sit on the side.
    const g = bannerGeometry(size, 90);
    expect(g.band).toEqual({ x: 0, y: 0, width: 26, height: 842 });
    expect(g.text.rotate).toBe(90);
    expect(g.maxWidth).toBe(842 - 28);
  });

  it("puts the band along the bottom edge for a 180° page", () => {
    const g = bannerGeometry(size, 180);
    expect(g.band).toEqual({ x: 0, y: 0, width: 595, height: 26 });
    expect(g.text.rotate).toBe(180);
  });

  it("puts the band along the right edge for a 270° page", () => {
    const g = bannerGeometry(size, 270);
    expect(g.band).toEqual({ x: 595 - 26, y: 0, width: 26, height: 842 });
    expect(g.text.rotate).toBe(270);
  });

  it("keeps the rule on the inner side of the band", () => {
    expect(bannerGeometry(size, 0).rule.start.y).toBe(842 - 26);
    expect(bannerGeometry(size, 90).rule.start.x).toBe(26);
    expect(bannerGeometry(size, 180).rule.start.y).toBe(26);
    expect(bannerGeometry(size, 270).rule.start.x).toBe(595 - 26);
  });

  it("normalises rotations outside 0–359", () => {
    expect(bannerGeometry(size, 450)).toEqual(bannerGeometry(size, 90));
    expect(bannerGeometry(size, -90)).toEqual(bannerGeometry(size, 270));
  });

  it("puts the baseline inside the band for every rotation", () => {
    for (const angle of [0, 90, 180, 270]) {
      const g = bannerGeometry(size, angle);
      const along =
        angle === 0
          ? size.height - g.text.y
          : angle === 90
            ? g.text.x
            : angle === 180
              ? g.text.y
              : size.width - g.text.x;
      expect(along).toBeGreaterThan(0);
      expect(along).toBeLessThan(26);
    }
  });

  it("stamps a rotated annex without throwing", async () => {
    const invoice = await makePdf([{ size: A4 }]);
    const rotated = await annex("A", "Rotated scan", [{ size: A4, rotate: 90 }]);
    await expect(mergeWithAnnexes(invoice, [rotated])).resolves.toBeDefined();
  });
});

describe("merged output", () => {
  it("keeps invoice pages first, then annexes in order", async () => {
    // Distinct page sizes act as labels, so the assertion is about order.
    const invoice = await makePdf([{ size: [595, 842] }, { size: [595, 842] }]);
    const merged = await mergeWithAnnexes(invoice, [
      await annex("A", "First", [{ size: [400, 400] }, { size: [401, 401] }]),
      await annex("B", "Second", [{ size: [300, 300] }]),
    ]);

    expect(await sizesOf(merged)).toEqual([
      "595x842",
      "595x842",
      "400x400",
      "401x401",
      "300x300",
    ]);
  });

  it("returns the invoice untouched when there are no annexes", async () => {
    const invoice = await makePdf([{ size: A4 }]);
    expect(await sizesOf(await mergeWithAnnexes(invoice, []))).toEqual(["595x842"]);
  });

  it("preserves each annex page's rotation", async () => {
    const invoice = await makePdf([{ size: A4 }]);
    const merged = await mergeWithAnnexes(invoice, [
      await annex("A", "Rotated", [{ size: A4, rotate: 270 }]),
    ]);
    const doc = await PDFDocument.load(merged);
    expect(doc.getPage(1).getRotation().angle).toBe(270);
  });

  it("names the annex when one cannot be appended", async () => {
    const invoice = await makePdf([{ size: A4 }]);
    const broken: AnnexDocument = {
      label: "Annex C — Corrupt",
      fileName: "corrupt.pdf",
      data: new Blob([new Uint8Array([1, 2, 3]).buffer as ArrayBuffer]),
    };
    await expect(mergeWithAnnexes(invoice, [broken])).rejects.toThrow(
      /"Annex C — Corrupt" \(corrupt\.pdf\)/,
    );
  });
});

describe("annexBundle", () => {
  it("bundles only the annex pages, in order", async () => {
    const bytes = await annexBundle([
      await annex("A", "Łódź site survey", [{ size: [400, 400] }, { size: [401, 401] }]),
      await annex("B", "現場調査", [{ size: [300, 300] }]),
    ]);
    expect(await sizesOf(bytes)).toEqual(["400x400", "401x401", "300x300"]);
  });

  it("does not throw for no annexes", async () => {
    // The export menu only offers a bundle when annexes exist, so this is a
    // guard rather than a supported shape — pdf-lib does not round-trip a
    // zero-page document, so the page count is not worth asserting.
    await expect(annexBundle([])).resolves.toBeDefined();
  });
});
