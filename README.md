# Inevoice

A local-first invoice app for people who work alone — freelancers, solo
entrepreneurs, independent contractors — and bill companies. No account, no
server in the critical path: the data lives on the user's machine and the app
works offline.

It is built around three things:

- **Word-like editing** — the invoice as real pages, edited in place.
- **Canva-level design** — easy, varied, good-looking customisation.
- **Spreadsheet power** — a grid view for fast entry, paste, custom columns
  and formulas.

Hence two views of the same invoice: the **Page view** and the **Sheet view**.

**Status: alpha.** What runs today is a web prototype (React + IndexedDB, PDF
export through react-pdf). [`PLAN.md`](PLAN.md) is the path from here to a
downloadable Electron alpha on macOS, Windows and Linux plus an offline web app
— with radical changes to the data model, the renderer and the process layout.

| File | What it is |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | How to work in this repo — priorities, standards, workflow. Read first. |
| [`CONTEXT.md`](CONTEXT.md) | Vocabulary and the domain rules every rewrite must keep. |
| [`PLAN.md`](PLAN.md) | The work plan: tasks, order, status, decisions. |
| [`spikes/typst/`](spikes/typst/) | The rendering-engine spike and its measurements. |

## Running it

```bash
pnpm install
pnpm dev          # Vite dev server on :5173
pnpm test         # vitest, node-only
pnpm typecheck
pnpm build
```

In development, `__seedFixture()` in the browser console wipes the database and
seeds a worked example (two clients, a multi-page invoice `LS-001` with
annexes, a credit line). At `#/next` it seeds the v3 library instead
(`apps/web/src/next/seed.ts`): it deletes `"inevoice-next"`, reloads, and sends
the business, both clients, LS-001 (26 lines, two annexes with real PDFs, a
payment) and a 300-line draft through the engine's commands. Close other tabs
first. Both are excluded from production builds.

## Layout today

```
packages/core        domain model, money, numbering, schemas, import policy
  src/v3.ts          the v3 model, as `@inevoice/core/v3` — used by the v3
                     app at #/next: record/ (business, client, document, lines,
                     payments, totals, EN 16931 map), design/, assets/, issued/,
                     operations/ (op log shape, hybrid logical clock),
                     issuing/ (series, issue checks, credit notes), format/
packages/storage     StorageAdapter port + Dexie / in-memory adapters,
                     autosave and annex staging
  src/v3/            the v3 port, as `@inevoice/storage/v3`, used by the
                     engine: port.ts, rules.ts (every rule, once), memory and
                     IndexedDB adapters
packages/engine      the v3 engine (M4): commands, op log, undo, subscriptions,
                     issuing; the view↔engine protocol and EngineClient
packages/ui          the v3 app's views (React), talking only to the engine:
                     app/ (shell, Home, clients, business), page/ (the Page
                     view: canvas, in-place editor, line tools, annexes, issue)
packages/render      the render module: typst.ts (WASM) host, its worker,
                     RenderClient (latest-only, worker recycling), SVG patching
packages/document    the design model, the record view, the Typst program,
                     starter designs, bundled OFL fonts (fonts/)
packages/templates   slot variants: html/ (editor) and pdf/ (react-pdf)
packages/pdf         export pipeline: react-pdf render → pdf-lib merge/stamp
apps/web             the application
  src/data/          the only path to stored state
  src/pdf/           the PDF worker and the app's side of it
  src/next/          the v3 app at #/next (dev only): engine worker, root
spikes/typst         rendering-engine spike (not part of the app)
```

Dependencies point one way: `core` knows nothing of the others; `templates`
and `storage` depend only on `core`; `apps/web` depends on all of them.

## Invariants of the current code

Load-bearing, and several are invisible in the code they constrain: breaking
one usually still compiles and passes tests. They hold until `PLAN.md` replaces
the part they protect — when a task removes one, it removes it here too.

1. **`packages/core` imports nothing from React or the DOM.** It runs in a
   worker today and in a Node utility process later. (`Blob`, `crypto` and
   `structuredClone` are tolerated — they are global in Node ≥ 19 and in
   workers.)
2. **Only `apps/web/src/data/` touches storage.** Views never import Dexie or
   `StorageAdapter`; domain assembly ("deleting a client moves its invoices")
   lives above the port, in `data/commands.ts`, so every backend gets it free.
   The port guards only the consistency of its own rows. The v3 port
   (`StoragePort`) will be touched only by the engine (M4); it guards the
   model's rules itself (invariant 21), and domain assembly — which records
   a command writes — stays the engine's.
