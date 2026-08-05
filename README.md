# Invoice Maker

A local-first invoice editor. Everything lives in the browser's IndexedDB —
there is no server, no account, and no network call in the critical path.
Invoices are edited on an A4 canvas that mirrors the PDF, exported through
react-pdf, and can carry PDF annexes that are merged and stamped into the
exported file.

`CONTEXT.md` defines the vocabulary (invoice, annex, slot, variant, acronym
sequence, minor units, …). Read it first — the words are used precisely.
`PLAN.md` is the original design and remains authoritative for product
decisions. `docs/adr/` records the decisions that a fresh reading of the code
would otherwise re-litigate.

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
packages/storage     StorageAdapter port + Dexie/in-memory implementations
packages/templates   slot variants: html/ (editor) and pdf/ (react-pdf)
packages/pdf         export pipeline: react-pdf render → pdf-lib merge/stamp
apps/web             the application
  src/data/          the only path to stored state
```

The dependency direction is one-way: `core` knows nothing about the others,
`templates` and `storage` depend only on `core`, and `apps/web` depends on all
of them.

## Invariants

These are load-bearing and several are invisible in the code they constrain.
Breaking one usually still compiles and still passes tests.

1. **`packages/core` imports nothing from React or the DOM.** It runs in a Web
   Worker today and in Electron main later. (`Blob` in `Attachment.data` is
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

6. **`packages/pdf` and the export worker stay DOM-free** beyond what react-pdf
   and pdf-lib need. `workerShim.ts`'s `window ??= globalThis` is load-bearing
   and must be imported first.

7. **Every PDF export path must survive any Unicode.** The annex banner embeds
   Inter via fontkit and substitutes codepoints it cannot draw. A title must
   never be able to fail an export.

## Testing

`pnpm test` runs vitest over `packages/*/src/**/*.test.ts` — node-only, no
jsdom, no component tests. The browser is verified by driving it directly (see
the walkthrough in the remediation plan) rather than by simulating it.

Four of the defects this codebase has had were invisible to both the type
checker and to code reading: autosave dying permanently after one failure,
`computeTotals` throwing on a credit line, the WinAnsi encoding crash, and
rotated-page band placement. All four typechecked and built cleanly. **When you
doubt something here, run it.**
