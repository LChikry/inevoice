# ADR-0002 — `StorageAdapter` stays a narrow CRUD port

**Status:** accepted (2026-08-05, M11)

## Context

Introducing the data module raised an obvious alternative: push domain
operations down into `StorageAdapter` — `createInvoiceForClient`,
`deleteClientKeepingInvoices`, `applyImportPlan` — so the app calls one method
instead of assembling.

## Decision

`StorageAdapter` stays what it is: get/put/delete/list per entity, plus
`getProfile`/`setProfile`. Domain assembly lives **above** it, in
`apps/web/src/data/commands.ts`.

## Consequences

- Every future implementation (SQLite for Electron, a server) has a small
  surface to satisfy. Domain rules are not re-implemented per backend.
- The rules stay where they can be read: "deleting a client moves its invoices
  to Unregistered" is a visible function, not behaviour buried in an adapter.
- The cost is real: some commands make several adapter calls where one
  backend-native operation would do, and none of them is transactional. For a
  single-user local database that is acceptable. If a backend ever needs real
  transactions, this is the decision to revisit.
## Amended 2026-10-12 (M16) — the one concession is gone

This ADR originally listed a `getFlag`/`setFlag` pair as "the one concession":
booleans-only, added so that deleting every template preset could be made to
stick. It was a correct solution to a problem that should not have existed.
The built-in presets were code being persisted as user data; once they became
computed (ADR-0008) there was nothing to seed and therefore no flag to keep,
and the pair was removed from the port and from both adapters. The port now
holds only what the user authored.