3. **`@tanstack/react-query` is imported only under `apps/web/src/data/`.**
   The data module's interface is domain-shaped (`useInvoice(id)` →
   `{ invoice, loading, notFound }`), so the cache can be replaced without
   touching a view.
4. **`@inevoice/templates`'s root export is HTML-only**;
   `@inevoice/templates/pdf` is a separate entry. That split is what
   keeps react-pdf out of the main chunk. Anything shared between the two
   registries must be **type-only** (`src/variantSpec.ts`) — a value import of
   both halves roughly doubles the main bundle. Check `dist/assets/index-*.js`
   after touching either registry.
5. **Layout constants shared by both renderers live in
   `packages/templates/src/tokens.ts` and nowhere else**, or the editor and
   the PDF drift. Nothing checks structural drift between the two
   implementations of a variant except looking at them.
6. **`packages/pdf` and `apps/web/src/pdf/pdfWorker.ts` stay DOM-free.**
   `workerShim.ts`'s `window ??= globalThis` is load-bearing and imported
   first. The two font loaders (`templates/src/pdf/fonts.ts`,
   `pdf/src/merge.ts`) branch on `file:` versus http(s) so export also runs in
   Node — keep both branches the same shape; the export tests depend on them.
7. **Every PDF export path survives any Unicode.** The annex banner embeds
   Inter via fontkit, **whole** (`subset: false` — pdf-lib's subsetter emitted
   glyphs without outlines), and substitutes codepoints it cannot draw.
8. **Annex bytes are never on the invoice record.** `putInvoice` writes the row
   and reconciles its annex bytes in one transaction; there is no method that
   writes or deletes bytes alone. The key is (invoice id, annex id) on
   purpose: an import duplicates a colliding invoice under a new id but keeps
   its annex ids. Anything needing bytes carries them as a `PortableInvoice`.
9. **An annex's letter is its position** in `Invoice.annexes`
   (`annexLetter(index)`). Nothing stores one.
10. **In a react-pdf variant, no block carries a bottom margin.** react-pdf
    moves a block to the next page when it fits but its bottom margin does
    not — for the items table that was the whole table. The gap between two
    blocks is the leading space of the second. `pagination.test.ts` checks the
    series 0–40 items in three layouts.
11. **The editor's page count is the renderer's.** `usePagination` asks the PDF
    worker; measuring the HTML sheet is only the first guess and the fallback.
    Do not refine the measurement into a rival — it cannot know the break
    rules.
12. **Acronyms are unique in storage**, not just in the form: Dexie's index is
    `&acronym`, the in-memory adapter enforces the same, `putClient` rejects
    with `AcronymTakenError`.

### The v3 model (`@inevoice/core/v3`)

In the code since M1; the v3 app at `#/next` (development builds only, M4)
uses it, and the production bundle does not contain it.

13. **v3 stays behind its own entry.** The root export never re-exports it,
    and v3's own modules import nothing from v2 (only its tests do, to compare
    with it); storage's v3 port is `@inevoice/storage/v3`. Nothing converts
    data between the models (PLAN decision 18). The first task that imports
    v3 into the app checks `dist/assets/index-*.js`: today it is not in the
    bundle at all.
14. **Decimals never pass through `Number`** on a money path. Quantities,
    rates and percentages are canonical decimal strings, read with `toScaled`;
    `Number(line.quantity)` compiles and brings binary floating point back.
15. **A v3 document is trusted only once `DocumentSchema` has parsed it.**
    Several of its rules span fields — unique ids, citations of annexes it
    lists, custom cells typed by their column, every computed amount within
    ±10^15 minor units — so a document assembled in code can typecheck and
    still be invalid. Whatever writes documents (the engine, M4) parses them.
    Payments are records of their own, so the bound on the paid amount and
    the balance spans records: **every path that writes a payment** —
    recording one, sync, import — runs `amountBoundProblem(document,
    payments)` with all of the document's payments, or a balance past 10^15
    stops being an exact number.
16. **An issued record comes only from `freezeIssuedRecord` or
    `parseIssuedRecord`**, which validate it with `IssuedRecordSchema` and
    deep-freeze the parsed copy. Only `freezeIssuedRecord` compares its totals
    with `computeTotals`; load must never do so, or a change to the totals
    rules would make records issued under the old ones unloadable. `IssuedRecord` is branded, so an object
    literal does not typecheck as one; a cast still would, and is the one way
    around the rule.
