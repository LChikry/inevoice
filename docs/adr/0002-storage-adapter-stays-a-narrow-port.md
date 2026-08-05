# ADR-0002 — `StorageAdapter` stays a narrow CRUD port

**Status:** accepted (2026-08-05, M11)

## Context

Introducing the data module raised an obvious alternative: push domain
operations down into `StorageAdapter` — `createInvoiceForClient`,
`deleteClientKeepingInvoices`, `applyImportPlan` — so the app calls one method
instead of assembling.

## Decision

`StorageAdapter` stays what it is: get/put/delete/list per entity, plus
`getProfile`/`setProfile` and a deliberately minimal `getFlag`/`setFlag`.
Domain assembly lives **above** it, in `apps/web/src/data/commands.ts`.

## Consequences

- Every future implementation (SQLite for Electron, a server) has a small
  surface to satisfy. Domain rules are not re-implemented per backend.
- The rules stay where they can be read: "deleting a client moves its invoices
  to Unregistered" is a visible function, not behaviour buried in an adapter.
- The cost is real: some commands make several adapter calls where one
  backend-native operation would do, and none of them is transactional. For a
  single-user local database that is acceptable. If a backend ever needs real
  transactions, this is the decision to revisit.
- `getFlag`/`setFlag` is the one concession. It exists so that deleting every
  template preset can be made to stick, and it is intentionally booleans-only
  rather than a general key-value store, which would become a bypass.
