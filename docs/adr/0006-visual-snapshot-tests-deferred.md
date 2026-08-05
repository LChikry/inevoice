# ADR-0006 — Per-variant visual snapshot tests are deferred

**Status:** accepted (2026-08-05), partial mitigation in place

## Context

Every slot variant has two implementations that must agree: an HTML one for the
editor and a react-pdf one for the export. Nothing checks that they do.

**`PLAN.md` §8 names this the project's top risk**, and its stated mitigation —
a per-variant visual snapshot harness — was never built. The risk was real, not
theoretical: by M8 the two implementations of `items/A` had drifted to
`"1fr 40pt 70pt 40pt 75pt"` in CSS versus `{ qty: 40, price: 70, tax: 40,
amount: 75 }` in react-pdf, row padding was duplicated as 5/7pt in both, and
`footer/A`'s bank block was a three-column CSS grid on one side and a wrapped
flex row with `width: "31%"` on the other.

## Decision

The snapshot harness is deferred. Instead, every shared dimension is hoisted
into `packages/templates/src/tokens.ts` and both implementations read it from
there — including a bank-block column width *derived* from the content width
and gap rather than eyeballed as a percentage.

## Consequences

- The largest source of drift is removed: the numbers now have one home, and
  changing one changes both paths.
- What remains unprotected is **structural** drift — a variant that reorders,
  omits or restyles something without touching a token. Nothing catches that
  but looking at the output.
- This is a mitigation, not a fix. The risk PLAN.md identified is still open.

## Revisit when

A third variant is added to any slot. Two implementations can be kept in step
by hand; six cannot.
