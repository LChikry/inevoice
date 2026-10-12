# Invoice Maker

A local-first invoice editor. Everything lives in the browser's IndexedDB —
there is no server, no account, and no network call in the critical path.
Invoices are edited on an A4 canvas that mirrors the PDF, exported through
react-pdf, and can carry PDF annexes that are merged and stamped into the
exported file.

`CONTEXT.md` defines the vocabulary (invoice, annex, slot, variant, acronym
sequence, minor units, …). Read it first — the words are used precisely.
`PLAN.md` is the original design and remains authoritative for product
decisions; its *data model* section is a snapshot of where things started, and
`docs/adr/` is where it has since moved (annexes in particular: ADR-0009).
`docs/adr/` records the decisions that a fresh reading of the code would
otherwise re-litigate.

## Running it

```bash
pnpm install
pnpm dev          # Vite dev server on :5173
pnpm test         # vitest, node-only
pnpm typecheck
pnpm build
```

In development, `__seedFixture()` in the console wipes the database and seeds
a worked example (two clients, a multi-page invoice with annexes, a credit
line). It is excluded from production builds.

## Layout

```
packages/core        domain model, money, numbering, schemas, import policy
packages/storage     StorageAdapter port + Dexie/in-memory implementations,
                     autosave and annex staging
packages/templates   slot variants: html/ (editor) and pdf/ (react-pdf)
packages/pdf         export pipeline: react-pdf render → pdf-lib merge/stamp
apps/web             the application
  src/data/          the only path to stored state
  src/pdf/           the PDF worker and the app's side of it
```

The dependency direction is one-way: `core` knows nothing about the others,
`templates` and `storage` depend only on `core`, and `apps/web` depends on all
of them.

## Invariants

These are load-bearing and several are invisible in the code they constrain.
Breaking one usually still compiles and still passes tests.

1. **`packages/core` imports nothing from React or the DOM.** It runs in a Web
   Worker today and in Electron main later. (`Blob`, in `AnnexBytes`, is
   tolerated — it is global in Node ≥18.)

2. **`apps/web` never touches Dexie, and never touches `StorageAdapter`
   directly — only `src/data/`.** Domain assembly belongs above the port, not
   inside it (ADR-0002).

3. **`@tanstack/react-query` is imported only under `apps/web/src/data/`.** No
   view knows the cache exists; the data module's interface is domain-shaped
   (ADR-0001).

4. **`@invoice-maker/templates`'s root export is HTML-only, and
   `@invoice-maker/templates/pdf` is a separate entry point.** This is the only
   thing keeping react-pdf out of the app's main chunk — it lives in the export
   worker's chunk instead. **Anything shared between the two registries must be
   type-only** (`src/variantSpec.ts`); a *value* module importing both halves
   collapses the split and roughly doubles the main bundle. Check
   `dist/assets/index-*.js` before committing a change to either registry.

5. **Shared layout constants live in `packages/templates/src/tokens.ts` and
   nowhere else.** Both implementations of a variant must read the same values,
   or the editor and the PDF drift (ADR-0006).

6. **`packages/pdf` and the PDF worker (`apps/web/src/pdf/pdfWorker.ts`) stay
   DOM-free** beyond what react-pdf and pdf-lib need. `workerShim.ts`'s
   `window ??= globalThis` is load-bearing and must be imported first. The two places that load a font —
   `templates/src/pdf/fonts.ts` and `pdf/src/merge.ts` — each branch on
   `file:` versus http(s), so the export path also runs in Node. That is
   environment detection, not DOM code, and it is what makes the export test
   possible: keep both branches, and keep them the same shape.

7. **Every PDF export path must survive any Unicode.** The annex banner embeds
   Inter via fontkit and substitutes codepoints it cannot draw. A title must
   never be able to fail an export. The banner font is embedded **whole**
   (`subset: false`): pdf-lib's subsetter produced glyphs with no outlines,
   and text extraction could not tell.

8. **Annex bytes are never on the invoice record.** An invoice lists its
   annexes; the PDFs live in their own table under (invoice id, annex id), and
   saving an invoice does not write one. Storage keeps them in step — bytes
   exist for an annex if and only if the stored invoice lists it — and offers
   no method that writes or deletes bytes on their own (ADR-0009). Anything
   that needs the bytes asks for them and carries them beside the invoice as a
   `PortableInvoice`.

9. **An annex's letter is its position** in `Invoice.annexes`, via
   `annexLetter(index)`. Nothing stores one.

10. **A schema constraint is one the editor already keeps.** `schema.ts`
    validates imports; a rule the editor could break would reject the user's
    own export on the way back in (ADR-0010).

11. **In a react-pdf variant, no block carries a bottom margin.** react-pdf
    moves a block to the next page when it fits but its bottom margin does
    not — and for the items table that was the *whole table*, leaving the
    header alone on page 1. The gap between two blocks is the leading space of
    the second (a top margin, or padding inside an unbreakable block). The HTML
    variants mirror it. `pagination.test.ts` is what notices (ADR-0011).

12. **The editor's page count is the renderer's.** `usePagination` asks the PDF
    worker; measuring the sheet is only the first guess and the fallback. Do
    not "improve" the measurement to stand in for the renderer — it cannot know
    the page-break rules (ADR-0011).

13. **A required field cannot be cleared.** `exactOptionalPropertyTypes` is on,
    and the editor's partial updates are `Patch<T>`, which accepts `undefined`
    only for optional keys. `Partial<T>` is the wrong type for an update: use
    `Patch<T>` with `applyPatch`/`patched` (ADR-0010).

## Testing

`pnpm test` runs vitest over `packages/*/src/**/*.test.ts` and
`apps/*/src/**/*.test.ts` — node-only, no jsdom, no component tests. The
browser is verified by driving it directly rather than by simulating it. What
is tested under `apps/web` is the logic that needs no browser: the worker
client and the latest-only scheduler behind the page count.

One test is not like the others. `packages/pdf/src/export.test.ts` renders the
real react-pdf document in Node, merges real annexes into it, and reads the
result back with pdf.js — page count and order, citations, footer index,
banners, and the glyph outlines of the banner font. It writes what it rendered
to `packages/pdf/.artifacts/` (gitignored); open those PDFs when you want to
*look* rather than assert.

`packages/pdf/src/pagination.test.ts` is the slow one (about 12 of the suite's
15 seconds): it renders the same invoice with 0 to 40 items in three layouts
and checks the *series* — a page-break defect only exists at particular
lengths, so no single invoice finds it.

The storage tests run every case against both adapters, and
`migrations.test.ts` opens a database built the way an older build declared it.

Several of the defects this codebase has had were invisible to both the type
checker and to code reading: autosave dying permanently after one failure,
`computeTotals` throwing on a credit line, the WinAnsi encoding crash,
rotated-page band placement, a pagination preview 33% too tall, every annex
banner being illegible, a refused date picker unmounting the app, and a
15-item invoice exporting with its whole table pushed to page 2. All of them
typechecked and built cleanly. **When you doubt something here, run it.**
