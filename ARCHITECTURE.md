# Inevoice — architecture

How the code is built today, and the invariants it must keep. The project's
front page is [`README.md`](README.md); this file is for people changing the
code.

Inevoice is a local-first invoice app for people who work alone — freelancers, solo
entrepreneurs, independent contractors — and bill companies. No account, no
server in the critical path: the data lives on the user's machine and the app
works offline.

It is built around three things:

- **Word-like editing** — the invoice as real pages, edited in place.
- **Canva-level design** — easy, varied, good-looking customisation.
- **Spreadsheet power** — a grid view for fast entry, paste, custom columns
  and formulas.

Hence two views of the same invoice: the **Page view** and the **Sheet view**.

**Status: alpha.** What runs today is the web app: the Page view on Typst
(WASM, in a worker), an engine in a worker that owns the data (IndexedDB),
issuing with stored PDFs, backups. [`PLAN.md`](PLAN.md) is the path from here
to a downloadable Electron alpha on macOS, Windows and Linux plus an offline
web app.

| File | What it is |
|---|---|
| [`README.md`](README.md) | The project's front page: what Inevoice is, screenshots, getting started. |
| [`CLAUDE.md`](CLAUDE.md) | How to work in this repo — priorities, standards, workflow. Read first. |
| [`CONTEXT.md`](CONTEXT.md) | Vocabulary and the domain rules every rewrite must keep. |
| [`PLAN.md`](PLAN.md) | The work plan: tasks, order, status, decisions. |
| [`spikes/typst/`](spikes/typst/) | The rendering-engine spike and its measurements (no longer built: it ran on the deleted v2 model). |

## Running it

```bash
pnpm install
pnpm dev          # Vite dev server on :5173
pnpm test         # vitest, in Node (one file in jsdom)
pnpm typecheck
pnpm build        # the web app (apps/web/dist) and the desktop app (apps/desktop/dist)
pnpm start:desktop  # the desktop app, as last built (Electron)
```

The desktop app (`apps/desktop`, task DT1) runs what `pnpm build` built:
`pnpm --filter @inevoice/desktop build:dev-tools` builds it with the
development tools in (Developer › Seed the worked example, which wipes the
library file and seeds the worked example; `__seedFixture()` in its
DevTools does the same). Its library is
`~/Library/Application Support/Inevoice/library.sqlite` on macOS (the app's
data folder elsewhere), a SQLite file any SQLite tool opens; its log is
`~/Library/Logs/Inevoice/inevoice.log` — main's, the utility process's and
the window's console in one place.

Timings are taken on a performance build: `pnpm --filter @inevoice/web
build:perf` (production React with the development tools below), served by
`pnpm --filter @inevoice/web preview`.

In development, `__seedFixture()` in the browser console wipes the library and
seeds the worked example (`apps/web/src/dev/seed.ts`): it deletes
`"inevoice"`, reloads, and sends the business, both clients, LS-001 (26 lines,
two annexes with real PDFs, a payment) and a 300-line draft through the
engine's commands. Close other tabs first. It is excluded from production
builds. `#/bench` (development) is the render benchmark.

## Layout today