17. **MGA and MRU minor units differ between the models.** v2 counts fifths
    (dinero.js models them as base 5, exponent 1), v3 hundredths (ISO 4217's
    exponent 2): a v2 amount in either is not a v3 amount, so a test or a
    tool comparing the models multiplies it by 20. v2's arithmetic in those
    two currencies is also wrong whenever a quantity is fractional or a
    percentage applies (10% tax on 100 gives 40); v3's is not.
18. **v3's code lists are append-only**: currencies, countries, units, VAT
    categories, tax-id schemes and media types. Stored documents and issued
    records hold these codes, and an issued record is parsed back against
    today's schema — so removing or renaming a code makes them unparseable,
    unless the same change migrates every record that uses it (or, before the
    first public alpha, starts the database afresh). A code that
    leaves its standard (a withdrawn currency, as BGN was) stays in the list.

### The engine (`packages/engine`)

23. **The engine is the only writer of the v3 port, and the only owner of
    the v3 data.** Views send commands and subscribe to queries; they never
    hold a record as the truth (`packages/ui`'s inputs keep only what is
    being typed, and take any engine value that is not their own echo).
24. **A command from one view is applied in memory with no `await` before
    it** (`Engine.run`): that is what keeps two keystrokes in order. Only a
    *resent* command awaits a storage read first. An `await` added before
    `dispatch` reorders typing.
25. **One engine per origin** (PLAN decision 22): every tab's worker waits
    for the Web Lock named in `apps/web/src/next/names.ts`; only the holder
    serves, over the `BroadcastChannel` of the same name. An engine that
    stops serving awaits `idle()` before it releases the lock, or the next
    one loads the library without its last write. Every message crossing is
    parsed by `ToEngineSchema` / `FromEngineSchema`.
26. **A commit tells subscribers before it writes**, so a subscriber must
    never be able to stop the write: `notify` catches and rethrows on its
    own task.

### The design and Typst (`packages/document`)

27. **Nothing user-typed or design-supplied is ever Typst source.** The
    program `typst/program.typ` is fixed; designs and record views reach it
    as JSON (`/design.json`, `/data.json`). Splicing any string into the
    source would let a title run Typst code.
28. **The record view formats; the program only lays out.** Money, dates,
    labels and totals are computed in TypeScript (core), so a page cannot
    disagree with the rest of the app. A `calc` or a number format in the
    program is a second truth.
29. **Starter design ids, bundled font family names and every value a
    design can hold are stored** (documents name designs; issued records
    freeze them): append, never rename or remove — or bump
    `DESIGN_VERSION` and read the older shape.
30. **Text boxes run ascender to descender** (`top-edge`, `bottom-edge` in
    the program). The Page view lays inputs over field boxes; with Typst's
    default edges they would be cap-height tall.

### The render module (`packages/render`)

31. **Every render of a session goes through `renderSvgDiff`, and the page
    loads `@inevoice/render/base.css`.** Starting from `renderSvg` drops
    glyphs first used later ("rig" printed "ri"); without the stylesheet the
    selection layer prints over the glyphs. A whole SVG comes only from a
    fresh session (`full`, another document, a new worker).
32. **The render worker is disposable.** typst.ts never frees Typst's memo
    caches, so `RenderClient` replaces the worker when its WASM memory
    passes the limits; nothing may live only in the worker.
33. **Per-row and per-field Typst functions capture only small values.** A
    closure is memoised with its captures; one capturing `data` hashes the
    whole document per call and misses the cache on every edit.
