import { encode } from "uqr";

/**
 * A QR code drawn as an SVG image the Typst program places (`image(bytes(…),
 * format: "svg")`): vector on the page and in the PDF, so it is as sharp at
 * any size, and one path, so it costs the layout one image whatever its
 * version.
 *
 * Error correction M, as the EPC payment QR asks (and enough for a link);
 * black on white whatever the theme — a scanner wants the most contrast —
 * with the four-module quiet zone the standard asks for drawn in the image,
 * so the code scans on a shaded section too.
 */
export const QUIET_ZONE = 4;

export interface QrDrawing {
  svg: string;
  /** Modules on a side, quiet zone excluded. */
  modules: number;
}

export function qrSvg(text: string): QrDrawing {
  const { data, size } = encode(text, { ecc: "M", border: 0 });
  const n = size + 2 * QUIET_ZONE;
  let d = "";
  // One rectangle per run of dark modules in a row.
  for (let y = 0; y < size; y++) {
    const row = data[y]!;
    for (let x = 0; x < size; ) {
      if (!row[x]) {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < size && row[x + w]) w++;
      d += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${w}v1h-${w}z`;
      x += w;
    }
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges">` +
    `<rect width="${n}" height="${n}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
  return { svg, modules: size };
}
