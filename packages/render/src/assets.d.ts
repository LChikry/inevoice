declare module "*?url" {
  const url: string;
  export default url;
}
declare module "@myriaddreamin/typst.ts/dist/esm/render/svg/patch.mjs" {
  export function patchRoot(prev: SVGElement, next: SVGElement): void;
}
