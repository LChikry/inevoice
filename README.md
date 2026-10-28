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
annexes, a credit line). It is excluded from production builds.

## Layout today

```
packages/core        domain model, money, numbering, schemas, import policy
  src/v3.ts          the v3 model, as `@inevoice/core/v3` — not yet used
                     by the app: record/ (business, client, document, lines,
                     payments, totals, EN 16931 map), design/, assets/, issued/,
                     operations/ (op log shape, hybrid logical clock)
  src/fromV2.ts      v2 → v3 conversion, as `@inevoice/core/from-v2`: the
                     one module that reads both models
packages/storage     StorageAdapter port + Dexie / in-memory adapters,
                     autosave and annex staging, the move from the
                     database's pre-rename name
  src/v3/            the v3 port, as `@inevoice/storage/v3` — not yet used by
                     the app: port.ts, rules.ts (every rule, once), memory and
                     IndexedDB adapters, the migration of the v2 tables
packages/templates   slot variants: html/ (editor) and pdf/ (react-pdf)
packages/pdf         export pipeline: react-pdf render → pdf-lib merge/stamp
apps/web             the application
  src/data/          the only path to stored state
  src/pdf/           the PDF worker and the app's side of it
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

In the code since M1; nothing in the app imports it yet.

13. **v3 stays behind its own entry.** The root export never re-exports it,
    and v3's own modules import nothing from v2 (only its tests do, to compare
    with it). The conversion between them is the third entry,
    `@inevoice/core/from-v2`, and only it imports both; storage's v3 port is
    `@inevoice/storage/v3`. The first task that imports v3 into the app
    checks `dist/assets/index-*.js`: today it is not in the bundle at all.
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
    exponent 2), so converting a v2 amount in either multiplies it by 20.
    v2's arithmetic in those two currencies is also wrong whenever a
    quantity is fractional or a percentage applies (10% tax on 100 gives 40);
    v3's is not.
18. **v3's code lists are append-only**: currencies, countries, units, VAT
    categories, tax-id schemes and media types. Stored documents and issued
    records hold these codes, and an issued record is parsed back against
    today's schema — so removing or renaming a code makes them unparseable,
    unless the same change migrates every record that uses it. A code that
    leaves its standard (a withdrawn currency, as BGN was) stays in the list.

### The database's name

19. **The IndexedDB database is `"inevoice"`; the pre-rename name stays in
    one place, `FORMER_DATABASE_NAME` in `packages/storage/src/dexie.ts`.**
    Every build before the rename (task Q0) kept everything in a database
    under the app's old name. `DexieAdapter`, opened with no name, moves it
    into `"inevoice"` before anything reads or writes: upgraded to v4 in
    place, then copied in one readwrite transaction together with a move
    record (`kv` key `moved-from:<old name>`, holding a fingerprint of what
    was copied) — unless that record is already there, or `"inevoice"` holds
    rows of its own, which are never merged into. Once the record is there
    the old database is never read again, only retired, so one this build
    cannot read (a newer build's) is kept rather than an error. The old
    database goes only after a check where nothing else can write: a
    versionchange transaction on it reads every row and, if they still match
    the record's fingerprint (or there are none), drops every store; then
    the storeless database is deleted — by the check that emptied it, never
    by another. One that does not match — an older build wrote to it after
    the move — is kept as it is, and the app says so once per load. So the old
    name is the one hit a search for it should find in code, and a rename
    sweep must leave it alone. It goes, with the move, only once no build
    that wrote it can still be in use — never silently: removing it early
    does not fail, it shows an empty app over data that is still on disk.
    The v3 adapter runs this same move first, unchanged
    (`moveFormerDatabase`), then its migration (invariant 23). `clearAll`
    keeps `moved-from:*` records: without them the old database would be
    copied into the emptied one again, or kept for good.

### The v3 storage port (`@inevoice/storage/v3`)

In the code since M3; nothing in the app imports it yet.

20. **The v3 tables are Dexie version 5 of `"inevoice"`, beside the v2
    tables, and only M4 opens it there.** Their stores are prefixed `v3_`
    (`clients` is v2's, and a store cannot be renamed). Opening it at v5
    converts the v2 rows (invariant 23), after which anything a v2 build
    still writes — and it can: its Dexie opens a later version's database
    as it is — lands in tables v3 no longer reads. So until the engine moves
    the app over (M4), only tests open a database at v5; the app's
    `DexieAdapter` stays at v4. The v3 code only ever reads the v2 tables.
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
    the reads and writes the rules and the migration make take a
    `Transaction` (`Scope`), so passing the database does not compile.
23. **`migrated:v2` in `v3_meta` is the only proof the v2 tables were
    converted.** It is written in the transaction that writes the converted
    records, with the report and a fingerprint of the rows converted; a
    database with it is never converted again, one with v3 records and no
    record is never converted into. Deleting it, with the v3 records, is how
    a conversion is redone. A later open compares the fingerprint and
    reports `v2Changed` when a v2 build saved since. **The v2 tables are
    the only copy of three things**: the rows the conversion skipped (the
    report lists them), the rows a v2 build saved after it (`v2Changed`),
    and the template presets. No task may drop the tables before each is
    carried into v3 (M5's importer, P1's saved designs) or resolved by the
    user; that task then drops this check, and Q0's move, with them.

## Testing

`pnpm test` runs vitest over `packages/*/src/**/*.test.ts` and
`apps/*/src/**/*.test.ts` — node-only, no jsdom, no component tests. The
browser is verified by driving it (see `CLAUDE.md`), not by simulating it.

- The storage tests run every case against every adapter;
  `migrations.test.ts` opens a database built the way an older build declared
  it. `move.test.ts` does the same for the move from the pre-rename database
  (v1, v4, a newer build's), failing it at each step — a write mid-copy, a
  read-back that differs, the flush after it, the delete — and with another
  connection in the way (a blocked upgrade, writes through a connection that
  blocks the delete), an empty or a full new database already there, and
  two tabs at once.
- `packages/storage/src/v3/contract.test.ts` is the v3 port's contract: every
  case runs against every adapter in its `adapters` list, through
  `StoragePort` alone — a new adapter (SQLite, DT2) is added there.
  `migration.test.ts` opens databases built the way v2 builds built them
  (the worked example, empty, v1, a 150-invoice library, MGA, rows v3
  cannot hold) and fails the conversion at each step: while hashing, inside
  its write, with v2 rows or v3 records written meanwhile, two tabs at once,
  and through the move from the pre-rename name. Each data-guarding rule
  was checked by mutation (the M3 log lists them).
- `packages/core/src/fromV2/convert.test.ts` converts the worked example's
  rows and holds each conversion rule; a property test feeds it arbitrary
  rows (it never throws, and everything it makes parses).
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
