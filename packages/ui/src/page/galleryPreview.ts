/**
 * A gallery preview (DS4) is a design's first page as an image: the
 * renderer's whole SVG with its root cut to page 1 — the pages are stacked
 * from the top, so page 1 is the root's top `height` points. A whole render
 * embeds typst.ts's stylesheet, so the SVG draws right as an `<img>`; as an
 * image it costs the page no DOM, and its glyphs are outlines, so no font
 * is needed.
 */
export function firstPageSvg(svg: string, page: { width: number; height: number }): string {
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) return svg;
  const tag = open[0]
    .replace(/\bviewBox="([-\d.]+)[ ,]+([-\d.]+)[ ,]+([-\d.]+)[ ,]+([-\d.]+)"/, (_m, x: string, y: string, w: string) => `viewBox="${x} ${y} ${w} ${page.height}"`)
    .replace(/\sheight="[^"]*"/, ` height="${page.height}"`)
    .replace(/\swidth="[^"]*"/, ` width="${page.width}"`);
  return svg.slice(0, open.index) + tag + svg.slice(open.index + open[0].length);
}
