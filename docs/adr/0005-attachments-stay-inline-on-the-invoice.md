# ADR-0005 — Attachments stay inline on the invoice record

**Status:** superseded by ADR-0009 (2026-10-12). The annex split it deferred has
been done.

> **Correction.** The first consequence below — that every `listInvoices()`
> deserializes every attachment's bytes — was never measured and is false:
> IndexedDB returns Blob handles, and reading a row carrying 20 MB took about
> 1 ms. The second consequence (every autosave rewrites the bytes) is real.
> ADR-0009 has the measurements. The note on `currencies.ts` at the end of this
> record is unrelated to the split and still stands.

## Context

`Attachment.data` is a `Blob` stored directly on the invoice row in IndexedDB
(structured clone). Splitting attachments into their own table, with summary
projections on the adapter, was considered during the M9–M14 remediation.

## Decision

Attachments stay inline. Not because it is the better design — because the
change is out of the agreed scope for that pass.

## Consequences — the cost, recorded honestly

- **Every `listInvoices()` deserializes every attachment's bytes.** Home reads
  the whole list on load, so opening the app pays for every PDF ever attached.
- **Every autosave rewrites them.** A keystroke in the invoice number rewrites
  the annex PDFs along with it, every 600 ms.

Neither has been reported as slow at the sizes this has been used at, and the
annex panel already warns past 25 MB.

## Revisit when

Slowness is reported, or annex totals are routinely above 25 MB. The blast
radius is large — core types, serialization, templates, the pdf package, and a
Dexie v2 migration — so it wants to be its own piece of work, not a side effect
of something else.

## Also accepted here

`packages/core/src/currencies.ts` builds its ISO table by shape-sniffing
`Object.values(dineroExports)`. `PLAN.md` said core would own the table
outright. Sniffing works — it yields 166 currencies including every pinned one
plus JPY and BHD — but it is coupled to dinero's export surface. Revisit if
that surface changes.
