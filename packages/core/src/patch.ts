/**
 * A partial update to a `T`, as the editor makes them.
 *
 * Leaving a key out leaves that field alone. Passing `undefined` **clears** it,
 * and only an optional field can be cleared: a required one can be replaced but
 * never removed. That last part is checked by the compiler, not by convention —
 * `{ issueDate: undefined }` is not a `Patch<Invoice>` — which is why this is a
 * type of its own rather than `Partial<T>`. With `exactOptionalPropertyTypes`
 * on, `Partial<T>` cannot say "clear this" at all; with it off, it lets every
 * field be cleared, required ones included.
 */
export type Patch<T> = {
  // `{} extends Pick<T, K>` holds exactly when K is optional in T.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  [K in keyof T]?: {} extends Pick<T, K> ? T[K] | undefined : T[K];
};

/**
 * Apply a patch in place: assign what is given, delete what is cleared. A
 * cleared field is removed, not set to `undefined`, so it never reaches storage
 * or an export as a key with no value. Works on an immer draft.
 */
export function applyPatch<T extends object>(target: T, patch: Patch<T>): void {
  const fields = target as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete fields[key];
    else fields[key] = value;
  }
}

/** A copy of `target` with the patch applied, for state that is replaced rather than mutated. */
export function patched<T extends object>(target: T, patch: Patch<T>): T {
  const copy = { ...target };
  applyPatch(copy, patch);
  return copy;
}
