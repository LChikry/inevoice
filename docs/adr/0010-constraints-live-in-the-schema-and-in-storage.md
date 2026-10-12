# ADR-0010 — Constraints live in the schema and in storage, and the editor keeps them

**Status:** accepted (2026-10-12, M19)

## Context

The project charter asks for real rules to be enforced where the data lives,
not in a form handler. Before this, several were enforced nowhere, or only in
one component:

- An acronym's uniqueness was checked by the client form against the list it
  happened to have loaded. The index on `acronym` was not unique.
- `issueDate` was optional in the type although every code path set it, so
  every reader carried a fallback.
- The import schema accepted `"2026-13-45"` as a date (it matched the regex),
  a 250% discount, `terms: {}`, a citation of an annex that was not there, and
  two annexes with one id. The first of those then threw out of
  `dueDateFromTerms` when a terms preset was picked — exactly the
  "lands in IndexedDB and crashes later" failure the schema exists to prevent.

## Decision

**Acronyms are unique at the storage layer.** The Dexie index is `&acronym`,
`InMemoryAdapter` enforces the same, and `putClient` rejects with core's
`AcronymTakenError` — an error mode that is part of the port's interface and of
its contract test. Acronyms are stored normalised (`normalizeAcronym`), so
uniqueness is not defeated by case or a stray space. The client form shows
storage's answer; it keeps the taken list only to steer its suggestion.

**An import never fails on an acronym.** The planner gives an incoming client a
new one when a *different* client already has it (`AI` → `AI2`) and reports the
change. The invoices that arrive with that client keep the numbers they were
issued under — an invoice number is a record of what was sent — so that
client's next number starts a fresh sequence under the new prefix. That is the
honest cost of merging two machines that both used `AI`.

**`issueDate` is required; `number` stays optional.** An ad-hoc invoice
genuinely has no number until one is suggested or typed. Every invoice has an
issue date, and the date field that edits it cannot clear it.

**The schema checks what the fields mean, not only their shape**: real calendar
dates, ISO timestamps, bounded discounts, non-negative quantity and amount
paid, terms that are a preset *or* text, citations that resolve, ids that are
unique within the invoice. `TermsChoice` and `Discount` are unions in the type
too, so the impossible shapes do not typecheck either.

### The rule that bounds all of the above

> A constraint is added to the schema only once the editor keeps it.

The schema validates imports, and the commonest import is the user's own
export. A rule the editor could break — a field that accepts −5 where the
schema demands ≥ 0 — would let someone build an invoice they could then not
restore. So each range was added together with the bound on the field that
edits it (the fixed-discount and paid fields gained `min={0}` for this), and
`schema.test.ts` round-trips the editor's most permissive output.

## Consequences

- An older database is brought in line when it is opened: missing issue dates
  are backfilled from `createdAt`, acronyms are normalised and de-duplicated
  (oldest client keeps a contested one), and only then is the unique index
  created. Those are separate Dexie versions because Dexie creates a version's
  indexes before it runs that version's upgrade.
- *(Superseded by the amendment below.)* When this was written
  `exactOptionalPropertyTypes` was off, so `patch({ issueDate: undefined })`
  typechecked and the editor would have deleted the key. Only the one path that
  existed, the date field, had been closed.
- Invoice *numbers* are not unique and nothing here makes them so. Two clients
  merged from two machines can both own an `AI-001`.

## Amended 2026-10-12 — "required" is now checked by the compiler

`exactOptionalPropertyTypes` is on, repo-wide. An optional property may be
absent but can no longer be present-and-`undefined`, which is what the domain
types always meant.

That flag alone would have made the editor unable to *clear* an optional field,
because every `patch*` call spelled that as `{ number: undefined }` against a
`Partial<T>`. So the editor's patch got a type and a home of its own,
`packages/core/src/patch.ts`:

- `Patch<T>` — a key left out is left alone; `undefined` clears it, and is
  accepted **only for keys that are optional in `T`**. `Patch<Invoice>` takes
  `{ number: undefined }` and rejects `{ issueDate: undefined }`.
- `applyPatch` / `patched` — the one implementation of "assign what is given,
  delete what is cleared". A cleared field is removed, never stored as a key
  with no value.

`patch.test.ts` pins the rule with `@ts-expect-error`: if clearing a required
field ever compiles again — the flag turned off, `Patch` loosened — typecheck
fails on an unused directive. (Checked by turning the flag off: it does.)

The import schema followed: every optional key is `exactOptional`, so a parsed
record is assignable to its domain type without a cast, and a payload with an
explicit `undefined` is rejected rather than quietly accepted.
