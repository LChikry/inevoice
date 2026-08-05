# ADR-0004 — Negative line items are supported; discounts prorate across positive lines

**Status:** accepted (2026-08-05, M9)

## Context

`computeTotals` prorated a discount across lines with dinero's `allocate`,
which rejects negative ratios — and an all-zero ratio set — by throwing.

A single credit line plus any discount therefore threw
`[Dinero.js] Ratios are invalid.` straight out of the editor's render path and
out of every Home row that showed that invoice: a white screen, from data the
user had entered legitimately.

The alternative was to forbid negative unit prices. Rejected: a credit or
adjustment line is ordinary invoicing, and it was already representable and
already persisted.

## Decision

Negative line items are supported.

Proration ratios are the line amounts clamped to zero, so a discount spreads
across the **positive** lines only; a credit line gets a zero share and keeps
its own amount as its tax base. When no positive line is left to prorate over,
allocation is skipped entirely and each line taxes its own amount.

**`computeTotals` must never throw, for any input.** It runs on a render path
where an exception is a white screen rather than an error message.

## Consequences

- A discount larger than the subtotal drives the taxable base negative and
  produces negative tax. That is consistent with an all-credit invoice, which
  behaves the same way, and both are correctly a credit note rather than a
  clamped zero.
- The proration is no longer a pure fraction of each line when credits are
  present. This is the right answer for tax — a discount does not reduce the
  base of a line that is itself a refund — but it means per-line shares no
  longer sum to the discount across *all* lines, only across the positive ones.