```
packages/core        the data model and domain functions: record/ (business,
                     client, document, lines, payments, totals, EN 16931 map),
                     design/, assets/ (hashes), issued/, operations/ (op log
                     shape, hybrid logical clock), issuing/ (series, issue
                     checks, credit notes), format/ (money, dates, labels),
                     formula/ (the formula language, computed columns)
packages/storage     the storage port: port.ts, rules.ts (every rule, once),
                     memory, IndexedDB and SQLite (node:sqlite; desktop,
                     `@inevoice/storage/sqlite`) adapters, one contract
                     suite; the tables include the user's saved designs (DS1)
packages/engine      the engine: commands, op log, undo, subscriptions,
                     issuing, archives; the view↔engine protocol, EngineClient
packages/formats     what leaves and comes back: the backup and the .invoice
                     package (its own small zip container); CSV read and
                     written, and the first sheet of an .xlsx (table.ts, xlsx.ts)
packages/document    the design model and saved-design records, the record view,
                     the Typst program, starter designs, the theme editor's
                     curated options and contrast checks, bundled OFL fonts (fonts/)
packages/render      the render module: typst.ts (WASM) host, its worker,
                     RenderClient (latest-only, worker recycling), SVG patching
packages/pdf         PDF files from Typst pages: annexes stamped and merged,
                     the PDF as sent, cut back into parts (pdf-lib)
packages/ui          the views (React), talking only to the engine: app/
                     (shell, Home, clients, business, backup; "This
                     computer" — desktop only, lazy, over the
                     `ComputerLibrary` the desktop provides), page/ (the Page
                     view: canvas, in-place editor, line tools, annexes, issue,
                     the Design tab — the theme editor),
                     sheet/ (the Sheet view: grid, keyboard, Columns panel,
                     import from CSV/XLSX and export to CSV)
apps/web             the web application: Root, the engine and render workers,
                     names, the dev seed (the worked example itself is
                     `@inevoice/ui/dev`, shared with the desktop)
apps/desktop         the desktop application (Electron, DT1): main (windows,
                     menu, the app protocol, the utility process's life,
                     settings.json, the folder chooser),
                     preload (the `window.inevoice` bridge), utility (engine +
                     SQLite + issue renderer, snapshots, the issued-PDF
                     folder — DT2), renderer (the same packages/ui;
                     the page's render worker); build.mjs
spikes/typst         rendering-engine spike (not built; see its README)
```

