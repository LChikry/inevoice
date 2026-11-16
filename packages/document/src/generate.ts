/// <reference path="./typst.d.ts" />
import type { Design } from "./design";
import program from "./typst/program.typ?raw";
import type { PageData } from "./view";

/** The file naming the fallback families loaded on demand (CJK): a JSON array of family names. */
export const FONTS_FILE = "/fonts.json";

/**
 * The Typst input for a design and a record view: one fixed program and the
 * JSON files it reads (`fallbackFamilies`: the fonts loaded on demand that
 * the host has, by family). Changing a design or a document changes only JSON, so
 * an incremental compiler re-lays out only what changed — and neither can
 * ever become Typst source.
 */
export const MAIN = "/main.typ";

export function typstFiles(design: Design, data: PageData, fallbackFamilies: readonly string[] = []): Record<string, string> {
  return {
    [MAIN]: program,
    "/design.json": JSON.stringify(design),
    "/data.json": JSON.stringify(data),
    [FONTS_FILE]: JSON.stringify(fallbackFamilies),
  };
}

export { program as TYPST_PROGRAM };
