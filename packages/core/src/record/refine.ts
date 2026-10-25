import type { z } from "zod";

/**
 * Report every item whose key an earlier item already has, at the later item's
 * path. Ids inside one record are a closed world: a repeated one makes "this
 * line" or "this account" ambiguous to every patch, citation and lookup.
 */
export function reportDuplicates<T>(
  ctx: z.RefinementCtx,
  path: ReadonlyArray<string | number>,
  items: readonly T[],
  key: (item: T) => string,
  describe: (key: string) => string,
): void {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const k = key(item);
    if (seen.has(k)) ctx.addIssue({ code: "custom", path: [...path, i], message: describe(k) });
    seen.add(k);
  });
}
