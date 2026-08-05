# ADR-0003 — `VariantId` is a literal union owned by core; unknown ids coerce

**Status:** accepted (2026-08-05, M9/M13)

## Context

`VariantId` was `string`, so both variant registries were
`Record<string, …>`, `SLOT_ORDER` was declared twice, and an unknown id
**silently dropped the whole slot** at render — an invoice could display and
export with no items table and no error anywhere.

Variant ids are persisted in IndexedDB *and* written into JSON exports, so they
are not a rendering detail. They are part of the data model.

## Decision

Core owns the closed set (`VARIANT_IDS`, `VariantId`) and the slot order
(`SLOT_ORDER`). Both registries in `@invoice-maker/templates` are typed against
it through a **type-only** `VariantRegistry<T>`, so adding an id to core fails
the build until both the HTML and the react-pdf side implement it.

An id that is not in the set **coerces to the slot's default** on import and is
named in the import report. It is never a reason to reject a record, and it
never renders nothing.

## Consequences

- Adding a variant is now a two-package change: core first, then both
  implementations. That coupling is deliberate — it is exactly the coupling
  that a persisted identifier has, and making it invisible is what allowed the
  drift.
- A file exported by a newer version imports into an older one with its unknown
  slots quietly downgraded rather than lost. Losing an invoice over a cosmetic
  field would be far worse than rendering it in the default style, and the user
  is told which invoices were affected.
- The render-time fallback (`?? DEFAULT_SLOTS[slot]`) is redundant given the
  schema and the types — and it stays. It is the last line for data that
  reaches the renderer another way.
