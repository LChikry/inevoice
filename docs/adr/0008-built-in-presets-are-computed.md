# ADR-0008 — Built-in template presets are computed, not stored

**Status:** accepted (2026-10-12, M16)

## Context

"Classic" and "Columns" used to be written into the templates table on first
run, guarded by a persisted `templates-seeded` flag. But "Classic" *is*
`DEFAULT_SLOTS` and "Columns" is `DEFAULT_SLOTS` with two overrides — they are
derived from code, not authored by the user.

Persisting them is what created F14 (deleting them all re-seeded them on the
next read), and fixing F14 is what put `getFlag`/`setFlag` on `StorageAdapter`
and a single-flight promise around a read-then-write. The whole structure
existed to manage a problem created by storing code.

## Decision

Built-ins are a constant, `BUILT_IN_PRESETS` in `packages/core/src/templates.ts`.
They are never written to storage, are always present, and cannot be deleted.
Only presets the user saved are stored.

**They have no id.** A first draft gave them reserved ids (`built-in/classic`)
and an `isBuiltInTemplateId()` predicate. That is a sentinel: every consumer —
the delete button, the delete command, the import planner — would have had to
remember to call it, and an imported preset carrying a reserved id would have
become a stored row that no button could remove. With no id there is nothing to
pass to `deleteTemplate`, nothing for an import to collide with, and "built-ins
are not deletable" is true by construction rather than by a check.

The template switcher renders the two lists one after the other. The data
module does not know built-ins exist: `useTemplates()` returns stored presets
and nothing else.

## Consequences

- `getFlag`/`setFlag` and the seeding code are gone (ADR-0002, amended).
- Customising a built-in means applying it and saving the result as a preset of
  one's own.
- A database seeded by an older build still holds its "Classic" and "Columns"
  rows. They now appear as ordinary saved presets under the built-ins and can
  be deleted like any other. Nothing migrates them away.