On the desktop the processes are: **main** (Electron's: windows, menu, the
`inevoice://app` protocol, starting the utility process), the **window**
(sandboxed renderer: the UI and the page's render worker) and the **utility
process** (Node: the engine, the SQLite library, issuing's renderer). The
window's engine traffic goes over a `MessageChannelMain` port straight to
the utility process; main only hands out the ports.

Dependencies point one way: `core` knows nothing of the others; `document`
depends on `core`; `storage` on `core` and the design model
(`@inevoice/document/design`: it parses saved designs, and imports nothing
else of `document`); `formats` on `core` and `document`; `engine` on those; `ui` talks to
the engine and the renderer; `apps/web` wires them.

## Invariants of the current code

Load-bearing, and several are invisible in the code they constrain: breaking
one usually still compiles and passes tests. They hold until `PLAN.md` replaces
the part they protect — when a task removes one, it removes it here too.

1. **`packages/core` imports nothing from React or the DOM.** It runs in a
   worker today and in a Node utility process later. (`Blob`, `crypto` and
   `structuredClone` are tolerated — they are global in Node ≥ 19 and in
   workers.)
2. **Only the engine touches storage.** Views reach data through
   `EngineClient` (`useQuery`, `useCommand`); a screen that needs clients or
   the business asks for `directory`, never `register` — the register is
   every document's summary (10,000 with a long history) and is resent
   whenever any document changes, so only Home may subscribe to it; the port guards the model's
   rules itself (invariant 21), and which records a command writes is the
   engine's.
3. *(Retired with v2, V1: TanStack Query.)*
4. *(Retired with v2, V1: the templates' split entries.)*
5. *(Retired with v2, V1: layout constants shared by two renderers.)*
6. **`packages/pdf` stays DOM-free.** It runs in the render and engine
   workers and in Node; `merge.ts`'s font loader branches on `file:` versus
   http(s) so it also runs in the tests — keep both branches the same shape.
7. **Every PDF export path survives any Unicode.** The annex banner embeds
   Inter via fontkit, **whole** (`subset: false` — pdf-lib's subsetter emitted
   glyphs without outlines), and substitutes codepoints it cannot draw.
8. **An annex's bytes are never on the document.** The document names its
   asset by hash; the bytes are stored once, apart (invariant 21).
9. **An annex's letter is its position** in `Document.annexes`
   (`annexLetter(index)`): citations, the annex list and the banners agree
   because nothing stores one.
10. *(Retired with v2, V1: react-pdf's bottom margins.)*
11. *(Retired with v2, V1: the editor's page count is now the layout's own.)*
12. *(Retired with v2, V1: client acronyms.)*

### The model (`@inevoice/core`)

13. *(Retired, V1: v3 was kept behind its own entry while v2 lived.)*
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
17. *(Retired with v2, V1: MGA and MRU are counted in hundredths, ISO 4217's.)*
18. **The code lists are append-only**: currencies, countries, units, VAT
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
    for the Web Lock named in `apps/web/src/names.ts`; only the holder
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
    freeze them; saved designs hold them): append, never rename or remove —
    or bump `DESIGN_VERSION` and read the older shape. A new starter's id
    goes into `STARTER_DESIGN_IDS` too (a saved design may never take one),
    and a new family into `FONT_FAMILIES`, `BUNDLED_FONTS` (render), the
    preview list in `DesignPanel.tsx` and the program's `frame-metrics`
    (invariant 30), in 400–700, or a pairing using it prints in a fallback.
30. **Every family's text box is Inter's: ascender to descender, 1.21 em**
    (`frame-of` in the program sets `top-edge` and `bottom-edge`). The Page
    view lays inputs over field boxes; with Typst's default edges they would
    be cap-height tall. A family with a taller box is centred in Inter's, so
    a font pairing never moves a line or adds a page (before DS2 every
    other pairing set LS-001 on 3 pages, not 2). Each family's ascender and
    descender are in `frame-metrics`: a family missing there takes Inter's
    and its lines grow again — `render.test.ts` runs the pagination series
    in every pairing against Inter's page counts.

51. **A view or a worker never picks a design: the engine does.** The page,
    the PDF export and issuing take the design from the engine — a draft's
    from `DocumentView.design` (`resolveDesign`: the saved design, else
    the starter), an issued document's from its snapshot, and the issue
    renderer gets it as `render`'s `design` argument. A call to
    `starterDesign(doc.designId)` in a view or a worker compiles and shows
    the starter instead of the user's design (it did, before DS1).
52. **Every bundled design family is in every render worker.** A worker
    takes fonts only at start (invariant 46), so changing a design's fonts
    is one render only because each worker already has them all
    (`BUNDLED_FONTS`: six families and Noto Sans Arabic, 400–700, 9.1 MB of
    TTF; precached). Moving a family to on-demand loading would make a font
    change a new worker — seconds, not one render.
53. **A design always prints the title, the number, both parties, the lines
    and the totals, and has one lines table and one totals block.**
    `DesignSchema` refuses a design that hides or drops one (DS2), so the
    engine refuses the edit and storage the record; the layout editor offers
    "Hide" only where `canHide` holds. The page editor places "Add line" by
    the one table's end (`items.end`).
54. **A design edit coalesces only a number or a string.** `editDesign`
    joins a value dragged or typed (a slider, a colour, a name) to the step
    before it on the same path; any other value — an object, an array, a
    boolean: a pairing, a tone, a layout move, a toggle — is its own undo
    step, so a quick second move is never undone with the first.
55. **A logo and a signature are the business's; a picture is the
    design's; issuing freezes them all into the issued design.** An image
    block names `logo`, `signature` (the business's, by asset hash — so a
    starter prints the user's) or a `picture` with its own asset hash. A
    draft's page reads the business's images live; `freezeImages` turns
    them into pictures at issue, so an issued page and its PDF never
    change with the logo. Storage refuses a business, a design or an
    issued record (its frozen design included) that names an asset it does
    not hold, and deleting an asset any of them names (`namesAsset`).
56. **An image reaches the compiler at a path named by its hash**
    (`imagePath`: `/assets/<sha256>.<ext>`), so a path never comes to mean
    other bytes: each render worker is sent each image once and keeps it
    across compiler resets (`RenderClient` counts what each worker has).
    Images are stored as printed: rasters over 2000 px scaled down, GIF and
    WebP redrawn as PNG, SVG kept (`imageImport.ts`).
57. **A QR that cannot print keeps its room in the PDF; a missing image
    takes none.** While editing, a QR's place is outlined with why it
    cannot be made; in print the same box is laid out undrawn — the Page
    view is the PDF (invariant 44), page breaks included. A logo or
    signature the business has not set takes no room on the page nor in the
    PDF (DS4: a starter with a logo block must not leave a gap on every
    logo-less invoice); the Layout panel says it is missing. Nothing that
    exists only while editing may take room: the table's end marker
    (`items.end`) sits inside the table's block for that reason. The QR
    encoder is given to `recordView` (`ViewOptions.qr.draw`), never
    imported by it: it loads only where a design has a QR, off the first
    screen.
58. **A number column is never narrower than its values' longest word.**
    The items table narrows its other columns together so the item column
    keeps room, but each keeps the width of its longest unbreakable value
    (one measure a column): a long amount (rupiah, dong, a big total) never
    prints over its neighbour. Since DS4 the item column may get less than
    a third when a dozen columns print.
59. **A choice made in one click is its own undo step** — a design picked in
    the gallery, a currency, a language, a paper size (`CHOICE_FIELDS`),
    however quickly the next follows; typed values still coalesce.

### The render module (`packages/render`)

31. **Every render of a session goes through `renderSvgDiff`, and the page
    loads `@inevoice/render/base.css`.** Starting from `renderSvg` drops
    glyphs first used later ("rig" printed "ri"); without the stylesheet the
    selection layer prints over the glyphs. A whole SVG comes only from a
    fresh session (`full`, another document, a new worker).
32. **The render worker is disposable.** typst.ts never frees Typst's memo
    caches (`compiler.reset()` does not either: measured 2026-11-17, the
    heap grows the same), so `RenderClient` replaces the worker when its
    WASM memory passes the limits — by a spare it started and warmed past
    the soft limit, so the swap is one whole render, not a cold start.
    Nothing may live only in the worker, and a message to a worker must
    be one a spare can be given again (`spawn`'s `init`).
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

39. **Every error reaches `reportError`, and the user.** Regions render
    inside an `ErrorBoundary`; a new screen or panel gets one. A command
    refusal is reported by `useCommand` unless its caller words it itself
    (`ownsErrors`) — then it must. Nothing is caught and dropped: a `catch`
    either recovers, tells the user, or reports.

40. **The service worker precaches every file the app runs on, and no tab
    is reloaded under its user.** A new file the app fetches at run time (a
    font, a WASM, a worker) must match `workbox.globPatterns` in
    `apps/web/vite.config.ts`, or the app breaks offline. An update waits
    for a tab's "Reload", which waits for that tab's commands
    (`EngineClient.settled()`, at most 10 s) and covers the page; other
    tabs are told the app was updated and offered the same (the library
    would reload them: `onNeedReload` stops it).

41. **Many cells are one command.** A paste, a fill down or a range
    cleared in the Sheet view is one `editLines` — one change, one undo
    step, all or nothing. A new grid action that touches several cells uses
    it, never a loop of `set`s.
42. **Pages far from the screen are hidden with `visibility`, nothing
    else — and `cullPages` never reads layout.** `PageCanvas.cullPages`
    sets an attribute a patch resets, so it is re-applied after every
    render; never remove or reorder page groups to window them (decision
    23). It runs right after a patch, when every page has just lost its
    `visibility`: reading `scrollTop` or `clientHeight` there lays the
    whole document out with all pages visible (402 ms a keystroke at 300
    lines, against 148). The scroll position comes from `scrollAt`, kept by
    the scroll and resize events. typst.ts's text-selection layer (the
    `foreignObject`s in `.pv-stage`) is not drawn.
43. **A computed cell is never stored, and driven fields follow every
    edit.** The schema refuses a stored cell for a column with a formula;
    `computedCells` (core) is the one way to read one — the sheet, the page
    and the drive all call it, so a blank-or-0 rule lives in one place.
    `Engine.editDocument` runs `applyDrivenFields` after **every** document
    edit, inside the same recipe, so a driven quantity or price is one
    change and one undo step with whatever moved it; a new path that
    writes a document's lines outside `editDocument` (an import, sync) must
    run it too, or the stored field drifts from its column. A change to a
    column that touches its cells (a type, a formula) is one `editColumn`,
    never a `set` on the column followed by cell edits.

44. **The Page view is laid out exactly as the PDF.** `recordView`'s edit
    mode may differ from print only in ways that take no room: an empty
    value on a line that prints anyway is an affordance in edit and the
    same text hidden (`ghost`) in print; an empty optional line or block is
    left out of both, unless it is the one field being added (`open`). A
    new affordance that adds a line, or a print path that drops a ghost,
    makes the Page view paginate differently from the PDF —
    `render.test.ts` ("the Page view is laid out exactly as the PDF") holds
    it for every starter design.
45. **History shortcuts go through `historyKey`.** On a non-Latin layout
    `KeyboardEvent.key` is the layout's letter: a handler that compares it
    with "z" lets Cmd/Ctrl+Z through to the field's own undo, which undoes
    text the engine already holds.
46. **Fonts loaded on demand are named to Typst only once loaded.** The
    program's fallback list ends with `/fonts.json`'s families, written by
    the host from the fonts it was started with: naming a family it does
    not have makes Typst warn on every render. A worker takes a font only
    at start, so loading one means a fresh worker (`RenderClient`);
    issuing makes the same choice (`font-plan.ts`), so the PDF prints what
    the page showed.

47. **The page's SVG is sized from its own viewBox, in the same task as
    every patch** (`sizeSvg`). typst.ts rounds the viewBox up to whole
    points: an SVG sized from the page size the renderer reports is shrunk
    to fit and centred, so every field box drifts from its text (10 px at
    the ends of a 300-line document). And a patch rewrites the root's
    `style`: sized later (a React effect), a frame paints the page at its
    intrinsic size — a flash on every keystroke.

48. **Text from another program is read with that program's locale, never
    the app's.** A paste or an imported file writes `1 234,50` or
    `1,234.50`, `17/04/2026` or `04/17/2026`: such text goes through
    `readCell` (`sheet/importTable.ts`), which makes it canonical with the
    decimal mark and date order the cells themselves show (sniffed, and in
    the import dialog correctable) before a column's codec reads it. A
    column's `edit.kind` says which cells need it — a new typed column must
    set it. `normalizeNumber` takes a grouping mark only in threes, so
    `1,5` read with a decimal point is refused, never fifteen.
49. **A CSV the app writes is safe to open and keeps identifiers whole.**
    Everything written goes through `writeCsv` (`formats/table.ts`): UTF-8
    with a BOM, a cell that would start a formula (`= + - @`, tab, CR)
    behind an apostrophe, a run of digits of 12 or more or with a leading
    zero behind a tab (Excel then keeps a 24-digit RIB as text), numbers
    in the chosen layout's decimal mark (`CSV_LAYOUTS`: French Excel wants
    `;` and `1234,50`). Checked in Excel (French, macOS) on 2026-11-17. An
    import of many records is one command: lines are one `editLines`,
    clients one `importClients` — all or nothing, one undo step.
50. **`core`, `document`, `engine`, `storage` and `formats` declare
    `"sideEffects": false`, so a module in them must do nothing when
    imported** — no registration, no global, no polyfill at the top level.
    The bundler then keeps only what is used: the main thread imports
    `EngineClient` from the engine's index, which also exports `Engine` →
    `@inevoice/storage` → Dexie; without the flag all of it rode on the
    first screen (176.6 kB gzip with the chunks it preloads; 140.8 kB with
    it, 2026-11-17). Code that must run on import belongs in `apps/web` or
    `ui`, which keep side effects. `evals/bundle.check.ts` holds the size
    in the gate. Views only the desktop shows (`ThisComputer.tsx`) load
    lazily behind `useComputer()`, so the web never fetches them.

### The desktop (`apps/desktop`, DT1)

60. **Main never carries data.** It hands each window one end of a
    `MessageChannelMain` and the utility process the other; every engine
    message goes over that port. A utility process that dies is started
    again and every window gets a new port; the views resend what was
    unanswered (applied once, by command id). Main's own IPC (connect, quit,
    the dev reset) is refused from any frame but the app's top frame, and
    the utility process's control messages are parsed by
    `shared/messages.ts`.
61. **A Blob never crosses an Electron port as itself.** It arrives as
    `null`, silently (Electron 45). `portTransport` (`@inevoice/engine`)
    carries the Blobs of a `command` and a `result` as bytes, in order with
    the messages around them; a new message that can hold a Blob must be
    added to its `carriesBlobs`.
62. **Every response of `inevoice://app` carries the app's CSP; only the
    render worker's script adds `'unsafe-eval'`.** typst.ts 0.7's compiler
    builds functions from strings at start, so without it no page can be
    drawn — but every test passes, and so does the web, which has no
    policy. The worker is told by its file name (`render.worker-*.js`,
    `policyFor` in `main/protocol.ts`): renaming `render.worker.ts`, or a
    second entry with that name, changes who may evaluate strings. The
    desktop eval draws LS-001 to catch it.
63. **The menu has no Undo or Redo item.** A menu item with Cmd+Z takes
    the key before the page and runs Chromium's text undo, not the
    engine's (invariant 45); likewise no zoom items (Cmd+=/− are the Page
    view's).
64. **One app, one writer of the library file.** A second launch focuses
    the first (single-instance lock): two engines would each hold the
    library in memory and write over each other. Quitting asks every
    window to settle its commands (at most 3 s), then the utility process
    awaits `idle()` and closes the file before it exits (killed after 5 s).
65. **Code the utility process runs never finds a file by
    `new URL(path, import.meta.url)`.** A browser bundle rewrites that URL
    to the emitted file; the Node bundle does not, and the path is wrong.
    Such bytes come from the caller (the banner font, `sentPdf`'s
    `bannerFont`) or by `?url` (fonts and WASM, read from the utility's own
    `assets/`). Issuing failed this way (DT1; the desktop eval issues
    LS-001).
66. **A snapshot never waits for the engine, nor the engine for it.**
    The utility process copies the library with `node:sqlite`'s `backup()`
    from a read-only connection of its own, in one step (`rate` =
    2^31 − 1: Electron's Node 24 refuses `-1`, which Node 22 — the tests'
    — accepts), on Node's thread pool; in WAL mode that step reads one
    committed state while the engine writes on. Copying through the
    engine's own connection, or in many steps, would see a transaction
    the engine holds across `await`s, or restart on every write.
67. **Restoring a snapshot carries in what was issued since.** The
    library is replaced by an older copy of itself, so every document
    the replaced library holds issued and the snapshot lacks (or holds as
    a draft) comes back with its issued record, PDF as sent, payments,
    client and business (`Engine.carryIssued`): an invoice that was sent
    never vanishes and the numbering keeps no gap. Swapping the file alone
    loses them (the desktop library eval fails).
68. **Nothing in the snapshots folder is deleted but by the count kept.**
    The library a restore replaces is kept (`before-restore-…`, or
    `unreadable-…` with its `-wal`, never listed, never pruned). A
    corrupt library is checked read-only: a read-write open of a file
    that is not a database deletes the `-wal` beside it. A snapshot is
    checked read-write: a read-only connection to a WAL file leaves
    `-wal`/`-shm` behind (both probed).
69. **Main shows a folder; it never opens one.** "Show in Finder" is
    `shell.showItemInFolder`, on main's own paths (the snapshots folder,
    the chosen PDF folder from `settings.json`): `openPath` on a path an
    edited settings file names would launch an app bundle.

### The database's name

19. **The app's IndexedDB database is `"inevoice"`.** The engine worker,
    holding the engine lock, deletes what earlier builds left before it
    opens it (`apps/web/src/names.ts`): `"inevoice-next"`, and `"inevoice"`
    itself when it is v2's — told by the asset-bytes store a library has and
    v2's never had. Nothing is read or moved (PLAN decision 18); until the
    first public alpha a change may start `"inevoice"` afresh, and says so.

### The storage port (`@inevoice/storage`)

In the code since M3; the engine (M4) is its only user.

20. **`IndexedDbStorage(name)` has no default name.** The app names its
    database; each test opens a fresh one. Likewise `SqliteStorage(path)`:
    the desktop's is `<userData>/library.sqlite`; tests use `":memory:"`.
    The SQLite adapter plans and writes a changeset inside one
    `BEGIN IMMEDIATE`; a SQLite transaction survives `await`s, so 22 is
    Dexie's alone. Records are stored as JSON (every record is JSON by its
    schema); the columns beside `value` are copies kept for keys and
    indexes, never read as the record.
21. **Every rule of `apply` is in `rules.ts`, once.** An adapter supplies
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

- **The evals** (`evals/`, `pnpm eval`, part of the gate) are regression
  checks of what only a real browser shows: Playwright drives the
  production build (`apps/web/dist`, served by `vite preview` on :4174) in
  the installed Google Chrome, each test in a fresh profile that restores
  `evals/.fixtures/library.zip` through the Setup screen (built first by
  `evals/fixture.build.ts` from the worked example). Each eval is a defect
  the owner saw, checked by its symptom, and was proved by putting the
  defect back. Today: no frame of the page painted at another size while
  typing, field boxes on their text across a 300-line document, one undo
  step for an IME composition, Cmd/Ctrl+Z from a non-Latin layout, two
  fields undone one at a time. `desktop.eval.ts` launches the built
  desktop app (`apps/desktop/dist`, macOS) in a profile of its own: LS-001
  drawn under the CSP, edited, undone and kept over a restart; LS-001
  issued by the utility process; the security baseline seen from the page.
- **`pnpm perf`** (`evals/*.perf.ts`, not in the gate) measures the
  budgets on the production build in Chrome, plain and at 4× CPU, and
  writes them to `evals/.perf/`: `budgets.perf.ts` (register, Sheet view,
  typing at 300 lines), `design.perf.ts` (each theme-editor control on
  LS-001), `desktop.perf.ts` (the desktop's cold start to a usable Home). The CPU throttle seems to slow the page's thread more than the
  render worker's: 4× hardly moves the compile-bound times measured so far.
- `packages/storage/src/contract.test.ts` is the port's contract: every
  case runs against every adapter in its `adapters` list, through
  `StoragePort` alone — memory, IndexedDB and SQLite (DT1) all run it. Each
  data-guarding rule was checked by mutation (the M3 log lists them).
- `packages/render/src/export.test.ts` lays out LS-001 with the WASM Typst
  the web ships, merges real annexes and reads the result back with pdf.js —
  page order, citations, banners, glyph outlines. It writes what it made to
  `packages/render/.artifacts/` (gitignored) so you can open and look.
- `packages/document/src/render.test.ts` renders 0–40 lines in each starter
  design: page breaks go wrong only at particular lengths.
- `packages/formats/src/archive.test.ts` carries a 200 MB backup out and back
  in and checks memory stays flat; it is the slow one.
- The totals have property tests (fast-check) in
  `packages/core/src/record/totals.property.test.ts`. Every generated document
  is asserted schema-valid rather than filtered, and coverage counters fail the
  run if a case (credit lines, zero subtotal, discount above the subtotal,
  exponents 0/2/3) never came up.
- Some tests are **type-level** — `@ts-expect-error` for documents that must
  not compile, `expectTypeOf` in `packages/core/src/types.test.ts` to hold each
  hand-written type to its schema. Vitest does not check them; `pnpm
  typecheck` does.

## License

Apache License 2.0 — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
Third-party fonts and libraries keep their own licences.
