/// <reference path="./typst.d.ts" />
import type { Design } from "./design";
import program from "./typst/program.typ?raw";
import type { PageData } from "./view";

/**
 * The Typst input for a design and a record view: one fixed program and two
 * JSON files it reads. Changing a design or a document changes only JSON, so
 * an incremental compiler re-lays out only what changed — and neither can
 * ever become Typst source.
 */
export const MAIN = "/main.typ";

export function typstFiles(design: Design, data: PageData): Record<string, string> {
  return {
    [MAIN]: program,
    "/design.json": JSON.stringify(design),
    "/data.json": JSON.stringify(data),
  };
}

export { program as TYPST_PROGRAM };
