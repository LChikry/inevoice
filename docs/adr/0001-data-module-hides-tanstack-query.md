# ADR-0001 — TanStack Query is hidden behind a deep data module

**Status:** accepted (2026-08-05, M11)

## Context

Before M11 there was no shared state layer. `useHomeData` and
`useInvoiceEditor` each held an independent copy of the same records, nothing
invalidated anything, and the only way to make imported data appear in the
views was `location.reload()`.

## Decision

`@tanstack/react-query` provides the cache, and it is confined to
`apps/web/src/data/`. `data/index.ts` is the module's only public surface. No
view imports react-query, names a query key, or sees a `UseQueryResult`.

The interface is **domain-shaped**: `useInvoices()` returns
`{ invoices, loading }`; `useInvoice(id)` returns
`{ invoice, loading, notFound }`. Commands are plain async functions
(`createInvoice`, `deleteInvoice`, `importBackup`, …) that write through the
storage port and then invalidate what they touched.

## Consequences

- The cache is replaceable without touching a view.
- `useInvoice` answers "does this exist?" directly instead of making each
  caller re-derive it from `data === undefined && !isPending`.
- The commands need the `QueryClient` outside a React tree, so it is a
  module-level singleton and `DataProvider` wraps the app with it.
- The rule is only as good as its enforcement: an import of react-query
  anywhere outside `data/` silently undoes this. It is written into the README
  invariants; a lint rule would be better.
