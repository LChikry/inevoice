# ADR-0007 — `footer.note` is three-state, with `""` meaning "removed"

**Status:** accepted (2026-08-05, M13) — convention confirmed with the user

## Context

`t(lang, "thankYou")` ("Thank you for your business." / "Merci de votre
confiance.") was only ever an editor **placeholder**. The react-pdf footer
rendered `footer.note` when set and nothing otherwise, so the default line the
editor showed in grey never appeared in the exported PDF. `PLAN.md` §4 lists it
as part of footer/A.

Making the default real requires a way to say "I don't want this line", which
`string | undefined` has no room for.

## Decision

`footer.note` carries three states:

| value | meaning | PDF |
|---|---|---|
| `undefined` | untouched | the localized default |
| `""` | the user removed the line | nothing |
| any other string | the user's own text | that text |

The editor shows the default as **real text** with a `×` beside it. Clearing
the text restores the default (`undefined`); the `×` removes the line (`""`).

Two alternatives were weighed with the user: a separate
`footer.showThankYou?: boolean`, and no suppression at all. The boolean is more
self-documenting but adds a second persisted field that has to be kept in sync
with `note` in the schema and in the export format. No-suppression is simplest
but leaves a user who wants no thank-you line unable to get one.

## Consequences

- `schemaVersion` stays 1: no new field, and every existing invoice has
  `note === undefined`, which now means "show the default". Existing invoices
  therefore *gain* a line in their next export. That is the intended fix — the
  editor had been showing it to them all along.
- `""` is a magic value. It is exactly the kind of thing a future reader would
  "clean up" into `undefined`, which would silently un-remove the line for
  everyone who removed it. That is why this ADR exists, and why the code at
  both `html/FooterA.tsx` and `pdf/FooterA.tsx` points here.
- The editor's `applyPatch` (`core/patch.ts`; it was `assignPruned` when this
  was written) deletes keys whose value is `undefined` and assigns everything
  else, so both transitions fall out of the existing patch semantics without a
  special case.