34. **A page holds exactly what the worker last sent it, or asks again.**
    Renders draw every page — never a window: typst.ts 0.7's windowed diffs
    leave the page out of step with the session (stale pixels, then "no
    available resource for reuse" on every patch). `applySvg` puts page
    groups back in document order after a patch (`patchRoot` can misorder
    them; `pageOffsets` reads DOM order). The render client is the app's
    one: a page ignores results whose `docKey` is not its document's, and a
    page that could not apply a result (not mounted, patch threw) calls
    `resync()`, so the next render is whole. `patch.test.ts` holds a patched
    page equal to a whole render.
35. **An issued document's PDF is never made again.** Issuing stores the PDF
    as sent — its pages, then its annexes stamped — and every download of
    it is that file or a cut of it (`issuedFiles`). Only drafts are laid out
    for export. pdf-lib (merging, stamping, cutting) runs in the render or
    engine worker, loaded with the first export or issue, never on the page.
    The annex banner's face is `packages/document/fonts/Inter-600.ttf`,
    embedded whole (invariant 7's subsetter defect).
36. **Blobs are read in slices, never with `blob.stream()`.**
    `blobChunks` (core) reads `slice().arrayBuffer()` 4 MB at a time:
    Chrome failed the stream of a large IndexedDB-backed Blob in the
    engine's worker. Hashing past 8 MB, archive writing and reading all go
    through it, so memory stays one slice deep.
37. **Archives are written by `formats/src/zip.ts`, never by fflate's
    streaming `Zip`.** Its data descriptors make a reader scan stored bytes
    for signatures, which a PDF holds by chance. Every entry carries its
    size and CRC in its header; files go in by reference and come out as
    slices.
38. **An import writes one record per changeset, after the files.** One
    refusal (a number taken, a payment over the bound) never stops the
    rest; an issued document goes in only with its issued record, and one
    issued here is never replaced. Archive entries are checked one by one
    (`@inevoice/formats`), and only a file that is not an Inevoice archive
    is refused whole.

### The database's name

19. **The app's IndexedDB database is `"inevoice"`.** Builds before the
    rename (task Q0) used `"invoice-maker"`; a database left under that name
    is ignored — no build reads or moves it, because there was no data to
    carry (PLAN decision 18). Until the first public alpha a change may also
    start `"inevoice"` afresh, and says so.

### The v3 storage port (`@inevoice/storage/v3`)

In the code since M3; the engine (M4) is its only user.

20. **A v3 database is a database of its own, never `"inevoice"` before
    V1.** `IndexedDbStorage(name)` has no default name on purpose: the v2
    app holds `"inevoice"` (Dexie v4) until task V1 replaces it, and opening
    a v2 database with the v3 schema would destroy what the v2 app runs on.
    M4 opens `"inevoice-next"`; V1 moves the v3 app to `"inevoice"`,
    starting afresh (PLAN decisions 18, 19).
21. **Every rule of `apply` is in `v3/rules.ts`, once.** An adapter supplies
    reads of what it stores (`Stored`) and writes the plan `planChangeset`
    returns, in the same transaction; it never checks a rule itself, or two
    backends drift. The rules hold whatever writes: the engine, sync, an
    import. Issued records are parsed by `IssuedRecordSchema`, never
    compared with `computeTotals` — `freezeIssuedRecord` is issuing's
    (invariant 16). Asset bytes are hashed before a transaction opens:
    awaiting Web Crypto inside one lets it commit.
22. **Inside a Dexie transaction, read and write through the transaction**
    (`tx.table`), never the database (`db.table`). Dexie follows the current
    transaction across `await`s for only 100 microtask hops with no Dexie
    promise among them; the rules await many, and past that a call on `db`
    runs outside the transaction, which then commits early. It passes small
    tests: the contract suite's run of 250 clients is what catches it, and
    the reads and writes the rules make take a `Transaction` (`Scope`), so
    passing the database does not compile.

## Testing

`pnpm test` runs vitest over `packages/*/src/**/*.test.ts` and
`apps/*/src/**/*.test.ts` — in Node, no component tests. The browser is
verified by driving it (see `CLAUDE.md`), not by simulating it. One file runs
in jsdom: `packages/render/src/patch.test.ts`, because the property it guards
(a patched page equals a whole render) lives in the DOM typst.ts patches.

- The storage tests run every case against every adapter;
  `migrations.test.ts` opens a database built the way an older build declared
  it (the v2 schema's own upgrades, v1 to v4).
- `packages/storage/src/v3/contract.test.ts` is the v3 port's contract: every
  case runs against every adapter in its `adapters` list, through
  `StoragePort` alone — a new adapter (SQLite, DT2) is added there. Each
  data-guarding rule was checked by mutation (the M3 log lists them).
- `packages/pdf/src/export.test.ts` renders the real document in Node, merges
  real annexes and reads the result back with pdf.js — page order, citations,
  banners, glyph outlines. It writes what it rendered to
  `packages/pdf/.artifacts/` (gitignored) so you can open and look.
- `packages/pdf/src/pagination.test.ts` is the slow one (most of the suite's
  time): page-break defects exist only at particular lengths, so it renders a
  series rather than one invoice.
- The v3 totals have property tests (fast-check) in
  `packages/core/src/record/totals.property.test.ts`. Every generated document
  is asserted schema-valid rather than filtered, and coverage counters fail the
  run if a case (credit lines, zero subtotal, discount above the subtotal,
  exponents 0/2/3) never came up. One property compares v3 with v2's
  `computeTotals` wherever v2's float arithmetic is still exact.
- Some v3 tests are **type-level** — `@ts-expect-error` for documents that must
  not compile, `expectTypeOf` in `v3.types.test.ts` to hold each hand-written
  type to its schema. Vitest does not check them; `pnpm typecheck` does.

## License

Apache License 2.0 — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
Third-party fonts and libraries keep their own licences.
