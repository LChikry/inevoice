# ADR-0009 — Annex bytes live apart from the invoice, and letters are derived

**Status:** accepted (2026-10-12, M18). Supersedes ADR-0005.

## Context

An annex used to be `{ id, letter, title, fileName, data: Blob }` inline on the
invoice record. Two things were wrong with that.

**The bytes were rewritten on every save.** Autosave `put`s the invoice row
600 ms after each edit, and a structured-clone `put` writes every Blob on the
row again, even one that was read from the same database and never changed.
Measured in Chromium 152 against a scratch database, re-putting a row whose
only change was a counter:

| annex bytes on the row | re-put | read the row back |
|---|---|---|
| none | 0.1 ms | — |
| 1 MB | 0.8 ms | 0.4 ms |
| 5 MB | 4.5 ms | 1.0 ms |
| 20 MB | 18.6 ms | 1.0 ms |

So the cost is real and linear — about a millisecond and a megabyte of disk
write per megabyte of annex, per autosave — but it is disk churn, not latency a
user would feel. Reads are flat: IndexedDB hands back Blob handles, not bytes.
(ADR-0005 claimed every `listInvoices()` deserialized every PDF. That was never
measured, and it is false.) One machine, one browser, incompressible data:
treat the numbers as an order of magnitude.

**The letter was a second copy of the array order.** `relabelAttachments`
existed only to rewrite it after every add, remove and move, and an import
could deliver letters that disagreed with the order they arrived in.

## Decision

**An invoice lists its annexes; their PDFs are stored elsewhere.** `Invoice.annexes`
is an ordered list of `Annex { id, title, fileName, sizeBytes }`. The bytes live
in their own table, keyed by **(invoice id, annex id)**.

**The letter is the position.** `annexLetter(index)`, everywhere: citations, the
footer index, the citation picker, the annex panel and the stamped banner.
Nothing stores it.

### The key is compound, deliberately

The import planner duplicates a colliding invoice under a fresh id and keeps its
annex ids, so that the copy's citations still resolve. Keyed on the annex id
alone, the copy's bytes would overwrite the original's row and re-point it at
the copy; deleting the copy would then cascade away bytes the original still
lists. With the invoice id leading the key the two are simply different rows,
and "this invoice's annexes" is a key-range read.

### The port keeps one rule, and offers no way to break it

> Bytes are stored for an annex **if and only if** the stored invoice lists it.

`StorageAdapter` has no method that writes or deletes annex bytes on their own.
Instead:

- `putInvoice(invoice, newAnnexBytes?)` — one transaction that writes the row,
  stores the bytes supplied for annexes it lists, deletes the bytes of annexes it
  no longer lists, and rejects with `MissingAnnexBytesError` (writing nothing)
  if it lists an annex with no bytes anywhere. Bytes already stored are not
  touched, which is the entire point.
- `deleteInvoice(id)` — removes the row and its bytes together.
- `getAnnexBytes(invoiceId)` — the one read.

The first sketch of this had `getAnnexBlob`, `putAnnexBlob` and
`deleteAnnexBlobs(invoiceId)`. That left no way to delete the bytes of a single
removed annex (they leaked until the invoice was deleted), gave the cascade a
public method nobody but the adapter called, and made every caller responsible
for ordering two writes around a debounced save. `planAnnexBytes` in
`adapter.ts` is the rule as a pure function, shared by both adapters.

### Bytes wait in `AnnexStaging` until their invoice is saved

Because bytes can only be stored with the invoice that lists them, and saves are
debounced, a newly attached PDF has to wait somewhere. `createAnnexStaging()`
(`packages/storage`) holds it and decides when it has been written and when it
is no longer wanted. It is pure, so the interleavings — a retry, an attach
during an in-flight save, an attach-then-remove — are unit-tested rather than
hoped about.

### Storage and wire disagree on purpose

On disk the bytes are apart so a save never rewrites them. In an export they are
embedded as base64, because one `.json` has to be the whole invoice. The wire
format carries neither `letter` nor `sizeBytes`; both are derived on the way in.

### Versions

`schemaVersion` is **2**. Exports written by a version-1 build are **rejected
with a message that says so**, not converted (decision 13 of the plan).

A *database* written by a version-1 build is converted in place when it is
opened (`packages/storage/src/migrations.ts`). The charter does not require
that. It is there because the alternative was every existing database throwing
on `invoice.annexes` at the first screen, with no way forward but wiping it —
and silently costing the developer their local data is the one thing the charter
rules out.

## Consequences

- Saving an invoice writes one small row. A PDF is written once, when attached.
- `listInvoices()` and `getInvoice()` carry no Blob at all. Anything that needs
  the bytes — the annex panel's thumbnails, PDF export, JSON export — asks for
  them, and gets them as `AnnexBytes` beside the invoice (`PortableInvoice`).
- The export worker has no storage, so the main thread reads the bytes and posts
  them with the invoice.
- `packages/pdf` no longer knows what an annex is called: `merge.ts` takes
  `AnnexDocument { label, fileName, data }` and draws the label it is given.
- The cost: an invoice is no longer one self-contained record. Everything that
  moves one — import, export, the dev fixture — has to move its bytes with it,
  and the type system is what enforces that (`PortableInvoice`).
