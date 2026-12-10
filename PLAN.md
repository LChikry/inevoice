# PLAN.md — from prototype to a downloadable alpha

The work plan. Each task below is sized for one agent session and is written to
be picked up cold: read `CLAUDE.md` first (priorities, standards, workflow),
then the task. Words in **bold** are defined in `CONTEXT.md`.

**Goal of this plan:** a downloadable Electron alpha of Inevoice for macOS,
Windows and Linux, plus the same app as an offline web app — built on the
target architecture below, meeting the budgets in `CLAUDE.md`. Windows and
Linux update themselves; macOS tells the user an update exists. Builds are
unsigned or ad-hoc signed for now, and Windows also ships through the Microsoft
Store, which Microsoft signs (decision 9). Compliance packs come after the
alpha (Phase 8).

## How to use this plan

1. **Pick a task** whose status is `todo` and whose dependencies are `done`.
   Tasks in the same phase with no dependency between them can run in
   parallel — but two tasks that edit the same files must not.
2. **Work it** as `CLAUDE.md` › *Working a task* says: investigate → implement
   → review → verify live → close it.
   **Review is independent:** the agent that reviews a task is never the one
   that implemented it. Write the task's acceptance checks before
   implementation starts (its *Done when*, plus what the investigation
   adds); the reviewer checks the diff against them and `CLAUDE.md`, proves
   each defect with a probe, and its findings go back to the implementer
   until the reviewer says the task meets its checks. M1 was run this way —
   three review rounds, each of which found real defects (see the Log).
   When the owner asks one agent to do a task alone, it still writes the
   checks first, reviews its own diff against them before verifying live,
   and says in the log that the review was not independent.
3. **Close it here**, in the same change: set its status in the board, and add
   an entry to the *Log* at the bottom — date, task, what changed, what you
   measured, what you could not verify, follow-ups. If the task turned out
   wrong, fix the task text and say why in the log.
4. **Owner** marks a step only the owner can do (accounts, secrets, money,
   decisions). An agent reaching one stops and asks; it does not improvise.

**Reference machines.** Performance numbers come from the owner's Apple
Silicon Mac, measured twice: as is, and with Chromium CPU throttling at 4× as a
stand-in for a mid-range laptop. Report both. Budgets are in `CLAUDE.md` ›
*Performance*; task A1 calibrates them.

**Windows and Linux are tested in virtual machines** on that Mac (UTM,
VMware Fusion or Parallels), for function, never for timing — a VM's numbers
are not representative, so none is ever reported as a budget measurement. On
Apple Silicon those VMs are ARM (Windows 11 on ARM, ARM64 Linux): build
`arm64` targets to test natively, alongside the `x64` builds users will mostly
download (Windows on ARM also runs `x64` builds under emulation).

**No GitHub repository yet** (decision 14). Work and commit locally, running
the gate before every commit; tasks that need GitHub say so and wait.

## Hand-off — where the work stands (2026-12-10, after DT2)

Read this first if you are picking the plan up. Agents have run M2 → SV2 and
closed PV1–PV3 at the owner's request ("implement the plan; commit, review
and verify live as you go"); reviews were by review agents of the same
session, or by the implementing agent where the log says so — not
independent. Everything is on `main`; the gate is green (see the newest log
entry for the counts and the bundle). The app is the v3 app, at the root URL.

**Done:** M2, M4, M5, P1, P2 (the 300-line budget is open — see below), P3
on the web (desktop PDF/A needs the native compiler: DT10), V1, Q3, Q2, PV1–PV3, SV2, SV3,
SV4, DS1–DS4, DT1 (the desktop app: `pnpm build`, then `pnpm start:desktop`),
DT2 (snapshots and their restore, the issued-PDF folder, the schema version).
First-screen JS is 149.7 kB gzip (the entry and the chunks it preloads;
ARCHITECTURE invariant 50; 148.7 after DT1, DT2 added 1.0 kB — the error
screen's snapshot recovery; "This computer" loads lazily, desktop only);
the gate holds it under 150: **0.3 kB of room** — the next first-screen
addition needs a cut first (or a raised ceiling, argued in the log).
**Evals** (`evals/`, `pnpm eval`) are part of the gate: they guard the
defects that are major regressions or bad experiences, or that keep coming
back — not every defect (CLAUDE.md › Verifying, the owner's rule).

**Open, in the order they should be taken:**
1. *(Done 2026-11-16: CJK fonts on demand, decision 26 — see the log.)*
2. *(Done 2026-11-16: undo after an IME edit, the typing flash and the
   field boxes' drift — see the log; the owner confirmed the undo.)*
3. **300 lines while typing.** *(The ~1.5 s wait at each worker restart is
   gone since 2026-11-17: a warm spare takes over — ARCHITECTURE invariant 32.)*
   Edit → pixels is 133 ms median, p95 248 ms at 300 lines (harness, 1×);
   at 4× throttling 242 ms median, p95 859 ms. For A1: the compile.
4. Opening a 300-line document costs two long tasks (174 and 189 ms) —
   decision 23's first paint. For A1.
5. *(Done 2026-11-18, DS2: the unit column is a choice in the Design tab's
   "Lines and totals"; the starters still leave it off.)*
6. The `impeccable` critique ran on DS1's Design tab and the side panel
   (2026-11-17, 30/40; kept in the side-session notes folder, not the
   repo); the Sheet view, the register and the import dialog are still
   uncritiqued. Its P1s are DS2's (below).
7. *(Done 2026-11-17, DS1: Noto Sans Arabic now in 400–700.)*

**Browser-pane caution.** When the Claude window is not on screen the pane
runs as a background page: no animation frames, throttled timers. Timing
measured there is meaningless and rAF-based code (the bench) stalls. Check
`document.visibilityState` and count animation frames for a second before
any timed run; ask the owner to keep the window visible. Timings are taken
on a performance build — `pnpm --filter @inevoice/web build:perf`, then the
"web-build" preview: production React with `__seedFixture()` and `#/bench`
(run `pnpm build` afterwards: the gate's build has neither). The service
worker keeps serving the previous build to an open tab: unregister it and
clear the caches before measuring a new one.

**Also open (the owner asked on 2026-11-17 for these before DS1):** most
were done on 2026-11-17 (see the log: the perf harness, the warm spare).
Left: VoiceOver on the register, "Add to the page" and the import dialog
(the owner's); at 4× throttling, typing at 300 lines still waits over
500 ms for 7 keystrokes in 120 (the compile itself); the harness's search
timing in headless Chrome (below).

**Left by DT2 (2026-12-10; see its log entry).** (1) The native folder
dialog was not seen (the live run stubbed it). (2) Windows and Linux paths,
and MSIX's virtualised `userData` (DT8). (3) From the critique (26/40):
relative times ("2 hours ago"), an action button in the folder-problem
toast, an older snapshot to choose on the error screen (only the newest is
offered), long folder paths abbreviated, and undo for "Stop saving
copies". (4) VoiceOver on the card, the notice and the error screen
(owner's).

**Left by DT1 (2026-11-25; see its log entry).** (1) Windows and Linux:
not launched (CI waits on R0; the VMs are DT4's); the desktop evals skip
off macOS. (2) Electron's fuses are DT4's (the unpackaged app runs
Electron's own binary). (3) The render worker's script may evaluate
strings (typst.ts 0.7, ARCHITECTURE 62): worth an upstream issue to typst.ts —
the owner's call, like P3's. (4) DT10, native Typst for the page, measured
1.5–1.9× faster compiles. (5) A download (Download PDF) opens Electron's
default save panel; native dialogs are DT3's. (6) The utility process
keeps a closed window's undo history until it restarts (a window that
crashes never says `bye`). (7) Typing Cmd+Z by hand on the desktop was
not seen: the computer-use tool sends key positions, and on this Mac's
AZERTY layout its Cmd+Z arrives as Cmd+W; the eval's Cmd+Z (a key event
to the page) undoes, and the menu has no item that could take the key.

**Left by DS4 (2026-11-18; see its log entry).** (1) Gallery previews
are small (~140 px): the designs differ most in their headers — crop to
the top of page 1, or larger cards (critique, 31/40, notes folder, with
`DS4-gallery-first-pages-2026-11-18.png`). (2) "All drafts" is offered on
saved designs only. (3) A section filled with the accent (white text on
it — the owner's green-banner reference) is not in the model: DS2's bands
reach the table header and the amount due only. (4) A paragraph that
breaks across pages (long notes) reports one field box spanning the break:
the Page view's editor overlay for it is placed from the first page. (5)
VoiceOver on the gallery (owner's).

**Left by DS3 (2026-11-18; see its log entry).** (1) The logo is set in
Business settings or from a logo block three levels down the Design tab;
a "Brand" group at the tab's top would make it one click (critique,
31/40, notes folder). (2) An added block goes to the end of the first
column; a logo usually wants the top. (3) No file drop onto the page's
outline. (4) A real banking app has not scanned the transfer QR: Chrome's
BarcodeDetector and jsQR decode it, from the page and from the PDF — the
owner's phone is the last check (DS3's log says what to scan). (5)
VoiceOver on the new controls (owner's).

**Left by DS2 (2026-11-18; see its log entry).** (1) Nothing links a
panel row to the page: hovering or focusing a section or block should
outline its region there — the program can report section boxes as it
reports field boxes — and on-page dragging with guides would start from
that (DS2 built the drags and their snapping in the panel). (2) The Design
tab is long (six groups) and a block row carries up to five icon buttons
(critique, 29/40, notes folder). (3) Saved designs still have no list,
delete, duplicate or "apply to all drafts" (DS4). (4) The pagination
series now runs in every pairing for both starters; DS4's eight designs
join it.

**DS2, found while closing DS1 (2026-11-17; done, see the log).** (1) The accent reaches only
the title and the amount due with its rule, where the owner's references
colour the table header and band the totals: DS2's block styles should
draw on accent and fill (a filled table header, banded totals) and offer
them in the Design tab. (2) A font pairing can add a page: LS-001 is 2
pages in Inter, 3 in Elegant and Editorial — Source Sans 3's line box
(ascender to descender, ARCHITECTURE 30) is ~18 % taller; set the leading per
family and run the pagination series in every pairing (DS4's tests). (3)
The unit column (item 5). (4) Saved designs have no list, delete,
duplicate or "apply to all drafts" yet — DS4's gallery (the engine has no
`deleteDesign` command: it has no caller until then).

**DS1, as it was found before starting it (2026-11-17; done, see the log).** Designs existed only as code:
a document stores `designId`, and `starterDesign(doc.designId)`
(`packages/document/src/starters.ts`) is called by the Page view
(`DocumentScreen.tsx`: the page and the PDF export) and at issue. A theme
editor whose changes undo and restyle the drafts that use the design (core's
`design.ts` says a draft *references* its design, on purpose) needs saved
designs as records: a `designs` table in the storage port (memory and
IndexedDB, the contract suite, `rules.ts`), in the backup and `.invoice`
package (M5's `archive.ts`), engine commands (create from a starter, edit a
theme value — coalesced like typing —, rename, delete), a `design` query,
and the view reading the document's design through it instead of
`starterDesign`. Editing a starter makes a copy ("Classic (edited)") and
points the document at it, in one undo step. Contrast: WCAG AA between ink /
muted / accent and the page (and the fill). Fonts: only "Inter" and "Noto
Sans" are bundled (`FONT_FAMILIES`) — a pairing needs more OFL families,
bundled (precached: ARCHITECTURE invariant 40) or on demand like the CJK ones
(decision 26), and the CJK fallbacks must stay after any choice. Write the
storage change as a decision in this file first.

**Next, in order:** DT3–DT5 (DT10 any time after DT1; before A1 if A1
should calibrate on it) → A1–A3 (A1 also gets: a
design change compiles the whole document, ~75 ms of the ~100 ms a theme
control takes — `evals/design.perf.ts`; the desktop's cold start is
`evals/desktop.perf.ts`).
Owner-blocked: R0's branch protection (its CI workflow and templates are an agent's, but pushing them is the owner's call), DT6–DT9, A4's decisions, P3's upstream issue, deleting
`spikes/typst/` (the owner has an uncommitted edit there: never touch it).
SV1 stays "in progress" for its open measurements (60 fps, throttled
run, VoiceOver); SV2's leftovers are in its 2026-11-09 log entry.

**Shapes worth knowing before touching them:** the engine
(`packages/engine/src/engine.ts`: commands applied in memory synchronously,
then committed; `idle()` before a hand-over); the record view's field map
(`packages/document/src/view.ts`) is what the page editor edits through
(`packages/ui/src/page/fieldCommands.ts`); the render worker is disposable
(ARCHITECTURE invariant 32); engine-backed inputs keep a queue of pending echoes
(`packages/ui/src/fields.tsx`, `PageEditor.tsx`); the Page view is laid out
exactly as the PDF (ARCHITECTURE invariant 44).

## Status board

| ID | Task | Depends on | Status |
|---|---|---|---|
| **Phase 0 — make today's app safe** | | | |
| Q0 | Rename the app to Inevoice | — | done |
| Q1 | Persistent storage and backup nudge (web) | V1 | later (before A4) |
| Q2 | Offline web app (service worker, installable) | — | done |
| Q3 | Error boundaries and a single error sink | — | done |
| Q4 | Fields commit while typing | — | dropped |
| Q5 | Two tabs cannot overwrite each other | — | dropped |
| R0 | GitHub repository and CI gate | **Owner** | in progress (public repo created 2026-11-27; CI, templates, branch protection todo) |
| **Phase 1 — foundations** | | | |
| M1 | Data model v3: record, design, assets, issued | — | done |
| M2 | Invoice series, issuing, credit notes | M1 | done |
| M3 | Storage port v3, IndexedDB + memory adapters | M1 | done |
| M4 | The engine: off the UI thread, op log, undo | M3 | done |
| M5 | Portable package and backup | M1, M3 | done |
| **Phase 2 — one renderer** | | | |
| P1 | Design model → Typst, starter designs at parity | M1 | done |
| P2 | Render module (Typst host) from the spike | P1 | done (300-line budget open) |
| P3 | PDF export on Typst, annexes, PDF/A on desktop | P2 | done on the web (desktop PDF/A needs the native compiler: with DT10; upstream issue: **Owner**) |
| P4 | Retire react-pdf and the HTML variants | — | merged into V1 |
| **Phase 3 — Page view** | | | |
| PV1 | Page canvas: pages, zoom, rendering | P2, M4 | done |
| PV2 | Editing on the page | PV1 | done (CJK fonts and the owner's undo re-test: see the hand-off) |
| PV3 | Structure edits: lines, annexes, clients | PV2 | done |
| V1 | The app on v3: switch over, delete v2 | PV3, P3, M5 | done (spikes/typst kept: **Owner**) |
| **Phase 4 — Sheet view** | | | |
| SV1 | Grid foundation for line items | M4 | in progress (built; 53.7 fps of 60; throttled and screen-reader runs open) |
| SV2 | Typed custom columns and formulas | SV1 | done |
| SV3 | The register: every invoice as a grid | SV1, M2 | done |
| SV4 | Paste and CSV/XLSX import, CSV export | SV1, M5 | done |
| **Phase 5 — design** | | | |
| DS1 | Theme editor | P1, PV1 | done (design changes ~100 ms median, over 100 ms p95 for fonts/tones: A1) |
| DS2 | Layout editing: blocks, order, columns | DS1 | done (on-page dragging with guides: see the log) |
| DS3 | Images, logo, signature, payment QR | DS2 | done |
| DS4 | Design gallery | DS3 | done |
| **Phase 6 — desktop** | | | |
| DT1 | Electron shell, security baseline, utility process | M4 | done (CI on Windows/Linux waits on R0) |
| DT2 | Backups, issued-PDF folder, crash-consistent library (adapter done in DT1) | DT1, M3 | done 2026-12-10 (leftovers in its log entry) |
| DT3 | Native integration | DT1 | todo |
| DT4 | Installers for all three OSes, unsigned | DT1 | todo |
| DT5 | Updates: automatic on Windows/Linux, a notice on macOS | DT4 | todo |
| DT6 | Opt-in crash reports (desktop and web) | DT1, Q3, **Owner** | deferred (owner) |
| DT7 | Release pipeline on GitHub | DT4, DT5, R0 | waits on R0 |
| DT8 | Microsoft Store listing (free, Microsoft-signed) | DT4, **Owner** | todo |
| DT9 | Signed builds: Apple notarization, Windows signing | DT4, **Owner** | later (owner) |
| DT10 | Native Typst for the desktop page renderer (measure first) | DT1 | todo |
| **Phase 7 — alpha release** | | | |
| A1 | Performance harness, budgets calibrated | PV2, SV1, DT2 | todo |
| A2 | First run and onboarding | V1, SV3 | todo |
| A3 | Accessibility and keyboard audit | PV3, SV3, DS1 | todo |
| A4 | Publish the alpha | A1–A3, DT2–DT5, DT8, **Owner** | todo |
| **Phase 8 — compliance (after the alpha)** | | | |
| C1 | Jurisdiction pack framework | A4 | todo |
| C2 | EU: EN 16931 CII, Factur-X / ZUGFeRD | C1 | todo |
| C3 | EU: Peppol BIS Billing 3.0 (UBL) export | C1 | todo |
| C4 | US pack | C1 | todo |

Critical path: M1 → M3 → M4 → PV1 → PV2 → PV3 → V1 → A2 → A4, with P1 → P2
joining at PV1 and DT1 → DT4 → DT5 joining at A4. (Until V1 the v2 app ran
and the v3 app grew beside it, decision 19.) R0, DT7 and DT9 wait on the
owner.

## Target architecture

```
packages/core        domain: record types, money, numbering, formulas, validation,
                     jurisdiction rules. Pure TypeScript — no React, no DOM, no I/O.
packages/document    the design model (theme, blocks, bindings) → Typst source;
                     starter designs as data.
packages/render      Typst host: compile, SVG diff, PDF / PDF/A, field boxes, fonts.
                     Runs in a worker (web) or the utility process (desktop).
packages/engine      commands, operation log, undo/redo, queries with
                     subscriptions, issuing. Runs off the UI thread.
packages/storage     the storage port + adapters: memory, IndexedDB, SQLite;
                     one contract suite run against all of them.
packages/formats     everything that enters or leaves: the .invoice package,
                     backups, CSV, e-invoice XML.
packages/ui          React: Page view, Sheet view, Home/register, design panel,
                     settings. Talks only to the engine.
apps/web             PWA shell: service worker, persistent storage, file access.
apps/desktop         Electron: thin main, preload bridge, utility process hosting
                     engine + render + SQLite; packaging, updates, crash reports.
```

**One rule above all:** the UI never holds the truth. It sends commands to the
**engine** and renders what the engine's subscriptions report. One typed
message channel, validated at the boundary — a Worker port on the web, an
Electron `MessagePort` on desktop. The same engine code runs in both.

## Decisions

Direction-level choices. Do not reopen one without new evidence; if you have
it, write it here as an amendment.

1. **Typst is the only renderer** (2026-10-25). The editor's pages and the PDF
   come from the same layout. The spike (`spikes/typst/README.md`) measured
   1.9 ms of worker time and 16 ms edit-to-pixels for LS-001, ~10× faster than
   react-pdf at every size; exact pagination; field boxes for in-place editing;
   PDF/A-3b that veraPDF passes. Rejected: keeping HTML + react-pdf (two
   implementations of every design option cannot reach Canva-level variety);
   Chromium `printToPDF` (no programmatic equivalent on the web, and browser
   engines differ).
2. **Storage: SQLite on desktop, IndexedDB on the web, one port** (2026-10-25).
   SQLite gives desktop a real library file, transactions, constraints and
   queries. On the web, IndexedDB is ample for one person's invoices, and
   SQLite-in-OPFS across tabs is fragile. Two adapters make the port a real
   seam; one contract suite keeps them equal.
3. **The engine runs off the UI thread, and TanStack Query goes** (2026-10-25).
   It is a cache for server data. Local data the engine owns is pushed to
   subscribers. The data module's domain-shaped hooks survive, so views are not
   rewritten for this.
4. **Numbering: one series per business per fiscal year, assigned at issue**
   (2026-10-25, owner). `ACME-26-0001`. Drafts have no number; issued invoices
   are never deleted, only credited; no client code in the number. Uppercase,
   `A–Z 0–9 -`, ≤ 16 characters — the strictest limits found (India's GST
   rule 46(b), whose portal upper-cases numbers). One continuous series with an
   optional second-series letter fits the EU directive's "one or more series",
   France's continuity rule and Morocco's continuous-series rule. A pasted
   proposal (`ACMEK7b260001`) was rejected for its case-significant letter and
   its unexplained parts.
5. **CSV is for interchange, never storage** (2026-10-25, owner). No types, no
   nesting, no binary, locale-dependent separators, and Excel destroys 24-digit
   RIBs and leading zeros. Import and export only.
6. **Compliance arrives one jurisdiction at a time, EU first** (2026-10-25,
   owner). The owner's market is people working alone with companies in the US
   or Europe. The US mandates no invoice format, so its pack is light. The EU
   shares one semantic model (EN 16931): Belgium requires Peppol B2B
   e-invoices since 1 Jan 2026, Germany phases in issuing over 2027–2028,
   France requires small businesses to issue from 1 Sep 2027, and ViDA requires
   structured cross-border B2B invoices by 1 Jul 2030. The record is shaped
   after EN 16931 from M1, so packs add outputs, not a migration.
7. **Electron, not Tauri** (2026-10-25). One Chromium on all three OSes; Tauri's
   three system webviews (WebKitGTK on Linux especially) would multiply UI
   defects.
8. **Sync-ready, no sync in the alpha, no CRDT** (2026-10-25). One person on a
   few devices needs an operation log, per-record last-writer-wins and
   tombstones, not a CRDT. The model carries those from M1; sync itself comes
   later.
9. **Plan for signing, updates and crash reports from day one; ship what is
   free now** (2026-10-25, owner; amended the same day for cost).
   - **macOS:** ad-hoc signed, not notarized, until the owner enrols in the
     Apple Developer Program. No free Apple tier covers Developer ID or
     notarization (the fee waiver is for non-profits, accredited educational
     institutions and government entities). So testers see a warning on first
     launch and allow it once, and the app announces updates instead of
     installing them — electron-updater requires a signed app on macOS.
     Homebrew is not a way around this: it signs nothing, its
     `--no-quarantine` flag is gone, and the official cask repository stopped
     taking apps that fail Gatekeeper from September 2026.
   - **Windows:** the Microsoft Store, where registration is free for
     individual developers and Microsoft signs the package and delivers
     updates; plus an unsigned direct-download installer, which updates
     itself. Azure Artifact Signing is not open to individuals outside the US
     and Canada. SignPath Foundation's free signing for open-source projects
     becomes possible once the public repository exists (DT9).
   - **Linux:** AppImage and deb need no signing; AppImage updates itself.
   - **Crash reports:** deferred by the owner (DT6). Q3's error sink still
     lets testers copy error details into a bug report.
10. **No ADRs** (2026-10-25, owner). Decisions live where `CLAUDE.md` ›
    *Recording decisions* says.
11. **The product is called Inevoice** (2026-10-25, owner). Task Q0 renames
    the code.
12. **App id `com.inevoice.app`** (2026-10-25, owner), from the owner's
    `inevoice.com` domain. Signing, updates and the data folder hang off it;
    it never changes.
13. **License: Apache-2.0** (2026-10-25, owner). `LICENSE` and `NOTICE` at the
    root; every package declares it. Third-party licences ship with the app
    (A4): Inter and Noto are OFL, Electron includes Chromium's.
14. **No GitHub repository yet** (2026-10-25, owner). Local commits, the gate
    run locally. R0 when the owner creates the repository.
15. **Exact decimals are canonical decimal strings** (2026-10-25, M1).
    Quantities, tax rates and percentages are stored as `"1.5"`, `"8.875"`:
    digits and a point, no leading or trailing zeros, no exponent, so each
    number has exactly one spelling. Arithmetic reads them as scaled bigints
    (`toScaled`), never as floats. A string crosses JSON, IndexedDB and SQLite
    unchanged, and one spelling per value means equal quantities are equal
    strings to a patch, a sort or a sync merge; how many decimals the user
    typed is a display choice. Rejected: `{ value, scale }` objects (two
    fields a patch can change one at a time, and several spellings of 1.5); a
    fixed-scale integer (`1500000` for 1.5 reads wrong in an export, and a v2
    `qty: 2` imported by mistake would pass as two millionths instead of
    failing); JS numbers (0.1 has no exact binary form).
16. **Totals compute in bigint, and a document's amounts are bounded at
    ±10^15 minor units** (2026-10-25, M1). bigint keeps every intermediate
    exact — allocation multiplies an amount by an amount, about 10^30 near the
    bound — without per-field limits. The document schema then checks that
    every amount `computeTotals` returns (each line, share and tax, the
    totals) is within ±10^15, and recording a payment checks the paid amount
    and the balance (decision 17), so each is an exact JS number
    (2^53 ≈ 9.007 × 10^15) and a plain JSON number. Rejected: bounding each
    field so the worst case fits in a float (with 1,000 lines that caps a
    line near 10^12 minor units, under a million dollars' worth of rupiah);
    returning bigints (not JSON, and every view would convert); dinero.js,
    v2's library (its number calculator multiplies in floats, and its base-5
    MGA and MRU are wrong under decimal multipliers).
17. **Payments are records of their own** (2026-10-25, M1 review). A payment
    (id, document id, non-zero amount — negative is a refund — date, clock
    stamp, tombstone) points at its document; `computeTotals(document,
    payments)` sums the live ones recorded against that document, so a draft
    and an issued document total the
    same way, and recording a payment never touches a document. What an issued
    document printed as paid is frozen in its issued record's totals (BT-113).
    Rejected: payments on the document (an issued document is immutable, and
    payments arrive after it is issued); a mutable "payments" carve-out in the
    issued record (one exception to "issued is immutable" that every storage
    adapter, the engine and sync would each have to remember).

18. **No data is carried over until the first public alpha** (2026-11-04,
    owner). Nobody uses Inevoice yet and every invoice stored so far was test
    data, so a change may start a database afresh instead of migrating it
    (`CLAUDE.md` › *Stage*), and the code that only carried old data is gone:
    Q0's move from `"invoice-maker"` with its screens, and M3's v2 → v3
    conversion (`@inevoice/core/from-v2`), its migration and the `provenance`
    field that kept a v2 invoice's number. The v3 IndexedDB adapter has a
    database of its own (no v2 tables beside it). From A4 on, testers' data is
    real and migrations come back. This replaces M3's two decisions of
    2026-10-28 on where the v3 tables live and how v2 converts. Rejected:
    keeping that code for later — about 5,500 lines that M4 and M5 would have
    had to wire, show screens for and keep tested, for data nobody has.
19. **The v3 app is built beside the v2 one, then replaces it whole**
    (2026-11-04). Until the Page view does what today's editor does, the v2
    app stays as it is — its model, storage, templates and react-pdf — and
    the v3 app grows beside it in `apps/web`, behind a development route, on
    its own database. Task V1 then makes the v3 app the app and deletes v2 in
    one change (it takes P4's place); the v3 database takes the name
    `"inevoice"` then, starting afresh. Rejected: moving the v2 views onto the
    engine first (M4's old text — an adapter between v2 views and v3 records
    that the Page view would throw away); switching early to a reduced app;
    Phase 0 fixes to v2 code that V1 deletes (Q4, Q5).
20. **Saved records hold what a page holds mid-edit; completeness is
    issuing's** (2026-10-28, M3; reason restated 2026-11-04). M1 had a saved
    address require its country, a business its legal name, a contact a
    valid email, a business's bank accounts the full account rules. A
    business or client record is edited in place, every keystroke saved, so
    it holds an address with no country yet, a name not typed yet, an email
    half typed, an IBAN pasted with spaces. So those rules moved to where a
    jurisdiction needs them — issue (M2) — as a document's own already had.
    M3 first made the change for the v2 conversion; decision 18 removed the
    conversion, and the reason above still holds. Rejected: placeholder
    values; completeness on every save (a page mid-edit could not be saved).

21. **A credit note's amounts are positive** (2026-11-06, M2). Its lines
    carry what is credited as positive values and `kind: "creditNote"`
    says they are credited — EN 16931's convention (type code 381), which
    every e-invoice export needs anyway. A credit note totals like an
    invoice, its PDF reads naturally, and the totals' rounding of a negative
    half (toward +∞) never applies to a credited amount. A partial credit
    takes the lines and quantities chosen; a fixed discount is credited in
    proportion to the credited quantities. Rejected: negative lines (v2's
    habit), which every export would have to flip and whose halves round
    differently from the invoice they reverse.
22. **One engine per origin: a worker per tab, a Web Lock, one broadcast
    channel** (2026-11-06, M4). Every tab starts the engine's worker; each
    waits for the lock `inevoice-engine…`, and only its holder opens the
    library and serves. Views and the serving worker talk over one
    `BroadcastChannel`, so no tab's main thread relays anything; when the
    holder's tab closes, the next worker takes the lock, loads the library
    and announces itself, and views resubscribe and resend what was
    unanswered (applied once: by command id in one engine, by its operation
    in the next). An engine handing over waits for its writes first.
    Rejected: a `SharedWorker` (simplest, but absent from Chrome on
    Android, and Electron uses a utility process anyway); relaying through
    the leader tab's main thread (a busy page would stall every tab).
23. **The page view draws every page; the renderer is never windowed**
    (2026-11-07, PV2). typst.ts 0.7's windowed `renderSvgDiff` is unsound
    with `patchRoot`: pages outside the window come out as stand-ins that
    all share one `data-tid`, `patchRoot` reorders them wrongly, the page
    drifts from what the renderer's session thinks it holds (stale pixels
    — the "first Cmd+Z did nothing" of the PV2 hand-off), and once the
    window moves every patch throws "no available resource for reuse".
    Without a window the patched page equals a whole render through every
    edit tried (`patch.test.ts`). Measured in the browser: an edit's SVG
    (0.1–0.2 ms) and DOM patch (~0.9 ms) cost the same with or without a
    window at 26 and 300 lines; compile dominates either way. The price is
    the first paint of a long document — the main thread applies the whole
    SVG: 300 lines (12 pages), 63 ms and 33k nodes against 14 ms and 7k.
    Scrolling no longer asks for a render at all. Rejected: windowing with
    a resync on failure (it drifts silently before it throws); a
    windowed first paint followed by whole renders (the switch itself
    throws). Revisit when typst.ts fixes windowed diffs, or split a long
    document's first paint (A1).
24. **Archives are zips, written and read by our own small container over
    Blobs; large files are hashed with `@noble/hashes`** (2026-11-07, M5).
    A zip opens anywhere, so a user can always see what a backup holds. The
    container (`formats/src/zip.ts`, ~250 lines) puts each file in by
    reference and reads it back as a slice, every size and CRC in the
    entry's header; fflate only deflates the JSON entries. Rejected after
    review: fflate's streaming `Zip`/`Unzip`, whose data descriptors make
    its reader scan stored bytes for signatures — a PDF holds one by chance
    about once in 1.4 GB, and that file could not be restored. Web Crypto has no incremental digest, so a 200 MB
    file would be one buffer: past 8 MB, `@noble/hashes`' audited SHA-256
    reads it in slices (Web Crypto stays below, being faster). Rejected:
    JSON with base64 (v2's: +33 % and one string, which V8 caps); a tar
    (no index, unknown to most users); `hash-wasm` (WASM for one function).
25. **The Sheet view is a DOM grid, rows virtualised with
    `@tanstack/react-virtual`; its keyboard and selection are our own**
    (2026-11-07, SV1). Real cells in the DOM (`role="grid"`, the active
    cell named by `aria-activedescendant`) are what a screen reader reads,
    and they share the Page view's field codecs, styles and fonts. The
    keyboard model is a pure module (`sheet/grid.ts`), tested without a
    browser. Measured (production build, Apple Silicon, 1,000 lines beside
    the page): 53.7 fps, p95 17.7 ms. Rejected: Glide Data Grid (canvas —
    a screen reader gets only a shadow table, ~100 kB more, and its own
    styling to keep in step); TanStack Table (headless state this grid does
    not need: its columns are the document's).

26. **CJK fonts are loaded when a document needs them: Noto Sans JP, SC, TC
    and KR, the region subsets, Regular only** (2026-11-16, owner approved
    the fonts and left the cut to the agent). A real Japanese IME session
    printed tofu: Inter and Noto Sans have no CJK glyphs. One weight of
    each region's subset is 4–8 MB (about 23 MB in all); every weight of
    the pan-CJK font would be over 100 MB. They are not precached with the
    app (the install would grow by more than the app itself): the renderer
    is given one when a document holds that script, and the service worker
    keeps it from then on, so it works offline after first use; desktop
    ships them in the package. A heavier weight asked of them prints in
    Regular (Typst takes the nearest), never as tofu. Rejected: cutting the
    fonts down to "common" characters (a name outside the cut would print
    as tofu on a legal document — the user's data comes first); slicing by
    unicode-range as web fonts do (the browser picks slices from CSS; Typst
    picks one face per family, so each slice would be a family of its own,
    over a hundred fallbacks deep); variable fonts (Typst sets only their
    default instance).

27. **A user's designs are records of their own; a draft references one,
    and editing a starter copies it** (2026-11-17, DS1). A `designs` table
    beside the others in the storage port (memory, IndexedDB, later SQLite),
    holding `DesignRecord`s: the design as data (`DesignSchema`, the model
    P1 gave a shape) plus `createdAt`, `lastChange` and a tombstone, parsed
    by `DesignRecordSchema` where the data lives (`rules.ts`), whose id is
    never a starter's. Starter designs stay code, never stored, so a fix to
    one reaches every draft on it. A draft's `designId` names either; the
    engine resolves it (`resolveDesign`: a saved design, live or
    tombstoned, else the starter, else Classic) and hands the design to the
    page with the document (`DocumentView.design`) and to issuing — an
    issued document shows its frozen snapshot. The theme editor edits the
    draft's design through one command (`editDesign`, with the draft): on a
    starter, the first change creates a copy ("Classic (edited)"), points
    the draft at it and applies the change, as **one undo step**, and the
    changes that follow on the same control join that step while they come
    within the coalescing window, as typing does. Editing a saved design
    restyles every draft on it (core's `design.ts`: a draft references its
    design on purpose); the panel says how many. Designs go into backups
    and, the one a document uses, into its `.invoice` package, merged by
    last writer wins like the other records. Rejected: a design embedded in
    each document (no "my design" shared by drafts, and DS4's gallery could
    not apply one); a theme override on the document over a starter (two
    sources of one look, and DS2's layout edits would need a third); storing
    the starters as records (a fix to one would never reach the drafts that
    use it).

28. **A design's layout is sections: rows of one to three columns of leaf
    blocks** (2026-11-18, DS2). P1's model was a tree — groups and columns
    nested to any depth, spacers between — which a program reads easily and
    a person cannot edit: "move the number under the client" has no single
    place in a tree. DS2 flattens it to what a layout editor offers and what
    the owner's references are made of: a list of sections (room above, a
    line, shading, keep together, push to the foot), each one to three
    columns (shares, or points for a starter's fixed column) of blocks that
    hold no blocks. Every edit is the sections array or one section by id
    through `editDesign`, checked whole by `DesignSchema` (no section id
    twice; the title, the number, both parties, the lines and the totals
    always printed — ARCHITECTURE 53). The layout editor's operations are pure
    functions (`document/src/layout.ts`), tested without a browser; the
    panel only calls them. Design version 2; no version-1 data was kept
    (alpha). Rejected: editing the tree in place (paths into nested groups,
    no stable names, a UI of nested lists); free positioning on a canvas
    (invariant 44 holds only because Typst flows the page — absolute boxes
    would overlap as text grows, the opposite of "hard to make ugly"); a
    fourth column (an A4 page has no room for four columns of party
    details at a readable size).

29. **Images and payment QRs** (2026-11-18, DS3). The logo and the
    signature belong to the business, by asset hash, and a design's image
    block names one of them — so every design, a starter and DS4's gallery
    included, prints the user's own; a picture is the design's. Issuing
    freezes them into the issued design (`freezeImages`). An image is
    stored once as it prints — over 2000 px scaled down (480 dpi at the
    widest block), GIF/WebP as PNG, SVG kept — rather than an original
    plus screen copies: the page and the PDF read the same bytes, and a
    worker holds one copy. QR codes are drawn by uqr (MIT, 27 kB, a port of
    Nayuki's encoder) into an SVG the program places as an image: vector
    in the PDF, one path whatever the version, level M, black on white with
    its quiet zone. The transfer QR is the EPC069-12 payload (version 002,
    UTF-8, BIC optional); the link QR any text. Rejected: images in the
    design only (a logo re-uploaded per design, and no gallery could show
    yours); the logo read live from the business for issued documents (a
    new logo would rewrite what was sent); a Typst QR package (fetched
    from the network: the app is offline); encoding in the render worker
    (the Node tests and the issue path would each need it — the view takes
    the encoder as a dependency instead).

30. **The gallery previews the user's own document, rendered in a worker
    of its own** (2026-11-18, DS4). Each starter and saved design is shown
    as this draft's first page in it — the user's names, lines and logo —
    rendered by a second render worker started when "Change design" opens
    and stopped when it closes, one design at a time, as an `<img>` of the
    whole SVG cut to page 1 (`firstPageSvg`): no DOM cost, and the page's
    worker never waits behind a preview. Eight previews take ~1.2 s on
    the dev build. Rejected: static thumbnails made at build time (cheap,
    but they show nobody's invoice and cannot exist for a saved design);
    previews on the page's own worker (each would reset its compiler and
    send the page a whole render after); a schematic drawn from the design
    data (it would not show what the PDF will be). The starters grew to
    eight (ids appended), each tested with the pagination series in every
    pairing and with long, short, empty and right-to-left data.

31. **The desktop: a thin main, the engine in a utility process on
    node:sqlite, the page renderer a worker in the window** (2026-11-25,
    DT1). Main does windows, the menu, the `inevoice://app` protocol and
    the utility process's life; it hands each window one end of a
    `MessageChannelMain` and never carries an engine message. The utility
    process hosts the engine on `SqliteStorage` — Node's own `node:sqlite`
    (Electron 45's Node 24, SQLite 3.54, unflagged), so no native module is
    rebuilt per Electron version (DT2's choice, made here because the
    utility process needs a storage that lasts) — and issuing's renderer,
    the same typst.ts WASM as the page, run in Node (one Typst build for
    the page and every PDF: ARCHITECTURE 44). The page's renderer stays a worker
    in the window, exactly as on the web: its SVG diffs, field boxes and
    warm spare (ARCHITECTURE 32) are built on a worker; it is already off the
    window's main thread and never passes through main; in the utility
    process every render would share the engine's thread (a 300-line
    compile, 90–170 ms, would delay commands). Measured for the record:
    native Typst (`typst-ts-node-compiler`, same version) compiles 1.5–1.9×
    faster than the WASM build — LS-001 11.6 against 17.0 ms, 300 lines 90
    against 168 ms (compile + field query, median of 10, Node, this Mac) —
    the case for **DT10** (A1's 300-line budget). The app's CSP has one
    exception: typst.ts 0.7's compiler cannot start without evaluating
    strings, so the render worker's script alone allows it (ARCHITECTURE 62).
    Rejected: the engine in main (a busy main stalls every window's input
    and menus); the page renderer in the utility process now (the reasons
    above; DT10 measures it with native Typst); `better-sqlite3` (a native
    module to rebuild and sign per platform, for nothing `node:sqlite`
    lacks); a JSON-file stop-gap until DT2 (throwaway code, and a whole
    file rewritten per keystroke); `'unsafe-eval'` for the whole app.

## Open decisions — Owner

| Decision | Needed by | Notes |
|---|---|---|
| Register as a Microsoft Store developer (free) | DT8 | storedeveloper.microsoft.com, individual account, ID check, no card. Check that Morocco is among the listed markets. |
| Create the GitHub repository (public, Apache-2.0) | R0 | Unblocks CI, GitHub Releases, and SignPath's free signing. |
| Apple Developer Program, $99/year | DT9 | Removes the first-launch warning and enables automatic updates on macOS. |
| Crash-report service | DT6 | Deferred. Sentry's hosted free tier is the simplest when it comes back. |
| Publish the web app too (GitHub Pages or inevoice.com) | A4 | Optional for the alpha. |

---

## Phase 0 — make today's app safe

These fix the defects listed in the October architecture review on the code
that exists now. Since decision 19 the v2 app is replaced whole by V1, so only
the tasks whose work carries into the v3 app are still to do (Q2, Q3); Q1
waits until there is data to protect, and Q4 and Q5 are dropped.

### Q0 — Rename the app to Inevoice

**Why.** Decision 11. The code said "Invoice Maker" and `@invoice-maker/*`.
**Do.** Rename the workspace packages to `@inevoice/*` (root, `apps/*`,
`packages/*`, `spikes/*`, every import, `pnpm-lock.yaml` via `pnpm install`),
every user-visible "Invoice Maker" (page title, headings, the PDF's creator,
export file names such as the backup's `invoice-maker-backup-…`), and the
docs. **Move the IndexedDB database** from `"invoice-maker"` to `"inevoice"`
in the same change, with a migration: the owner wants every old name gone,
and renaming the database without moving its data would hide the owner's
local invoices. The move copies exactly once, loses nothing at any step and
is tested against the databases older builds left (ARCHITECTURE invariant 19).
While the move runs the app shows "Loading…"; while another tab or window
blocks it, a screen saying to close those; if it fails, a full-screen error
with the details and Try again — not the app's toast or alert, because a
notice over an empty, writable Home reads as "your invoices are gone" and
anything typed there would land in a database the move has not settled.
The app id is not part of this task.
*(Amended 2026-10-26: the task first said to keep the database name unless
the same change migrated it; the owner asked for every old name gone, so it
migrates.)*
**Done when.** `git grep -i "invoice-maker\|invoice maker"` finds only the
former database name in the move's code (with a comment saying why it
stays), the move's tests, and this task's text and log entry; the gate
passes; the app in the browser pane shows "Inevoice" and opens the invoices
it had under `"invoice-maker"`, which is then gone.
*(Amended 2026-11-04: the move was removed — there was no data to move
(decision 18). The app opens `"inevoice"`; a database left under
`"invoice-maker"` is ignored, and the old name appears only in this task's
text and the log.)*

### Q1 — Persistent storage and backup nudge (web)

**Later, before A4** (decision 18): until testers have data there is nothing
for eviction to lose. Do it on the v3 app, after V1; the files below are
today's and will have moved.
**Why.** `navigator.storage.persist()` is never called, so the browser may evict
the database under storage pressure, and Safari can delete a site's storage
after 7 days without a visit unless the app is installed. For legal records
that is data loss.
**Do.**
- Request persistence after the first saved invoice (some browsers only grant
  it after engagement); record the answer.
- If persistence is denied or unknown, show a calm, dismissible banner
  explaining the risk, offering "Install app" (where supported) and "Download
  a backup".
- Remind to back up when the last backup is older than N days and data changed
  since (N = 7, a setting). Track `lastBackupAt` in the profile/settings.
**Files.** `apps/web/src/data/`, `apps/web/src/home/HomePage.tsx`, a small
banner in `apps/web/src/ui/`.
**Done when.** In the browser pane: `navigator.storage.persisted()` is checked
and requested; the banner appears when not persisted and goes when dismissed;
the backup reminder appears with a stale `lastBackupAt` and its button
downloads a backup that re-imports. Screenshots of each state.

### Q2 — Offline web app (service worker, installable)

**Why.** There is no service worker: reloading without a network shows nothing.
**Do.**
- Add `vite-plugin-pwa` (Workbox) with a precache of the app shell, the PDF
  worker chunk, fonts and pdf.js. Web app manifest with icons.
- Update flow: a new version waits; the app shows "Update available — reload"
  and never reloads on its own while an edit is unsaved.
**Files.** `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/public/`.
**Done when.** In the browser pane, after one visit: go offline (DevTools
network offline or stop the server), reload — Home and an invoice open, and a
PDF exports. Install prompt available. The update banner shown after a
rebuild. Screenshots offline.

### Q3 — Error boundaries and a single error sink

**Why.** There are no error boundaries anywhere: one render exception blanks the
whole app.
**Do.**
- An `ErrorBoundary` per region (Home list, editor sheet, annex panel, top bar,
  settings) whose fallback says what failed and offers "Try again" and "Copy
  details"; the rest of the app keeps working.
- One `reportError(error, context)` sink that every boundary,
  `window.onerror`, `unhandledrejection` and the autosaver's error state call.
  It logs to the console now; DT6 connects it to crash reports.
- The storage open's failure (`apps/web/src/data/storageState.ts`) goes
  through `reportError` too.
- The regions are the app's at the time: today's v2 views, or the v3 app's
  after V1 — the boundary and the sink carry over either way.
**Files.** `apps/web/src/ui/ErrorBoundary.tsx`, `apps/web/src/App.tsx`,
`apps/web/src/editor/EditorPage.tsx`, `apps/web/src/main.tsx`.
**Done when.** A dev-only `__throwIn("editor")` (and one per region) makes that
region show its fallback while the others stay usable — verified in the browser
pane for each region, with screenshots. `pnpm test` covers `reportError`'s
de-duplication.

### Q4 — Fields commit while typing

**Dropped** (2026-11-04, decision 19): it fixes the v2 editor's fields, which
V1 deletes. In the v3 app every edit is a command the engine makes durable at
once (M4), and the Page view's fields commit as they are typed (PV2).
**Why.** `packages/templates/src/html/fields.tsx` commits on blur only: totals do
not move while you type a price, and text typed before a crash or tab kill is
lost.
**Do.** Commit on every change (the autosaver already debounces the write);
keep the trim/normalise step for blur. Numbers commit when they parse; an
unparsable intermediate state ("1.") does not wipe the stored value.
**Done when.** In the browser pane: typing a unit price updates the line amount
and totals on each keystroke; typing a title then reloading within a second
keeps the title. Screenshot of totals mid-typing.

### Q5 — Two tabs cannot overwrite each other

**Dropped** (2026-11-04, decision 19): M4's one engine per origin is the
mechanism in the v3 app, and V1 deletes the v2 app this would have patched.
**Why.** Two tabs editing one invoice silently overwrite each other, and each
tab's cache goes stale.
**Do.** Web Locks: a tab holds `invoice:<id>` while its editor is open; a second
tab opening the same invoice gets a read-only view with "Open in this tab
instead", which asks the first tab to release. A `BroadcastChannel` invalidates
the other tabs' caches after every committed write.
**Done when.** In two browser-pane tabs: the second tab shows the invoice
read-only with the take-over button; taking over works; an edit in one tab
appears on the other tab's Home within a second. Screenshots of both tabs.
M4 replaces the mechanism (one engine owner per origin) but keeps this
behaviour.

### R0 — GitHub repository and CI gate

**Later** (decision 14): until then, nothing here starts. **Owner** creates a
public GitHub repository (decision 13) and adds the remote. **Agent** then:
- adds `.github/workflows/ci.yml`: on every push and PR, `pnpm install
  --frozen-lockfile && pnpm test && pnpm typecheck && pnpm build` on
  ubuntu-latest, macos-latest and windows-latest; caches the pnpm store;
- adds issue templates (bug report with app version and OS, feature request)
  and a pull-request template that asks for the verification evidence
  `CLAUDE.md` requires;
- makes the gate a required check on `main` (**Owner** confirms the branch
  protection settings).
**Done when.** A PR shows the three-OS gate green; a deliberately failing test
on a scratch branch turns it red.

---

## Phase 1 — foundations

### M1 — Data model v3: record, design, assets, issued

**Why.** Today one `Invoice` row mixes the business facts, the presentation
(slots) and annex references, and has no notion of an issued document. The
target separates them (terms in `CONTEXT.md` › *Planned*).
**Do.** In `packages/core`, define and validate (zod, exact optional types, the
schema-only-once-the-editor-keeps-it rule):
- **Business**: legal name, display name, address, tax identifiers as
  `{ scheme, value }[]` (VAT, SIREN/SIRET, ICE, EIN…), bank accounts, defaults
  (currency, language, terms, design, paper size), fiscal-year start, series.
- **Client**: name, addresses, contacts, tax identifiers, default currency and
  language. Acronyms leave with the acronym sequence; keep a short label only
  if a view needs one.
- **Document** (`kind: "invoice" | "creditNote"`): business, client snapshot
  (copied, as today), status `draft | issued`, issue/due dates, currency,
  language, terms, lines, discount, notes, footer text, annex list (id, asset
  hash, title), design reference, `creditFor` for credit notes, timestamps,
  `deletedAt` tombstone (drafts only).
- **Payment** (amount + date, not one "paid" number), a record of its own
  against a document. *Corrected 2026-10-25:* this text first put payments on
  the document, but an issued document is immutable and payments arrive after
  it is issued (decision 17).
- **Line**: id, title, description, quantity as an exact decimal (scaled
  integer — decide and record it), unit (UN/ECE Rec 20 code), unit price in
  minor units, tax category + rate, cited annexes, custom column values.
  Keep the totals rules in `CONTEXT.md` › *Rules* exactly; port
  `computeTotals` and its tests, then extend them to payments and decimal
  quantities.
- **Asset**: SHA-256 hash, media type, size, original name. Bytes stored once.
- **Issued record**: the frozen record, the design snapshot, font hashes, the
  PDF's asset hash, app version, issued-at. Immutable.
- **Operation**: id, document id, hybrid-logical-clock timestamp, device id,
  forward and inverse patches (immer's), kind. The shape M4 persists.
EN 16931 shapes the record: check each business term the CII mapping needs
(BT-1 number, BT-2 issue date, BT-31 seller VAT id, BT-48 buyer VAT id, BT-129
quantity, BT-130 unit, BT-151 VAT category…) has a home, even when the UI
does not show it yet.
**Files.** `packages/core/src/` (new `record/`, `design/`, `assets/`,
`issued/` and `operations/` folders, behind the `src/v3.ts` entry,
`@inevoice/core/v3`), `CONTEXT.md` (move the terms to *In the code*).
**Done when.** Types, schemas and pure operations exist with tests; property
tests (fast-check) show `computeTotals` never throws and that line shares of a
discount sum exactly to it; the gate passes. No UI change yet.
**As built** (2026-10-25). The document holds its business as `businessId`
plus a copied `seller` snapshot, as it holds the client: EN 16931's seller
terms must resolve on the record, and editing a business must not rewrite
documents. Annexes have ids and a line cites them by id (the same file may be
attached twice). Payments are records of their own (decision 17).

### M2 — Invoice series, issuing, credit notes

**Why.** Decision 4. Today numbers are suggested on drafts, a deleted number is
reused, and numbering splits by client.
**Do.**
- Series config on the business: code (prefix), optional series letter, number
  template (default `{CODE}-{YY}{SERIES}-{SEQ:4}` → `ACME-26-0001`), fiscal-year
  start. Validate templates against the limits in decision 4 *for the next
  number that would be produced*.
- `issue(document)`: validates the document (required fields per the active
  rules), allocates `seq = max(issued seq in series and fiscal year) + 1` **in
  the same transaction** that freezes it, renders and stores the PDF, writes
  the issued record. Storage enforces `UNIQUE(business, series, fiscalYear,
  seq)` and `UNIQUE(business, number)`.
- Issued documents cannot be edited or deleted; "Correct" creates a **credit
  note** referencing the original, prefilled to reverse it fully or partly.
  Credit notes have their own series, default `{CODE}-{YY}CN-{SEQ:4}` — two
  letters, so it can never collide with a one-letter invoice series.
- A gap report: per series and fiscal year, the numbers issued, and any gap
  (there should be none) or out-of-order date.
- Issue confirms once (it is irreversible): show the number it will get.
- What a document must contain to be issued is checked here, under the active
  rules; M1's schemas deliberately do not. For EN 16931: seller and buyer
  names and countries, a title on every line, at least one line, and each
  line's rate fitting its VAT category (`vatRateProblem`).
- M1 defines an issued document's `fiscalYear` as the calendar year its
  fiscal year starts in; `{YY}` follows it unless the owner decides otherwise.
- Issue applies the saved-account rules (`BankAccountSchema`) to the
  document's payment account, which a draft holds at draft strength, and
  makes the issued record with `freezeIssuedRecord`, totals as printed.
- **Must decide: the sign rule for credit-note lines.** Whether a credit
  note's lines carry negative amounts (the v2 habit: a credit is a negative
  invoice) or positive ones under `kind: "creditNote"`. EN 16931's convention
  is the second: type code 381 (BT-3), amounts as positive values of what is
  credited. Partial credits must also be checked against the rounding of a
  negative half (toward +∞: 0.5 × −5 → −2, where +5 gives +3), which the
  totals keep from v2.
- **From M3.** The port refuses an issued document written without its
  issued record (and that record's PDF and fonts as stored assets) in the
  same changeset, and a second number or sequence with `unique`, naming the
  document that has it — retry on that. It parses issued records but never
  compares their totals with `computeTotals`: calling `freezeIssuedRecord`
  is issuing's, and a test must show issue calls it — `parseIssuedRecord`
  brands a record too, so a record made that way would also be accepted.
  Since decision 20, the checks the model no longer makes are issue's:
  - the business's numbering code (absent until the user sets one), its
    legal name and the parties' countries;
  - `BankAccountSchema` for the account a document prints (saved accounts
    are held as typed: an IBAN with spaces);
  - the form of the seller's and buyer's emails where they are printed or
    exchanged — as a warning the user can override.
  The number of address lines is not issue's: an export folds the lines
  past its format's limit (C2).
**Done when.** Tests cover allocation under concurrent `issue` calls (storage
rejects the second, the engine retries with the next number), fiscal-year
rollover, the 16-character limit, credit notes. In the running app (after PV3,
or with a temporary button before it): issue two invoices → `ACME-26-0001`,
`0002`; delete is refused for issued; a credit note gets `ACME-26CN-0001`.

### M3 — Storage port v3, IndexedDB + memory adapters

**Why.** The port must hold the new model, apply a multi-record change
atomically (today `deleteClient` and import are not atomic) and store assets by
hash.
**Do.**
- Port: `apply(changeset)` — puts, deletes and tombstones across tables in one
  transaction, rejecting with typed errors (unique violations, missing assets,
  writes to issued records); reads by id and by indexed query (documents by
  client, status, issue date; issued by series/year); asset `has/put/get` by
  hash; operation log append and range read; a change feed for M4.
- Adapters: memory (tests), IndexedDB (web, Dexie is fine). One contract suite,
  run against both — and later SQLite (DT2).
- Constraints in the adapters, not the callers: series uniqueness, immutability
  of issued records, assets referenced exist.
- ~~A database written by the current build (v4) is migrated when opened.~~
  Built, then removed on 2026-11-04: there is no data to carry (decision
  18).
- **From M1** (the model is in `packages/core/src/v3.ts`; its rules are
  `ARCHITECTURE.md` invariants 13–18):
  - Tables for businesses, clients, documents, **payments** (records of their
    own, decision 17 — indexed by document), assets, issued records and
    operations. Businesses, clients, draft documents and payments are
    tombstoned with `deletedAt`, never removed; every record carries its
    `lastChange` clock stamp for last-writer-wins (decision 8).
  - Documents go through `DocumentSchema` on the way in (invariant 15). Every
    payment write runs `amountBoundProblem(document, payments)` with all of
    the document's payments — an adapter constraint, so sync and import get
    it too.
  - Issued records are written only as `freezeIssuedRecord` made them and read
    only through `parseIssuedRecord`, which never recomputes totals
    (invariant 16).
  - ~~The v2 → v3 conversion~~ — removed with the migration (decision 18).
**Done when.** The contract suite passes on both adapters, including atomicity
(a changeset with one bad write leaves nothing behind).
**As built** (2026-10-28). `@inevoice/storage/v3`: `StoragePort` —
`apply(changeset)` (puts, tombstones, deletes of unused assets), reads by id
and by indexed query, assets by hash, the device id, a change feed. The rules
are one module (`rules.ts`), which plans a changeset against an adapter's
stored rows; `MemoryStorage` and `IndexedDbStorage` only store plans.
`IndexedDbStorage(name)` opens a database of its own, schema version 1 —
no v2 tables beside it, no default name (decision 19: the v2 app holds
`"inevoice"` until V1). Nothing in the app uses any of it yet: M4 wires it.

### M4 — The engine: off the UI thread, op log, undo

**Why.** One owner of the data, off the main thread; undo everywhere; no edit
ever lost; tabs that cannot collide.
**Do.**
- `packages/engine`: commands (one per user intention: `setLineField`,
  `addLine`, `issue`, …) that produce immer patches; each is appended to the
  operation log and applied in one storage changeset; inverse patches give
  **undo/redo** across both views. Queries are subscriptions: the UI receives
  results when they change, never polls.
- Runs in a dedicated worker on the web. One engine per origin: the first tab
  takes a Web Lock and hosts it; other tabs talk to it over a
  `BroadcastChannel`/`MessagePort` bridge and take over if it goes away.
- Every edit is durable before it can be lost: the op-log append is the commit,
  well inside the "a second on screen" rule in `CLAUDE.md`.
- One typed, versioned message protocol between UI and engine, validated at
  both ends.
- The v3 app, beside the v2 one (decision 19): `apps/web` mounts the engine
  and a first `packages/ui` screen behind a development route (`#/next`,
  dev builds only), on its own database (`IndexedDbStorage("inevoice-next")`
  — the v2 app keeps `"inevoice"` until V1). The screen is the least that
  verifies this task live — documents listed, a draft created, a few of its
  fields and lines edited, a client linked — and the Page view (PV1)
  replaces it. The v2
  app's `apps/web/src/data/` and TanStack Query stay as they are; V1 deletes
  them.
- **Clocks that ran ahead** (from M1). `receiveHlc` refuses a change stamped
  more than an hour ahead of this device's clock, and setting the fast
  device's clock right does not cure it: its HLC never goes back, so its
  changes stay ahead until its real time catches up. Give such changes a
  recovery path — accept on the user's confirmation, or re-stamp them — and
  run records' `lastChange` stamps through the same drift rule as operations:
  a schema-valid stamp in the year 9999 would otherwise win every
  last-writer-wins comparison forever.
- **From M3.** The change feed is per adapter instance: other tabs need the
  engine's own channel (one engine per origin). The port replaces a record
  on put: last-writer-wins is the engine's to apply before writing.
  Changesets applied through one adapter commit in call order, so the engine
  need not wait for one `apply` before the next; two tabs have no such order
  — one engine per origin gives it. The price: a changeset carrying a large
  asset holds up every later one on the adapter until it is hashed (review
  measured 60 ms on IndexedDB, 90 ms in memory, behind a 50 MB asset,
  against 0.5 ms alone) — acceptable because the engine holds edits in
  memory and shows them at once, and only their commit waits; the engine
  must not make the UI wait on `apply`. Use the port's `deviceId()` for
  clock stamps. Inside a Dexie transaction, read and write through the
  transaction (`tx.table`), never the database (`v3/database.ts` says why;
  the type refuses it). The open shows "Loading…" and, if it fails, the
  "could not open your data" screen the v2 app has (`ui/StorageError.tsx`).
**Done when.** In the browser pane: edits survive killing the tab immediately
after typing; Ctrl/Cmd+Z undoes an edit, a line deletion and a client link, and
Shift+Ctrl/Cmd+Z redoes them; two tabs show each other's edits within a frame
or two, with no lost write. The main thread does no storage work (performance
profile screenshot). Tests cover the protocol, undo inverses and the leader
hand-over.

### M5 — Portable package and backup

**Why.** JSON with base64 inflates PDFs by 33% and holds a whole backup as one
string in memory — large backups can crash on V8's string size limit.
**Do.**
- `.invoice` package: a zip (fflate, streamed) with `manifest.json` (format
  version, app version), `document.json`, `design.json`, `assets/<sha256>`;
  issued documents include their PDF. A library backup is a zip of everything.
- Import validates every entry, reports invalid ones, never fails as a whole,
  and deduplicates assets by hash.
- No importer for v2's `.json`/`.jsonl` exports (decision 18: there is no
  v2 data to bring across).
- Before parsing anything imported, scan the raw JSON for `__proto__` keys and
  report them: zod skips such a key silently in every object, so a document,
  payment or design snapshot holding one would otherwise lose it without a
  word (found in M1; only custom cells report it themselves).
- **From M3.** The port hashes a changeset's assets one at a time, but reads
  each whole to hash it (Web Crypto has no incremental digest): flat memory
  for a 200 MB backup holding one large asset needs an incremental SHA-256
  here.
**Done when.** A 200 MB backup exports and re-imports with flat memory (measure
heap before/after); round-trip tests pass. Verified through the UI in the
browser pane.

---

## Phase 2 — one renderer

### P1 — Design model → Typst, starter designs at parity

**Why.** Decision 1. The design is data; Typst source is generated from it.
**Do.**
- `packages/document`: the **design** model (theme tokens; blocks: text, field,
  table, totals, payment details, image, shape, group, columns, spacer; bindings
  to record fields), and a generator design + record view → Typst source + JSON
  data. User text travels only in the JSON (the spike's `src/view.ts` approach),
  never spliced into source. Design values are typed (a colour is a colour), so
  no design can inject markup either.
- Every editable value is wrapped so it reports its box (the spike's `field`
  function).
- Starter designs reproducing today's `classic` and `columns` presets
  (header/A+B, parties/A+B, items/A, totals/A, footer/A), side by side with
  today's react-pdf output.
- Port `pagination.test.ts`'s idea: render 0–40 lines in each starter design;
  no lost row, header on page 1, no empty page, rows never split.
- **From M1:** core's `design/design.ts` holds only what the record needs — a
  document's `designId` and the `DesignSnapshot` an issued record freezes,
  whose `design` is opaque JSON this task gives a shape and a version. Design
  JSON never uses `__proto__` as a key (zod drops it silently). The record
  view reads the v3 model: `showsTax` decides the tax column, quantities and
  rates are decimal strings (never through `Number`, invariant 14), and
  `currencyExponent` returns `undefined` for a code that is not a currency,
  which the first formatter must handle. The curated units need French
  labels.
**Done when.** Tests pass; for each starter design, a screenshot of today's PDF
beside the Typst PDF shows the same layout (differences listed in the log, not
hidden).

### P2 — Render module (Typst host) from the spike

**Why.** Turn `spikes/typst/` into the production renderer behind a small
interface.
**Do.** `packages/render`, built on the spike's findings
(`spikes/typst/README.md` › *Conditions*):
- One interface for both hosts: `render(view) → { pages, fieldBoxes, svgDiff }`,
  `pdf(view, { standard? }) → bytes`. Web host: typst.ts WASM in a worker.
  Desktop host: the native compiler in the utility process.
- `renderSvgDiff` from the first render, `patchRoot` in the page, typst.ts's
  base stylesheet loaded by the page; ~~viewport-windowed rendering so
  off-screen pages cost nothing~~ — built, then removed: typst.ts 0.7's
  windowed diffs are unsound (decision 23).
- Fonts: bundled OFL families with broad fallback (Noto Sans, Noto Sans Arabic;
  CJK on demand); missing glyphs surface as a warning the UI shows, never
  silent tofu. No CDN at runtime.
- Memory: a 1,000-edit soak test with a bound; cache eviction between
  documents.
- WASM loaded lazily, never on the first screen; precached by the service
  worker (Q2).
**Done when.** In the browser pane, with the spike's benchmark ported: LS-001
edit → pixels ≤ 30 ms p95, 100 lines ≤ 100 ms p95, **300 lines ≤ 100 ms p95**
(the windowing target the spike missed); soak test memory bounded; both hosts
pass the same render tests.

### P3 — PDF export on Typst, annexes, PDF/A on desktop

**Why.** The export must come from the same layout as the screen.
**Do.** Typst PDF for the invoice pages; keep `packages/pdf/src/merge.ts` for
appending annex PDFs and stamping banners (its Unicode and rotated-page
handling is hard-won — keep its tests). Desktop: PDF/A-3b via the native
compiler (veraPDF must pass). Web: PDF/A waits on a typst.ts `pdfStandard`
option — open the upstream issue or PR now and link it here. Merged and
separate export modes as today.
**Done when.** `export.test.ts`'s checks pass against the Typst pipeline (page
order, citations, banners, glyph outlines); veraPDF passes the desktop PDF/A-3b
output; an export from the running app opens correctly (screenshot).

### P4 — Retire react-pdf and the HTML variants

**Merged into V1** (2026-11-04, decision 19): the v2 renderer goes with the
rest of v2, in one change, once the v3 app replaces it.

---

## Phase 3 — Page view

### PV1 — Page canvas: pages, zoom, rendering

**Do.** The Page view shell in `packages/ui`: real pages from the render module,
zoom (fit width, fit page, 50–200%, pinch/Ctrl+wheel), page thumbnails strip,
scroll position and zoom kept across re-renders and sessions, A4 and Letter.
~~Only visible pages render.~~ Every page renders (decision 23); scrolling
never asks for a render.
**Done when.** LS-001 and a 300-line invoice scroll at 60 fps (performance
profile); zoom keeps the point under the cursor fixed; screenshots at three
zoom levels.

### PV2 — Editing on the page

**Why.** The Word-like pillar: click a value on the page, type, see the page
reflow under you.
**Do.**
- Field overlay from field boxes (spike: `src/main.ts`), with exact line
  metrics; text wraps where the printed text wraps.
- Every field type: text, multiline, money (locale-aware entry, minor units
  stored), quantity (exact decimals), percentage, date (a picker that never
  unmounts the app — a known past defect), terms, currency, language.
- Keyboard: Tab/Shift+Tab in reading order, Enter commits, Esc reverts, arrow
  keys between table cells; IME composition works (test Japanese and Arabic
  input).
- Empty optional fields show as affordances in the editor only, never in the
  PDF.
- Undo/redo through the engine (M4).
**Done when.** Driven through the UI in the browser pane: edit every field type
on LS-001; Tab order follows the page; Arabic IME input; undo/redo across
fields; edit → pixels within budget (numbers in the log); screenshots.

### PV3 — Structure edits: lines, annexes, clients

**Do.** Add, remove, duplicate and reorder lines (drag and keyboard); annex panel
(attach PDF, retitle, reorder — letters follow position; thumbnails via pdf.js,
lazy); citations; link a client (copies details, as today); issue and credit
note buttons (M2); drafts listed with no number.
**Done when.** Each action works through the UI and undoes; issuing LS-001
gives it its number and a stored PDF; screenshots.

### V1 — The app on v3: switch over, delete v2

**Why.** Decision 19: the v3 app grows beside the v2 one until it can replace
it; this is the change that does.
**Do.**
- `apps/web` boots the v3 app (engine, `packages/ui`: Home, the Page view,
  settings for the business) instead of the v2 views; the `#/next` route
  goes.
- Its database becomes `"inevoice"`, started afresh (decision 18): the v2
  database is deleted on first open, with no migration, and the commit and
  the log say so. Delete `"inevoice-next"` too.
- Delete v2: `packages/templates` (both registries, tokens), react-pdf, the
  measured-pagination fallback and `packages/pdf/src/index.ts`'s react-pdf
  path (keep `merge.ts` if P3 still uses it), the v2 model in
  `packages/core` (the root export becomes today's `v3` entry, and the `/v3`
  sub-paths go), the v2 storage port and `DexieAdapter`, `apps/web/src/data/`
  and TanStack Query, and `spikes/typst` (P2 took what it needed).
- ARCHITECTURE: remove the invariants that protected v2 (4, 5, 6's react-pdf
  parts, 8–12, 13, 17) and keep the v3 ones true; CONTEXT: the v2 terms
  (acronym sequence, slot/variant, template preset, schema version,
  draft/final) leave *In the code*.
- Check the bundle: first-screen JS within the budget in `CLAUDE.md`.
**Done when.** The gate passes; nothing imports react-pdf, the v2 model or the
v2 port; in the browser pane the app opens on an empty library, the worked
example (`__seedFixture()`, rewritten for v3) loads, and a document is
created, edited, issued and exported end to end; the ARCHITECTURE invariants
describe what is true.

---

## Phase 4 — Sheet view

### SV1 — Grid foundation for line items

**Why.** The spreadsheet pillar: fast keyboard entry, the accounting view of the
same record.
**Do.** Choose the grid: DOM-virtualised (TanStack Table + virtual rows) or
canvas (Glide Data Grid). Criteria, measured on both reference machines: 60 fps
with 1,000 rows, Excel-like keyboard model (arrows, Enter/Tab, F2, typing
replaces, Ctrl/Cmd+D fill down, Delete clears), multi-cell selection,
copy/paste of ranges as TSV, screen-reader support. Record the choice in the
Decisions section. Then build the line-item grid bound to the engine: edits in
the grid show on the Page view and undo from either.
**Done when.** The criteria are measured and met; editing a cell updates the
Page view live (two panes side by side, screenshot); undo works across views.

### SV2 — Typed custom columns and formulas

**Do.** Custom columns (number, money, percentage, text, date, duration) per
document, and a small formula language in `packages/core` (arithmetic,
references to columns in the same line, `ROUND`, `MIN`, `MAX`, `IF`) evaluated
with exact decimals — money stays in minor units, rounding rules explicit. A
formula error shows in the cell, never throws. Custom columns can be shown on
the page by the design (P1 bindings).
**Done when.** Property tests for the evaluator; in the UI: a "Hours × Rate"
column drives the amount, an error shows in-cell, the page shows the column.

### SV3 — The register: every invoice as a grid

**Do.** Home becomes (or gains) a register: all documents with number, client,
dates, status (draft/issued/credit), total, paid, balance, overdue; sort,
filter, group by client, search; quick-add a draft from the keyboard; totals
per filter (revenue this year, outstanding). Fast at 10,000 documents (stored
totals, indexed queries).
**Done when.** With 10,000 generated documents: open ≤ 1.5 s, filter ≤ 100 ms
(numbers in the log); screenshots.

### SV4 — Paste and CSV/XLSX import, CSV export

**Do.** Paste a range from Excel/Sheets into the line grid; import lines or
clients from CSV/XLSX with a mapping and preview (delimiter, decimal mark,
encoding detected, user-correctable); export the register and a document's
lines as CSV — UTF-8 with BOM, cells starting with `= + - @` tab or CR
neutralised (CSV injection). Decision 5 applies: CSV never becomes storage.
**Done when.** A French-locale CSV (`;`, decimal comma) and a US one import
correctly; an exported CSV opens in Excel without formula execution and with
24-digit identifiers intact.

---

## Phase 5 — design

The Canva pillar: easy, varied, hard to make ugly. Use the `impeccable` skill's
critique on every task here, and the reference images in `design-reference/`.

### DS1 — Theme editor

**Do.** A design panel beside the Page view: font pairing (curated OFL
families, plus user fonts on desktop), colour (accent + neutrals with contrast
checked), spacing density, paper size and margins. Every change previews
instantly (render module) and undoes.
**Done when.** Changing each control updates the page within budget; contrast
warnings appear for unreadable choices; screenshots of three themes on LS-001.

### DS2 — Layout editing: blocks, order, columns

**Do.** Reorder, show/hide and resize blocks; one/two/three-column regions;
alignment; per-block style overrides within theme limits; snap and guides.
Keyboard-accessible equivalents for every drag.
**Done when.** LS-001 rearranged into a different layout entirely through the
UI, exported, and the PDF matches the screen; screenshots.
**Acceptance checks (written 2026-11-18, before implementing).** (1) A
design is a list of **sections**, each a row of one to three columns of
blocks; sections and blocks reorder (drag, and buttons for the keyboard),
show and hide, and blocks move between columns and sections; a section
switches between one, two and three columns, its split snapping to even
fractions. (2) Every change is one undo step — a slider dragged is one
too — and a starter is copied first, as in DS1. (3) Storage and the
engine refuse a design that hides or drops the title, the number, either
party, the items or the totals, and one with two sections of one id. (4)
The items table's header can be shaded or filled with the accent, its rows
lined or banded, its unit column shown; the amount due can sit on a shaded
or an accent band; text on the accent prints white, and the contrast
check holds the accent to 4.5:1 once it is used that way. (5) The item
column keeps at least a third of the table however many custom columns
are added. (6) A font pairing never adds a page: every pairing lays
LS-001 out on as many pages as Inter, and the pagination series passes
in every pairing. (7) Alignment and text style (size, weight, colour role)
per block, within the theme's roles. (8) LS-001 rearranged through the UI
into a different layout, exported, the PDF read back matching the screen;
screenshots; no console error.

### DS3 — Images, logo, signature, payment QR

**Do.** Logo and image blocks (assets by hash, downscaled copies for screen),
signature image, and a payment QR block (EPC QR for SEPA transfers; generic
URL/text otherwise).
**Done when.** A logo and an EPC QR render on screen and in the PDF; a banking
app scans the QR correctly (or a QR decoder confirms the payload).

**Acceptance checks (written before implementing, 2026-11-18).**
1. *Where images live.* The logo and the signature are the business's
   (`Business.logo`, `Business.signature`, by asset hash): every design —
   a starter too — prints yours where it has a logo or signature block. A
   picture is the design's own (an image block naming its asset). Storage
   refuses a business or a design naming an asset it does not hold, and
   refuses deleting an asset a business, a design or an issued record
   names (the frozen design's pictures included).
2. *Issued stays issued.* Issuing freezes the design with the business's
   logo and signature resolved to pictures: changing the logo afterwards
   changes drafts, never an issued document's page or its PDF.
3. *Import.* An image the user picks is stored once by hash; a raster over
   2000 px on its longer side is scaled down to 2000 px first (print
   quality for the widest block, ~480 dpi at 300 pt), GIF and WebP become
   PNG; SVG is kept as drawn (≤ 1 MB). A file that is not an image, or one
   the browser cannot read, is refused with a reason and a next step.
4. *EPC QR.* For a euro invoice whose payment account has a valid IBAN and
   a holder, the transfer QR carries the EPC069-12 payload (BCD / 002 / 1 /
   SCT / BIC / holder / IBAN / EUR amount due / – / – / the number):
   decoding the printed QR gives back exactly that text. Otherwise
   (another currency, no IBAN, a credit note, nothing due) it prints
   nothing and the page, while editing, says why in its place.
5. *Link QR.* A document's payment link (new documents start with the
   business's default) prints as a QR with the link beneath; empty, it is
   offered in the QR's place while editing (amended while building: not
   under "Add to the page", where it would be away from its QR).
6. *Screen = PDF.* The logo, a picture and the QR sit at the same place
   on the page and in the PDF; the pagination series still passes; a
   render with a logo costs no more than one without, once loaded.
7. *Layout editor.* A section offers "Add" for a logo, a signature, a
   picture and a payment QR; each added block can be sized, aligned,
   moved like any block, and removed (one undo step each). The required
   blocks still cannot be removed.
8. *Settings.* The business screen sets, replaces and removes the logo and
   the signature, and the default payment link; each is one undo step.

### DS4 — Design gallery

**Do.** At least eight starter designs with real variety (classic, modern
bold, minimal, colourful, two-column, letterhead, compact, creative), each
tested with the pagination series and with long, short, RTL and empty data.
Apply, duplicate, save as my design.
**Done when.** Each design passes the series tests; gallery screenshots.

**Acceptance checks (written before implementing, 2026-11-18).**
1. *Eight starters, really different:* Classic, Columns (the two-column
   one), Bold, Minimal, Colourful, Letterhead, Compact, Creative — each
   differs from every other in at least two of: font pairing, accent and
   tones, layout of the header and parties, the table's and the amount
   due's bands, density and margins. Ids are appended, never renamed.
2. *Each one holds up:* the pagination series (0–40 lines, every font
   pairing, the same page breaks as in Inter) passes for every starter;
   so do long data (long names, addresses, titles, descriptions, notes, a
   payment block full), short data (one line, no optional field), an empty
   draft (no line, no client) and right-to-left data (Arabic names and
   lines): no field outside the page's text width, no line split across
   pages, no empty page, the header on page 1, Arabic set in Noto Sans
   Arabic.
3. *Each one passes the contrast checks* (`designContrast` finds nothing),
   and prints the business's logo where it places one.
4. *Gallery:* the Design tab's "Change design" shows every starter and
   every saved design as a preview of *this* document's first page;
   choosing one shows the draft in it (one undo step). Previews render off
   the page's worker, so the page keeps editing at its usual speed.
5. *Your designs:* duplicate any design (a starter too) into a new saved
   design the draft then uses — "save as my design"; delete a saved one
   (drafts on it keep their look; undo brings it back); use one for every
   draft (one undo step). Each is one command and one undo step.
6. Every control works from the keyboard, says what it did, and leaves
   focus somewhere sensible.

---

## Phase 6 — desktop

### DT1 — Electron shell, security baseline, utility process

**Do.** `apps/desktop` with the current stable Electron:
- Thin main process (windows, menus, dialogs, updates); a `utilityProcess`
  hosting the engine, the render module (native Typst) and storage; the
  renderer connects to it through a `MessageChannelMain` port, never through
  main for data.
- Security: `contextIsolation`, `sandbox`, no `nodeIntegration`, strict CSP,
  app served from a custom protocol (not `file://`), navigation and new-window
  locks, permission requests denied by default; a typed `contextBridge` API in
  preload.
- The same `packages/ui` as the web app.
**Done when.** The app launches on macOS (and in CI on Windows/Linux), opens and
edits LS-001; Electron's security checklist reviewed item by item in the log;
cold start measured (budget ≤ 1.5 s).

**Found while investigating (2026-11-25).** (a) The utility process needs a
storage that lasts: Node has no IndexedDB, and the only desktop storage
planned was DT2's SQLite adapter. DT1 takes the adapter itself — node:sqlite,
which Electron 45's Node 24 provides unflagged (SQLite 3.54) — and DT2
keeps backups, the issued-PDF folder and the kill-mid-write check. (b) A
`Blob` posted from the window to the utility process over an Electron
port arrives as `null`, silently (probed, Electron 45.4.1); backups and
imports are Blobs. (c) Native Typst compiles 1.5–1.9× faster than the WASM
build (LS-001: 11.6 against 17.0 ms; 300 lines: 90 against 168 ms, Node,
this Mac), but the page's SVG diffs, field boxes and warm spare are built
on a worker: see decision 31.

**Acceptance checks** (written before implementing, 2026-11-25):
1. `apps/desktop` on Electron's current stable (45.x), built by `pnpm build`
   and typechecked by `pnpm typecheck`; `pnpm --filter @inevoice/desktop
   start` launches the built app.
2. Main does windows, menus, the protocol and the utility process's life
   only: no record, command or query passes through it. The window's
   engine traffic goes over a `MessageChannelMain` port straight to the
   utility process; a reloaded window gets a new port; a utility process
   that dies is started again and the window reconnects, its unanswered
   commands resent (the engine applies each once).
3. The utility process hosts the engine on `SqliteStorage` (in the app's
   data folder) and the issue renderer; `SqliteStorage` passes the M3
   contract suite as is.
4. Every message crossing a boundary is validated: engine messages by the
   protocol's schemas (as on the web), main ↔ utility control messages and
   the preload's IPC by schemas of their own; IPC from any frame but the
   app's own top frame is refused. A Blob crosses the port as bytes and
   arrives a Blob (unit test), in order with the messages around it.
5. Security, checked in the running app, not only in code:
   `contextIsolation`, `sandbox`, no `nodeIntegration` (`require` and
   `process` undefined in the page), `webSecurity` on; the app served from
   `inevoice://app`, never `file://`; a strict CSP sent as a header on every
   response (no `unsafe-eval`, no remote origin); navigation away and new
   windows refused; every permission request and check denied; the preload
   exposes one typed API through `contextBridge`, no Electron object.
   Electron's security checklist reviewed item by item in the log.
6. The same `packages/ui` as the web app. Live, in the built app: Home
   opens; the worked example is seeded (development tools build); LS-001
   opens; a field edited on the page and undone; a design switched in the
   gallery; a PDF exported; the data still there after a reload and after
   quitting and starting again. Main, utility and renderer logs free of
   errors; no CSP violation.
7. Cold start to a usable Home measured on this Mac (budget ≤ 1.5 s), cold
   and warm, as is; the number reported, not "fast".
8. Quitting waits for the engine's writes (`idle()`) before the utility
   process ends: an edit typed just before Cmd+Q is there after a restart.

### DT2 — SQLite adapter, backups, issued-PDF folder

**Amended 2026-11-25 (DT1).** DT1 needed a storage in the utility process
and took the adapter: `SqliteStorage` (`@inevoice/storage/sqlite`,
node:sqlite — decision 31) passes the contract suite, WAL with
`synchronous = FULL`, the library at `<userData>/library.sqlite`, the
unique keys in the database (`sqlite.test.ts`). What is left here:
the kill-mid-write check, the snapshots and their restore, the issued-PDF
folder — and a schema version in the file (`PRAGMA user_version`) before
A4, when migrations come back.

**Do.** SQLite adapter (choose `node:sqlite` if Electron's Node provides it
unflagged, else `better-sqlite3` with electron-rebuild — record it) passing the
M3 contract suite; WAL mode; the library in the app's data folder; daily
snapshots with SQLite's backup API to a backup folder, keeping N; issued PDFs
also written to a user-chosen folder (`Invoices/2026/ACME-26-0001.pdf`).
*From M3:* the suite is `packages/storage/src/v3/contract.test.ts`; add the
adapter to its `adapters` list. Implement `Stored` (rules.ts) over the
connection, call `planChangeset` and write its plan inside one transaction
(`BEGIN IMMEDIATE`), hashing assets before it; issued documents get `UNIQUE`
constraints on (business, series, fiscal year, sequence) and (business,
number), as the IndexedDB indexes are. There is no v2 data on desktop to
migrate.
**Done when.** Contract suite green on SQLite; killing the app mid-write leaves
a consistent database; a snapshot restores; issued PDFs appear in the folder.

**Found while investigating (2026-12-10).** (a) `node:sqlite`'s `backup()`
(Node ≥ 22.16, and Electron 45's Node 24) runs on Node's thread pool: from a
read-only connection of its own, in one step, it copied an 82 MB library in
152 ms while the event loop kept ticking and another connection kept
writing — a consistent copy that neither blocks nor waits for the engine
(probe). (b) Restoring a snapshot replaces the library with an older one:
invoices issued since would vanish, leaving a gap in the numbering and no
record of a PDF that was sent. They are carried into the restored library
(the archive import M5 built). (c) The snapshots matter most when the
library cannot be opened at all; the "could not open your data" screen
must offer them. (d) A number's template may hold `/` (`2026/0001`): a
file name is made from it, never a path.

**Acceptance checks** (written before implementing, 2026-12-10):
1. **Snapshots.** The utility process copies the library with SQLite's
   backup API (its own read-only connection, one step) into
   `<userData>/Snapshots/` when the newest daily copy is over 24 h old — at
   start and hourly while running — to a temporary name, checked with
   `quick_check`, then renamed; it keeps the 7 newest daily copies. A copy
   that fails leaves no file and is reported. Unit tests.
2. **Restore.** Desktop only, in Settings › This computer: each snapshot
   with its date, time and size; *Restore…* asks once (it names the date,
   and says the library as it is now is kept as a snapshot and invoices
   issued since are kept). The windows' commands settle; the utility
   process closes the engine, copies the library aside ("before restoring"),
   puts the snapshot in its place (no stale `-wal`/`-shm`), reopens it and
   carries in every issued document the snapshot lacks (its issued record,
   PDF as sent, payments, client and business); the windows reload on the
   restored library. Unit test on real files; seen live.
3. **Recovery.** When the library cannot be opened and a snapshot exists,
   the error screen offers to restore the newest; the unreadable file is
   moved into the snapshots folder, never deleted. Seen live on a corrupted
   file.
4. **Issued-PDF folder.** Off until the user picks a folder (a native
   dialog, Settings › This computer). Then each issued document's PDF as
   sent is written to `<folder>/<fiscal year>/<number>.pdf` (characters a
   file name cannot hold replaced), through a temporary file and a rename,
   never over another file (a name held by other bytes gets " (2)"); picking
   a folder also writes those issued before. A write that fails is shown
   with a next step (a notice and the Settings card) and tried again at the
   next issue or start. The choice is kept in `<userData>/settings.json`,
   validated when read. Unit tests; seen live: LS-001 issued, its PDF in
   the folder.
5. **Killed mid-write.** The app killed (`kill -9`, main and utility
   process) while text is being typed: on the next start the library passes
   `PRAGMA integrity_check` and holds everything typed at least a second
   before the kill. Eval (data loss is what evals are for).
6. **Schema version.** The library file carries `PRAGMA user_version = 1`;
   a file with a higher one is refused, unchanged, with a message saying a
   newer Inevoice made it. Unit test.
7. Every new message is validated where it arrives (main ↔ utility by
   schema, IPC payloads by hand, `settings.json` by schema); main still
   carries no record (ARCHITECTURE 60): snapshot and folder status only.
8. The gate, the evals, and a live run of the built desktop app.

### DT3 — Native integration

**Do.** Native menus with shortcuts, single-instance lock, window state saved,
open/save dialogs, drag a PDF onto the app to attach it, open `.invoice` files
by double-click (file associations), dark mode follows the OS.
**Done when.** Each verified on macOS and on one of Windows/Linux; screenshots.

### DT4 — Installers for all three OSes, unsigned

**Why.** Decision 9: ship what is free now; DT9 adds signatures later without
changing anything users install.
**Do.** electron-builder, `appId: com.inevoice.app`, `productName: Inevoice`,
and a `pnpm dist` script that builds what the Mac can build and writes SHA-256
checksums.
- **macOS:** dmg + zip, `arm64` and `x64` (or universal). Ad-hoc signed —
  Apple Silicon refuses to run code with no signature at all — not
  notarized. Write the tester instructions: open the app once, then System
  Settings › Privacy & Security › *Open Anyway* (macOS asks for the
  password); if the button does not appear (reported on macOS 15.1),
  `xattr -dr com.apple.quarantine /Applications/Inevoice.app`.
- **Windows:** NSIS installer, `x64` and `arm64`, unsigned. Tester
  instructions for SmartScreen: *More info › Run anyway*. If cross-building
  from macOS fails, build inside the Windows VM.
- **Linux:** AppImage and deb, `x64` and `arm64`.
*From DT1:* flip Electron's fuses in the packaged app (`@electron/fuses`:
`RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off,
`EnableNodeCliInspectArguments` off, `EnableEmbeddedAsarIntegrityValidation`
and `OnlyLoadAppFromAsar` on, `GrantFileProtocolExtraPrivileges` off,
`EnableCookieEncryption` on) — the unpackaged app runs Electron's own
binary, whose fuses DT1 cannot change; ship the utility's and the
renderer's copies of Typst's WASM and fonts once (each is ~60 MB in `dist`
today, the same files twice), and take the app menu's name from
`productName` (unpackaged, macOS shows "Electron").
**Done when.** On the Mac: a build *downloaded through a browser* (so it
carries the quarantine flag) opens by following the written instructions —
screenshots of each step. In the Windows and Linux VMs: each installer
installs, launches and opens LS-001. Checksums match.

### DT5 — Updates: automatic on Windows/Linux, a notice on macOS

**Do.** `electron-updater` for Windows (NSIS) and Linux (AppImage), on an
`alpha` channel: check on start and every few hours, download in the
background, "Restart to update" that never interrupts unsaved work. The feed:
GitHub Releases once R0 exists, or electron-updater's generic provider on
`inevoice.com` — choose in the task and record it. macOS cannot auto-update
unsigned (electron-updater requires a signed app), so until DT9 the Mac app
reads the same feed and shows "Inevoice X is available" with a download
link, and never installs anything itself. Store installs update through the
Store (DT8).
**Done when.** Installing alpha.N and publishing alpha.N+1 to the feed updates
the app by itself in the Windows and Linux VMs; the Mac app shows the notice
(screenshots of each).

### DT6 — Opt-in crash reports (desktop and web)

**Deferred by the owner** (2026-10-25). Until it resumes, Q3's error sink is
the whole story: errors are logged, and every error fallback offers "Copy
details" for a bug report. When it resumes: **Owner** picks the service. **Agent:** crash reports **off by default**, a
first-run choice in plain words, changeable in Settings; Electron
`crashReporter` minidumps plus JavaScript errors from Q3's sink; scrub
everything that could be invoice content (field values, file names, paths
under the user's home); a privacy note in the app and the README.
**Done when.** With consent: a deliberate crash in each process type arrives at
the service with no user data in it (inspect the payload); without consent:
nothing is sent (verify with a network log).

### DT7 — Release pipeline on GitHub

**Waits on R0.** A tag `v0.x.y-alpha.n` runs the gate, builds every installer
on GitHub's macOS, Windows and Linux runners, and publishes them with update
metadata and checksums to a draft GitHub Release; release notes from the PRs.
When DT9's signing exists, the pipeline signs and notarizes too.
**Done when.** One dry-run release end to end on a test tag.

### DT8 — Microsoft Store listing (free, Microsoft-signed)

**Why.** Free for individual developers, and Microsoft signs Store packages
and delivers their updates: Windows users who install from the Store see no
warning at all.
**Owner** first: register at storedeveloper.microsoft.com as an individual
developer, reserve the name "Inevoice", and give the agent the package
identity Partner Center assigns.
**Agent:** an MSIX build (electron-builder's `appx` target) with that
identity; the listing — description, screenshots, icons, an age rating, and a
privacy policy page (on `inevoice.com`); a private-audience submission first,
public when the owner says.
MSIX virtualises some of `AppData`: check that the SQLite library, the backup
snapshots and the issued-PDF folder (DT2) land where the user can find them.
**Done when.** In the Windows VM, the Store build installs from the Store with
no warning, opens LS-001, and a second submission arrives as an update.

### DT9 — Signed builds: Apple notarization, Windows signing

**Later, when the owner has the accounts.** macOS: the Apple Developer
Program; Developer ID signing, hardened runtime and entitlements,
notarization with `notarytool`, stapling; then switch the Mac app from the
update notice to real auto-update (DT5). Windows: SignPath Foundation's free
open-source signing (needs the public repository, automated builds and a
code-signing policy page; the certificate names "SignPath Foundation" as
publisher), or a purchased certificate. Signing secrets live in CI (DT7).
**Done when.** No Gatekeeper or SmartScreen warning on clean machines;
`spctl -a -vv` accepts the Mac app; the Mac app updates itself.

### DT10 — Native Typst for the desktop page renderer (measure first)

**Why.** Native Typst compiles 1.5–1.9× faster than the WASM build the page
uses (decision 31: 300 lines, 90 against 168 ms) — the compile is what
keeps typing at 300 lines over budget (hand-off item 3).
**Do.** On the desktop, a render host behind `RenderClient`'s
`WorkerLike` seam that compiles with `typst-ts-node-compiler` (in a
process or worker of its own, never the engine's thread) and hands its
vector output to the WASM SVG renderer the page patches from; field boxes
from the native query. Check first that native and WASM lay out alike
(ARCHITECTURE 44: the page is the PDF — the issue renderer is WASM) on the
pagination series; ship the per-OS binaries (DT4).
**Done when.** Edit → pixels at 300 lines measured on both hosts, plain
and 4×; the faster ships only if every layout test agrees; else the
numbers are logged and the task closed.

---

## Phase 7 — alpha release

### A1 — Performance harness, budgets calibrated

**Do.** Scripted benchmarks (Playwright for web, Playwright's Electron support
for desktop) for every budget in `CLAUDE.md`: keystroke latency, edit → pixels
at 26/100/300 lines, Sheet view scroll at 1,000 rows, cold start, first-screen
JS size, memory across 100 edits. Run on the Mac, plain and 4× throttled (see
*Reference machines*); set the budgets to what is achievable and still
excellent. A size check runs with the gate (and in CI once R0 exists).
**Done when.** `CLAUDE.md` budgets updated with measured numbers; the gate
fails on a bundle-size regression.

### A2 — First run and onboarding

**Do.** First launch: create your business (name, address, tax ids, bank,
logo), pick a design from the gallery, a sample invoice to play with (clearly
marked, deletable), import from a v2 backup (M5). Empty states for every view.
**Done when.** A new user reaches a finished, exported invoice in under three
minutes in a timed walkthrough (screenshots of each step).

### A3 — Accessibility and keyboard audit

**Do.** WCAG 2.2 AA audit of every view (contrast, focus, labels, screen
readers: VoiceOver and NVDA), and a published keyboard map.
**Done when.** No open AA issue; keyboard-only walkthrough of A2 succeeds.

### A4 — Publish the alpha

*From V1:* remove `clearOldDatabases` (`apps/web/src/workers/engine.worker.ts`)
before publishing — from A4 a library is a tester's data.


**Owner** decides the date, where the downloads live (GitHub Releases needs
R0; `inevoice.com` works without it) and whether the web app ships too.
**Agent:** release checklist — version, changelog, known issues, `LICENSE`,
`NOTICE` and third-party licences in the app's About box, the tester
instructions for unsigned builds (DT4), how to send feedback, the README's
download section; publish the installers and the Store listing (DT8).
**Done when.** A tester with nothing but the instructions installs on the Mac,
in the Windows VM (direct download and Store) and in the Linux VM; creates,
issues and exports an invoice; and receives the next alpha as DT5 describes.

---

## Phase 8 — compliance (after the alpha)

### C1 — Jurisdiction pack framework

**Do.** A **jurisdiction pack** interface in `packages/core`: required fields
and their validation, numbering constraints, tax categories and rates, legal
mentions, and the outputs it can produce. The business chooses its packs; the
UI asks only for what they need. A "generic" pack keeps today's behaviour.

### C2 — EU: EN 16931 CII, Factur-X / ZUGFeRD

**Do.** Generate EN 16931 CII XML from the record; embed it in PDF/A-3b as
Factur-X/ZUGFeRD (EN 16931 profile) with the Factur-X XMP extension schema;
validate with veraPDF and a Factur-X validator (e.g. Mustang). On the web this
needs the typst.ts `pdfStandard` option (P3). Verify France's and Germany's
current requirements from official sources before starting.
*From M3 (decision 20):* an address holds as many lines as were typed;
EN 16931 has three street lines (BT-35, BT-36, BT-162): fold the rest into
the third, and say so on export.
**Open question from M1:** BR-CO-17 rounds each VAT category's tax once, from
its taxable amount, while the totals (`CONTEXT.md` › *Totals*, kept from v2)
round each line's tax; the VAT breakdown can differ from the line taxes by a
minor unit per line. Decide before generating BG-23. Issued records freeze
their totals and are never recomputed on load, so a change here neither
moves an issued invoice's amounts nor stops its record loading.

### C3 — EU: Peppol BIS Billing 3.0 (UBL) export

**Do.** UBL 2.1 per Peppol BIS Billing 3.0 as a file export, validated against
the official schematrons. Sending over the Peppol network requires an access
point (a service, not local software) — scope that separately.

### C4 — US pack

**Do.** Letter paper and US formats by default, sales-tax fields per line and
jurisdiction (no federal e-invoice mandate exists; check state rules for the
owner's target users), optional EIN on the business.

---

## Log

Newest first. One entry per closed task: date, task, what changed, what was
measured, what could not be verified, follow-ups.

- **2026-12-10 — DT2 closed: snapshots and their restore, the issued-PDF
  folder, a crash-consistent library.** Done alone (review not
  independent: my own diff against CLAUDE.md and the acceptance checks,
  with probes; the `impeccable` critique by two subagents). *Acceptance
  checks:* written first, in DT2's task text (1–8), with what the
  investigation found (a–d). *Built:* `Snapshots` (`apps/desktop/src/utility/snapshots.ts`:
  SQLite's backup API from a read-only connection, one step, to a
  `.partial-` name, `quick_check`, renamed; daily at start + 15 s and
  hourly, manual, and "before restoring"; keeps 7 / 5 / 3), restore
  (the library moved aside as a "before restoring" snapshot — or
  `unreadable-…` when it cannot be read —, the snapshot copied in, and
  the documents issued since carried back by `Engine.carryIssued`, M5's
  archive import over `issuedMissing`), `PdfFolder` (`<folder>/<fiscal
  year>/<number>.pdf`, file names made safe, temp + rename, never over
  other bytes, catch-up at start and when chosen, every failure with a
  next step), `Settings` (`<userData>/settings.json`, zod), the schema
  version (`PRAGMA user_version = 1`; a newer file refused unchanged),
  `SqliteStorage.close()`. Main ↔ utility gained requests and a status
  (schemas), main a folder dialog and "Show in Finder" (`showItemInFolder`,
  never `openPath`: it could launch an app bundle); the window gets
  `window.inevoice.library` (`ComputerLibrary`, `@inevoice/ui`'s
  `computer.ts`). UI: Settings › "This computer" (the PDF folder; the
  snapshots, each with its date, kind and size, *Restore…* asking once
  in place), a notice after a restore with *Undo restore* (restores the
  "before restoring" copy), and the "could not open your data" screen
  offering the newest snapshot. *Found by running it:* Electron's Node 24
  refuses `backup()`'s `rate: -1` (Node 22.21 in the tests took it):
  2³¹−1 pages instead (ARCHITECTURE 66); a read-only check of a WAL
  snapshot left `-wal`/`-shm` in the snapshots folder, and a read-write
  check of a damaged library deleted the `-wal` beside it — snapshots are
  checked read-write, the library read-only, the kept copy sealed to
  `journal_mode = DELETE` (68; a unit test caught the second); a restore
  that failed was lost when the windows reloaded — it is now in the
  status; the error was shown twice when a snapshot failed; dates came out
  in the system's French (now en-GB, as Settings' months). *Measured*
  (live, the built app on this Mac): a snapshot 4–41 ms for 172 KB–9.5 MB;
  a restore ~116 ms seen from main, the library reopened in 2–8 ms;
  first-screen JS 149.7 kB gzip (+1.0: the error screen's recovery; the
  card and notice are a lazy chunk, 2.2 kB, loaded on desktop only — an
  eager import first measured 150.9 and failed the gate). *Seen live:* a
  daily snapshot ~15 s after start; LS-001 issued with a PDF folder chosen
  → `2026/KESTREL-26-0001.pdf` (`%PDF-1.7`); the folder renamed away → a
  notice and the card's problem, then caught up when it came back;
  restoring a manual snapshot; a corrupted library → the error screen →
  restored, the register back; the confirm's focus and Escape; the notice
  aligned with the page column. No CSP violations; the log held only the
  expected "could not open". *Evals:* `desktop-library.eval.ts` — killed
  with `SIGKILL` (every app process) while typing, three rounds: the
  library passes `integrity_check` and holds what was typed 1.2 s before
  (with a 3 s write delay put back into the storage it failed: "holds
  Instrumentation run 02 one"); a snapshot restored goes back, keeps the
  invoice issued since (number, record, PDF) and undoes (with the carry
  removed it failed: no "1 document issued since was kept").
  `desktop.helpers.ts` shares the launch. *Gate:* 948 tests in 61 files,
  typecheck, build, 11 evals and the bundle check, green. *Critique:*
  26/40 (`impeccable`, two isolated subagents); fixed: the error screen's
  hierarchy (restoring is the primary action, focused), the notice with
  Undo after a restore, the confirm (Cancel focused, Escape, focus back
  to its row, the copy), accessible names for each row's *Restore…*, a
  status for "Snapshot taken.", no folder toast over Settings. *Not
  verified:* the native folder dialog (stubbed); Windows, Linux and MSIX
  paths; VoiceOver; a first start after a reboot. *Follow-ups:* the
  hand-off's "Left by DT2"; P3's desktop PDF/A moves to DT10 (it needs the
  native compiler; DT2 never held it).

- **2026-11-27 — R0, owner's step: the public repository.** The repository
  is public at github.com/LChikry/inevoice, `origin`, `main` pushed (the
  `plan/*` branches stay local). Before the first push the history was
  rewritten (git filter-repo) to drop `design-reference/`: its screenshots
  held real names, emails and amounts. The folder is now gitignored and
  stays on the owner's disk; `PLAN.md`'s DS-phase mention of it is
  historical. The old `README.md` (what runs, layout, invariants) is now
  `ARCHITECTURE.md`, and every "README invariant N" in the plan and the
  code's comments says ARCHITECTURE; `README.md` is the public front page,
  with screenshots in `docs/images/` taken from the dev build with the
  worked example. The worked example's business is now the fictional
  Kestrel Labs SARL in Rabat (series code KESTREL), rewritten through the
  whole history along with the tests and this plan, and the commits carry
  no AI co-author trailers. Left for R0: the CI workflow, issue and PR templates,
  branch protection.

- **2026-11-25 — DT1 closed: the desktop app — Electron shell, security
  baseline, utility process.** Done alone (review not independent: my own
  diff against CLAUDE.md and the checks, with probes). *Acceptance checks:*
  written first, in DT1's task text (1–8), with what the investigation
  found (a–c). *Built:* `apps/desktop` on Electron 45.4.1 (the current
  stable line; 45.5.0 was a day old and pnpm's release-age policy refused
  it — not overridden; `allowBuilds: electron` lets its binary download):
  main (`main/`: protocol, security, engineHost, menu), preload
  (`window.inevoice`: connectEngine, onEngineFailed, onQuit, and in a
  development tools build dev.resetLibrary), the utility process
  (`utility/`: `SqliteStorage` + `Engine` + `createIssueRenderer`), the
  renderer (the same `packages/ui`; the page's render worker in the
  window, decision 31); `build.mjs` (Vite: renderer, CommonJS preload,
  ES-module main and utility with every dependency bundled). Shared with
  the web rather than copied: the issue renderer (`@inevoice/render/issue`,
  the web's engine worker now uses it), the "could not open your data"
  screen and the shell's CSS (`@inevoice/ui`, `@inevoice/ui/shell.css`),
  the worked-example seed (`@inevoice/ui/dev`). New in packages:
  `SqliteStorage` (contract suite: 66 cases green on SQLite; plus a
  library reopened from its file, the database's own unique keys, a write
  SQLite refuses rolling back the changeset — each probed: an exclusive
  range bound, a dropped asset's bytes, an unparsed issued record, no
  ROLLBACK, a non-unique number index each failed a test), `portTransport`
  (Blobs as bytes, in order — probed: posting out of order and returning
  bytes instead of a Blob each failed a test). *Found by running it, each
  fixed and guarded:* (1) **no page could be drawn** under the app's CSP —
  typst.ts 0.7's compiler builds six functions from strings at start
  (four stand-in file callbacks and a stand-in package registry in its
  Rust code, `new Function('m','return import(m)')` in its font loader),
  whatever it is given (tried with an access model and a registry: the
  same six); every unit test passed and the web, with no policy, was
  fine. Only the render worker's script now allows it (ARCHITECTURE 62; unit
  test of `policyFor`; the desktop eval fails with "The page could not be
  drawn: Evaluating a string…" when the exception is removed). zod's
  probe (`Function("")`, in a try) is the only other evaluation and falls
  back. (2) **issuing failed**: `packages/pdf` found its banner font by
  `new URL(…, import.meta.url)`, which the Node bundle does not rewrite —
  ENOENT in the utility process, the draft never issued. `sentPdf` now
  takes the banner font from its caller (the issue renderer has Inter 600
  loaded; test: a given font is the one embedded), and a failed read of
  its own copy is retried rather than cached (ARCHITECTURE 65; the desktop eval
  fails when the font is not passed). (3) Node's `URL` gives a custom
  scheme the origin `"null"`: the IPC sender check refused the app's own
  window until `isAppUrl` compared scheme and host (unit test). (4) The
  Developer menu acted on the focused window only. *Verified live* (the
  built app, `build:dev-tools`, driven with the computer-use tools and
  over CDP; screenshots and the exported PDF's first page in the notes
  folder): Home opened; Developer › Seed the worked example stopped the
  engine, deleted the library file, started a fresh engine, reloaded and
  seeded; LS-001 drawn as on the web; a line's description edited on the
  page (the rendered page held it, Undo became active), Cmd+Z took it back
  — the key event sent to the page (CDP): the computer-use tool sends key
  positions, and on this Mac's AZERTY layout its Cmd+Z reached the page as
  Cmd+W (it closed nothing); the Edit menu lists Cut, Copy, Paste, Paste
  and Match Style, Delete, Select All and macOS's own items, no Undo; the
  gallery's previews rendered (its own render worker) and Colourful was
  picked; Download PDF opened the save panel and wrote 5 pages (2 +
  3 annex pages, Colourful, Typst 0.14.2 + pdf-lib); a title typed and the
  app quit at once from the menu — the library file (read with `sqlite3`)
  held it, the WAL checkpointed to 0 bytes, and the restarted app showed
  it and Colourful; `kill -9` of the utility process: main started a new
  one in 142 ms, the window reconnected by itself and an edit made after
  it reached the file; issuing LS-001 (eval, built app): numbered
  KESTREL-26-0001, its stored PDF 5 pages. Logs (main, `[utility]`,
  `[renderer …]` in `~/Library/Logs/Inevoice/inevoice.log`): no error and
  no CSP violation in use; two warnings from typst.ts's WASM loader
  ("deprecated parameters for the initialization function"), as on the
  web. *Measured:* cold start to a usable Home (launch → the register's
  rows in the DOM and a frame painted; Playwright's Electron launcher, so
  its CDP attach is counted): 1,085 ms on the first launch after a build
  (no V8 code cache yet), then 538–613 ms, median 594 ms (6 runs; budget
  1.5 s) — main ready in 47–114 ms, the library opened in 1–14 ms, the
  window shown 322–590 ms after main started. The same measure is now
  `evals/desktop.perf.ts` (`pnpm perf`): 480–506 ms, median 495 ms (8
  launches, the evals' fixture library). Not measured: a first launch
  after a reboot (the OS file cache was warm), 4× throttling (CDP
  throttling applies to a page, not to a process start). The desktop
  renderer's first screen is 148.4 kB gzip (from disk, not the network);
  `dist` is 123 MB, the WASM and fonts twice (DT4). *Electron's security
  checklist,* item by item (electronjs.org/docs/latest/tutorial/security):
  1 secure content only — everything from `inevoice://app` (standard,
  secure, fetch, code cache), remote fetch, image, script and frame
  refused in the running app; 2 no Node for remote content — there is no
  remote content, and `nodeIntegration` off everywhere (in workers and
  subframes too); 3 context isolation — on (`require`, `process`,
  `module` undefined in the page); 4 sandbox — `app.enableSandbox()` and
  per window; 5 permission requests — every one refused and logged
  (notifications, media, geolocation, clipboard-read seen refused live),
  checks refused, device and display-media handlers refuse; one grant:
  `clipboard-sanitized-write` for the app's own origin ("Copy details");
  6 `webSecurity` on; 7 CSP — a header on every response: `default-src
  'none'`, scripts `'self' 'wasm-unsafe-eval'`, no remote origin, no
  inline script; seen live: a string timer, an inline script, a remote
  script and an iframe all refused (`securitypolicyviolation`); the one
  exception is the render worker (ARCHITECTURE 62); 8 no
  `allowRunningInsecureContent`; 9 no experimental features; 10 no
  `enableBlinkFeatures`; 11–12 `<webview>` — `webviewTag` off and
  `will-attach-webview` refused; 13 navigation — `will-navigate`,
  `will-redirect` and `will-frame-navigate` refuse anything not
  `inevoice://app` (a clicked link and `location.href` seen refused and
  logged; `file://` too); 14 new windows — the open handler denies
  (`window.open` returned null, logged); 15 `shell.openExternal` — not
  used; 16 current Electron — 45.4.1; 17 IPC senders — main's handlers
  refuse any frame but the app's top frame, the utility's control
  messages and the preload's payloads are checked; 18 no `file://` — the
  app protocol resolves only files inside the renderer's folder (encoded
  dots, backslashes, NUL, a symbolic link out all refused: unit test);
  19 fuses — DT4's (the unpackaged app runs Electron's own binary;
  `GrantFileProtocolExtraPrivileges` still shows as
  `--allow-file-access-from-files` on the renderer until then); 20 no
  Electron API exposed — the bridge gives five functions, no
  `ipcRenderer`. Also: one instance (a second launch quit and left the
  first, seen live), `nosniff`, COOP same-origin. *Evals:*
  `evals/desktop.eval.ts` (3, part of `pnpm eval`, macOS): LS-001 drawn,
  edited, undone, redone and kept over a restart; issued by the utility
  process; the security baseline from the page — each defect put back
  made its eval fail with the symptom. *Gate:* 925 tests, typecheck, both
  builds, evals 9/9. *Not verified:* Windows and Linux (no CI before R0;
  VMs are DT4's); VoiceOver (nothing new to read); the `impeccable`
  critique (no new UI: the error screen moved, unchanged but for its hint).

- **2026-11-18 — DS4 closed: eight starter designs and the design
  gallery.** Done alone (review not independent). *Acceptance checks:*
  written first, in DS4's task text (1–6). *Starters:* Bold, Minimal,
  Colourful, Letterhead, Compact, Creative join Classic and Columns (ids
  appended; `STARTER_DESIGN_IDS`); each differs from every other in at
  least two of fonts, colours, header, parties, bands, spacing (a test
  holds it) and passes `designContrast`. *Tests:* the pagination series
  (0–40 lines × 6 pairings) for all eight, the same breaks in every
  pairing; long, short, empty and Arabic data for each, in edit and print
  (no field outside the text width or past the foot, no split line, no
  empty page, Noto Sans Arabic embedded). *Found by those tests and
  fixed:* (1) a long amount printed over the tax column — number columns
  now keep their values' longest word (ARCHITECTURE 58; DS2's "item column
  keeps a third" yields when a dozen columns print — its test now says
  so); (2) the table's end marker, edit-only, sat in a block of its own
  and added block spacing while editing: Minimal's footer went to page 3
  on the Page view and stayed on page 2 in the PDF — it now sits inside
  the table's block (ARCHITECTURE 57); (3) a logo block without a logo kept
  blank room in print (DS3's rule): Letterhead left a gap on every
  logo-less invoice — a missing image now takes no room (ARCHITECTURE 57
  amended); (4) Minimal set a one-line invoice on 2 pages in Inter: its
  footer was retuned. A probe confirmed (1)'s fix by eye, not by test:
  Typst reports a field's text width already clamped to its column, so no
  field box can show the overlap (an assertion on it was removed as
  unable to fail). *Engine:* `duplicateDesign` (with a draft: "save as my
  design"), `deleteDesign` (tombstone; drafts keep their look; refused for
  a starter), `useDesignForDrafts` — one undo step each; the `designs`
  query carries each design; a design picked, a currency, a language, a
  paper size are each their own undo step (ARCHITECTURE 59 — found live: four
  quick picks undid as one). *UI:* "Change design" opens the gallery —
  previews of this document in every starter and saved design, rendered
  in a second worker (decision 30); "Save as my design"; Duplicate / All
  drafts / Delete on saved designs; a note when the draft's design was
  deleted. *Verified live* (dev, browser pane): eight previews in 1.2 s;
  a pick reaches the page in 105–189 ms; Cmd+Z takes back one pick; save
  as my design → "Classic (copy)"; duplicate → "(copy 2)"; all drafts →
  "2 drafts"; Delete from the keyboard → announced, focus to "Your
  designs", the draft kept its look; Cmd+Z brought it back. No failed
  request after a clean reload. Gallery screenshots in the pane, and the
  eight first pages side by side in the notes folder. *Not verified:*
  VoiceOver; memory while the gallery's worker runs (one more WASM
  instance, freed when it closes). *Measured* (`pnpm perf`, production
  build, after the table's per-column measure): typing at 300 lines,
  edit → page median 145 ms, p95 282 ms (DS2's runs: 163/300 and
  136/258); at 4× CPU 258/941 ms (DS2: 244/871 — a little higher, within
  the spread seen run to run; A1's). Theme controls as before (pairing
  p95 160 ms). First screen 147.5 kB gzip (unchanged). Gate: 838 tests,
  typecheck, build, evals 6/6. Critique 31/40 (single context).

- **2026-11-18 — DS3 closed: logo, signature, pictures, payment QRs.**
  Done alone (review not independent). *Acceptance checks:* written first,
  in DS3's task text (1–8; 5 amended while building). *Model* (decision
  29): `Business.logo`/`signature` by asset hash, `defaults.paymentLink`,
  `Document.paymentLink` (≤ 300); image blocks name `logo`, `signature`
  or a `picture` with its asset; a `qr` block (`transfer` | `link`, size,
  caption). No schema version change (new fields only); local data kept.
  `transferQrText` (core: EPC069-12 v002, total — added to the
  never-throws list), `qrSvg` (document/qr, uqr), `freezeImages` at issue,
  `designAssets` for storage and archives; storage checks businesses,
  designs and issued records' frozen designs for their images (ARCHITECTURE
  55); images go to each render worker once (56); a missing image or QR
  keeps its room in print (57 — found live: a logo block without a logo
  outlined room on the page that the PDF did not keep). *UI:* "Add to
  this section" (a choice and an Add button — a select acting on change
  adds a block per arrow key on Windows/Linux), image and QR options with
  Remove, `ImageChooser` (thumbnail, choose/replace/remove, refusals with a
  next step) in the panel and in Business settings ("Logo and
  signature", default payment link). *Verified live* (dev, browser pane):
  added a logo through the panel and gave its chooser a 2400×720 PNG
  (stored at 2000 px), moved it above the title; a transfer QR on the
  dirham invoice outlined "A transfer QR is for euros only."; with an
  IBAN, EUR and a default link set in Settings, a new invoice of
  €1,500.00 drew the transfer QR — decoded by Chrome's BarcodeDetector on
  the page and from the exported PDF (pdf.js render): `BCD/002/1/SCT/
  AGRIFRPP/Kestrel Labs SARL/FR76…189/EUR1500.00`; switched to the link
  QR, edited the link on the page (re-encoded), Cmd+Z restored it; added
  and undid a signature (focus to its row, announcement); issued LS-001,
  replaced the logo with a WebP (stored as PNG) — the issued page and its
  stored PDF kept the first logo, the draft took the new one; a PDF and a
  damaged PNG were refused with a reason. No console errors. *Tests:* EPC
  text, QR decoded back with jsQR (UTF-8 too), layout ops, schema rules,
  render (placement, room kept, Page view = PDF, 0–40 lines), storage
  (refuse/in use, frozen design), engine (frozen logo, backup carries it,
  default link), render client (each image once per worker); seven
  probes (mutations) each failed a test. The test PDF's QRs were also
  rasterised (pdftoppm) and decoded with jsQR. *Measured:* opening a
  document with a logo, 50 ms to the toolbar (second open in a session);
  first screen 143.9 → 147.5 kB gzip — the QR encoder had first ridden
  onto it (151.2) through `recordView`, so the view now takes the encoder
  as a dependency and it loads lazily (own chunk). *Not verified:* a real
  banking app scanning the QR (owner: open the euro invoice's PDF on
  screen and scan it with a banking app's "scan to pay" — it should fill
  in Kestrel Labs SARL, FR76 3000 6000 0112 3456 7890 189, €1,500.00);
  the cold first-open time of a document with images alone; VoiceOver.
  Critique: 31/40 (single context; notes folder) — two wording fixes made.

- **2026-11-18 — DS2 closed: the layout editor; the accent reaches the
  table and the amount due; a font pairing never adds a page.** Done alone
  (review not independent). *Acceptance checks:* written first, in DS2's
  task text (1–8). *Model* (decision 28, design version 2 — the database
  starts afresh: version-1 designs and snapshots in a test library no
  longer parse; `__seedFixture()` reseeds): `sections`, each one to three
  columns of leaf blocks (`group`, `columns`, `spacer`, `rule` are gone;
  room above, `push`, the divider, shading, padding, keep-together are the
  section's); `hidden` on sections and blocks; the items block's `rows`
  (lines | banded) and `header` (none | shaded | accent), the totals'
  `due` band; `DesignSchema` refuses a design that leaves off the title,
  the number, a party, the lines or the totals, a second lines table or
  totals, and two sections of one id (ARCHITECTURE 53). `layout.ts`: the
  editor's operations as pure functions (move a section; a block within its
  column, across columns and sections; step a block with the keyboard;
  column count; a split snapping to 25/33/40/50/60/67/75 % within 3; hide
  with `canHide`; add and remove an empty section), 14 tests.
  *Program:* sections; the accent-filled header prints white labels; a
  filled cell is stroked in its own colour (seams showed between header
  cells in the pane); the amount-due band is exactly the ruled row's height
  (a taller band moved LS-001's footer to page 3 — caught by a test) and,
  with a band, every totals row is inset like it (the band first wrapped
  "Balance due"); the item column keeps a third of the table, the others
  narrowing together (8 custom columns tested); **every family's text box
  is Inter's** (ARCHITECTURE 30): before, every non-Inter pairing set LS-001 on 3
  pages (the hand-off said Elegant and Editorial; all five did), now 2, a
  field as tall and as high on the page in every pairing; the pagination
  series runs in 6 pairings × 2 starters against Inter's page counts.
  *Contrast:* `accentUse(design)` — a filled header asks 4.5:1 of the
  accent (small white labels), a shaded amount due or accent text in a
  shaded section checks the accent on the fill, a block styled in the
  accent at a small size asks 4.5:1; the fix button uses it. *Engine:*
  `editDesign` takes `sections` (whole, or one by `{ id }`); only a number
  or a string coalesces (ARCHITECTURE 54) — tested by two quick moves on one
  path, proved by putting the old rule back (fails: one undo took both).
  *UI:* the Design tab's "Lines and totals" (header, rows, the five
  optional columns — the unit among them —, descriptions, the amount due,
  the totals' side) and "Layout" (`LayoutPanel.tsx`): sections named by
  what they show, each with a drag handle, ↑/↓ and show/hide; opened, its
  columns (one/two/three), split slider with the detents marked (or width
  presets for three), each column's blocks with a handle, ←/↑/↓/→,
  show/hide and their own settings (alignment; size, weight and colour
  role; meta layout and rows; party label and detail size; payment layout
  and columns), room above, line above, padding, shaded, keep on one page,
  at the page's foot; add a section, remove an empty one. Focus follows a
  moved row (its new section opens), and a live region says where it went;
  a required block's "Hide" is focusable and says why (`aria-disabled`).
  *Verified live* (dev build, browser pane, LS-001): accent header, banded
  rows, the unit column (descriptions then wrap: 3 pages, content reflow),
  accent amount due; then LS-001 rearranged through the panel — the title
  to the right column, From up into the header and left, the number and
  dates down beside Bill to, the header shaded and split 50/50 (49 snapped
  to 50), the parties' line removed, Notes hidden, the footer under an
  accent line with the payment details as a list, the accent green, the
  title right-aligned and bold. The exported PDF, captured in the page and
  read back with pdf.js, shows the same layout and breaks its pages where
  the Page view does (lines 01–11, 12–26, then the footer; annexes after).
  Cmd+Z took back the weight alone, then the alignment; redo restored both.
  A section and a block moved by drag (DragEvents dispatched in the page:
  the pane's synthetic mouse does not start a native drag) and both drags
  undone exactly. A custom amber accent with the filled header warned
  "3.8:1 … needs 4.5:1" on the page and on the shading; the fix set
  #966700 and the warning went. The design survived a reload. Found and
  fixed live: focus dropped to the page after a move; one open section at
  a time hid a block moved into a closed one; rows overflowed the panel; a
  shaded section or a line with no padding sat on the text. *Not done:* a
  native mouse drag (not testable in the pane — the drag handlers were
  driven with DragEvents); on-page dragging with guides and a link from a
  panel row to its region on the page (hand-off); VoiceOver on the Layout
  group (the owner's: Tab through a section row — "Move … up", "Hide …"
  pressed —, press an arrow and listen for "…: section 3 of 6", press
  "Hide Lines" and listen for why). *Critique* (`impeccable`, single
  context, 29/40, notes folder; detector clean): P1 no row↔page link; P2
  the tab's length and the dense block rows. *Measured* (`pnpm perf`,
  production build, headless Chrome, two runs): typing at 300 lines 1×
  median 163 / 136 ms, p95 300 / 258 (DS1's run: 133 / 248); 4× 244 /
  248, p95 871 / 890 (242 / 859) — the first run's 1× rise did not repeat,
  and the native compiler shows the table's `layout()` costs nothing (76.7
  vs 76.8 ms cold, 6.7 vs 7.0 warm). Theme controls: pairing p95 160 ms,
  tone 163 (DS1: 157, 153). *Bundle:* 143.5 → 143.9 kB gzip (the design
  schema; the editor is in the lazy Design chunk). Gate green: 723 tests,
  typecheck, build, evals 6/6 and the size check.

- **2026-11-17 — DS1 closed: saved designs as records, the theme
  editor.** Done alone (review not independent). *Acceptance checks,
  written first:* each control (fonts, accent, neutrals, spacing, paper,
  margins) changes the page and undoes; editing a starter copies it, the
  copy and the change one undo step, a drag one step; contrast warnings
  for text under WCAG AA, with a fix; the PDF export and issuing use the
  draft's design; an issued document keeps its snapshot after the design
  changes; designs survive a restart, a backup and an `.invoice` package;
  storage refuses a bad design, a starter's id, a delete; new fonts print
  without warnings, CJK fallbacks kept; three themes on LS-001; the
  `impeccable` critique run. *Storage* (decision 27): a `designs` table
  (`DesignRecordSchema` in `rules.ts`, tombstoned, never a starter id;
  IndexedDB schema version 2 adds the store — existing test libraries keep
  their data, nothing moved); 3 contract cases × 2 adapters. *Engine:*
  `editDesign` (copy-on-first-change of a starter or a deleted design,
  "Classic (edited)", "(edited 2)"…; only name/theme/margins/pageFooter),
  a `designs` query (live designs, drafts on each), `DocumentView.design`
  (a draft's resolved design; an issued document's snapshot, read with its
  PDF hash), issuing given the design; undo coalescing now joins a change
  to the step that created its record (the copy); backups and packages
  carry designs. 8 engine tests (one proved by putting the old coalescing
  rule back: it fails). *Design model:* `contrast.ts` (WCAG ratio, which
  text prints where, `fixContrast` mixing toward black or white just
  enough), `options.ts` (6 font pairings, 4 tones, 10 accents, 3 margin
  presets — each tone with each accent passes AA, tested). The starters'
  muted grey #777777 read 4.48:1 on white, under AA: now #6e6e6e (5.1:1);
  the title and the rule above the amount due take the accent (a
  starter's accent is its ink: no visible change). *Fonts:* Source Serif
  4, Source Sans 3, Playfair Display, IBM Plex Sans (OFL, 400–700, from
  `@expo-google-fonts`' TTFs, licences beside them) and Noto Sans Arabic
  500/600 — bundled and precached (ARCHITECTURE 52); the hand-off's "Arabic
  prints lighter" is fixed (test: an Arabic name at 600 embeds
  NotoSansArabic-SemiBold, and fails without the file). A render test per
  pairing (no font warning, the families embedded; it fails with
  "unknown font family" when a family's files are missing). Precache 44 →
  73 entries, 37.8 → 42.5 MB. *UI:* the side panel's Details | Design
  tabs (arrow keys, remembered); `DesignPanel` (pairings previewed in
  their own faces under separate names, swatches, tones, each colour,
  contrast warning with "Make … readable", density slider, paper, margin
  presets and mm fields); Settings lists saved designs as defaults.
  *Verified live* (dev build, browser pane, LS-001): a pairing makes
  "Classic (edited)" and sets Playfair/Source Sans; tone and accent
  apply; three Cmd+Z undo accent, tone, then pairing with the copy (back
  on Classic, the copy gone from the list), three redos restore all; a
  slider drag is one undo step; pale labels (#bbbbbb) warn "1.9:1 … needs
  4.5:1" on page and shading, the fix sets #6e6e6e and the warning goes;
  wide and custom (30 mm) margins; the exported PDF (read back with pdf.js)
  is set in PlayfairDisplay-SemiBold and SourceSans3, A4, annexes after;
  a duplicate issued in the design keeps its navy title after the design
  turned rust and a reload; no console error. Three themes shown on LS-001
  (Elegant + rust + wide; Editorial + cool + teal; Technical + soft +
  blue + narrow + compact). One reading of "Used by 3 drafts" from a
  0.6×-scale screenshot did not reproduce: storage and the operation log
  hold two drafts on that design, and the text read 2 every time after.
  *Measured* (`evals/design.perf.ts`, production build, headless Chrome,
  input → just past the paint, LS-001; 1× / 4×): accent median 103 / 116,
  p95 103 / 132; pairing 97 / 115, p95 157 / 195; tone 98 / 115, p95 153
  / 118; density 100 / 46, p95 118 / 67; margins 46 / 111, p95 110 / 115.
  **Over the 100 ms p95 for fonts and tones:** a design change lays the
  whole document out again (~75 ms compile, measured in the page) — for
  A1. (The harness first reported 1.95 s for margins: its first click
  chose the preset already chosen and was timed to the next change; fixed.)
  In the dev build the pane measured 124–212 ms. *Critique* (`impeccable`,
  single context, 30/40; notes folder): P1s — the accent reaches too
  little of the page, and a pairing can add a page (LS-001: 2 pages in
  Inter, 3 in Elegant and Editorial: Source Sans 3's taller line box) —
  both moved to DS2 (hand-off); the colour inputs' names were their hex
  values (fixed). *Not done:* a design list with delete/duplicate (DS4);
  user fonts on desktop (DT); VoiceOver on the Design tab (the owner's:
  Tab into the Design tab, arrows across the pairings and swatches, check
  each is announced by name and state). *Bundle:* the Design tab loads
  lazily (as the Sheet view does): with it on the first screen that grew
  140.8 → 146.9 kB gzip; lazy, 143.5 kB (the design schema the page
  already imports grew, the tabs, Settings' design list). Gate green: 691
  tests, typecheck, build, evals 6/6 and the size check.

- **2026-11-17 — The owner's open items: a perf harness, a warm spare
  render worker, a size check in the gate.** Done alone (review not
  independent). *Harness* (`pnpm perf` in `evals/`, not in the gate):
  Playwright on the production build in Chrome, a fixture of 10,000
  register documents plus 300- and 1,000-line drafts
  (`evals/perf.fixture.ts`, built by `registerLibrary`, now shared with
  `__seedRegister`), restored through the app (24 s), each budget plain
  and at 4× CPU (`Emulation.setCPUThrottlingRate`); input timestamp →
  just past the paint; results in `evals/.perf/`. *Measured* (Apple
  Silicon, headless Chrome; 1× / 4×): register cold open, its count line
  painted (Element Timing) **368 / 532 ms** (budget 1.5 s); state filter
  **14 / 35 ms** median, p95 27 / 62 (budget 100); sort **20 / 69 ms**;
  Sheet view scrolling 1,000 lines **53.4 / 39.2 fps** (frame p95 17 ms
  both; a single long first frame of 0.6 / 2.7 s when scrolling starts —
  for A1); typing at 300 lines, key → page **133 / 242 ms** median, p95
  248 / 859, worst 269 / 886, over 500 ms 0 / 7 of 120. *Search:* in the
  visible pane (production build, real keys) a keystroke that changes the
  result paints in **13–17 ms**; the harness reports ~330 ms because, in
  headless Chrome, the deferred result commits only when the next key
  arrives (300 ms later) — not yet explained, so not a measurement (A1).
  *Warm spare* (`RenderClient`, ARCHITECTURE 32): past the soft limit a second
  worker starts, renders the last request once unseen, and takes over at
  the hard limit or when typing pauses. Before (same harness): 4 / 8 waits
  over 500 ms, worst **1,555 / 2,131 ms**, 88 of 120 keystrokes reaching
  the page; after: 0 / 7, worst **269 / 886 ms**, 120 of 120. Live
  (visible pane, production build, 300 lines): 72 keystrokes, worst 292 ms,
  none over 500 ms, while three render workers were started (the first, a
  spare, the next spare — one swap mid-typing). Tested first: four client
  tests (the warm-up shown to no one, the idle swap, the hard-limit swap
  with a late warm-up answer, a spare without a newly loaded font dropped).
  Also tried: `compiler.reset()` every 25 edits — the heap grows the same
  (Node, 300 lines, ~26 MB an edit either way), so it is not a fix.
  Memory: the spare holds its own (~150 MB at 300 lines) from the soft
  limit to the swap. *Size check* (`evals/bundle.check.ts`, in the gate):
  the first screen — entry and preloaded chunks — under 150 kB gzip
  (140.8 now). *Corrected:* SV4's entry first said the first screen fell
  to 93 kB; counting preloaded chunks it is 176.6 → 140.8 kB. *Not done:*
  VoiceOver (the owner's). *For A1:* set the budgets from these numbers;
  the scroll's first long frame; the 4× typing waits; the headless
  search timing; memory (the 640 MB hard limit plus a spare is above
  CLAUDE.md's 400 MB desktop budget).

- **2026-11-17 — SV4 closed: paste, import from CSV/XLSX, export to CSV;
  first-screen JS 177 → 141 kB.** Done alone by one agent (review not
  independent). *Acceptance checks, written first:* the task's Done when; a
  French Excel paste (`1.234,56`) reads right; an import is one undo step
  and runs `applyDrivenFields` (via `editLines`); clients come in all or
  none; nothing is guessed silently (each unreadable cell named); export =
  what the register shows. *Formats* (`formats/src/table.ts`, `xlsx.ts`):
  CSV parse (RFC 4180), delimiter / decimal mark / date order / encoding
  sniffed (BOM, else strict UTF-8, else Windows-1252 — decoded by our own
  table: Node's TextDecoder reads it as Latin-1, € lost); `normalizeNumber`
  takes grouping only in threes (`1,5` with a point is refused, never 15);
  the first sheet of an .xlsx read on our zip container with a small XML
  scanner (shared strings, rich text, date and percent styles, 1904 dates,
  15 significant digits) — no spreadsheet library (the maintained ones are
  300 kB+ or not on npm); `writeCsv` (ARCHITECTURE invariant 49). *Engine:*
  `importClients` (one changeset, one undo step, each record parsed).
  *UI:* `sheet/importTable.ts` (pure: mapping guessed from EN/FR headings,
  lines and clients planned, `linesEdit` fills a new draft's blank line
  first), `ImportDialog` (settings correctable, mapping, a preview showing
  values as the grid will read them, unread cells and left-out rows named,
  Import button kept in view), `ExportCsv` (asks comma or semicolon layout,
  this computer's first — the owner's Excel is French), Sheet bar
  Import…/Export CSV, Clients Import…, Home Export CSV. Paste now reads the
  range's numbers and dates by its own cells (ARCHITECTURE invariant 48). A custom
  date column's codec reads ISO only (other text made the whole edit
  refused). *Measured:* 10,000-row CSV (643 kB) read 33 ms + planned 49 ms
  (dev build, visible pane — one-off, on choosing a file). *Checked live*
  (dev, browser pane): French Windows-1252 CSV → 3 lines, one unreadable
  cell named, page totals right; one Cmd+Z removes the import, redo brings
  it back; French client list → 3 added, 3 left out with reasons, one undo
  removes all; French paste; register export = the 10,473 rows shown, BOM,
  `;` and decimal commas; lines export. *In Excel (French, macOS):* the
  semicolon file splits into columns; a 24-digit RIB, `00123` and a SIRET
  stay whole (as text, behind an invisible tab); `=1+1`, `@SUM(1)`, `-1+2`,
  `+33 6…`, `=HYPERLINK(…)` show as text, not run; numbers are numbers;
  accents intact. *Bundle:* the first screen carried Dexie, immer and the
  engine because our packages did not declare `sideEffects: false` (ARCHITECTURE
  invariant 50); with it, the first screen went from 176.6 to 140.8 kB
  gzip, counting the chunks `index.html` preloads (the entry alone fell
  from 183 to 93 kB, but some shared code moved into preloaded chunks: this
  entry first said "93 kB", corrected the same day). SV3's 14 kB growth
  was `@tanstack/virtual-core`, which the register needs. Production build smoke-tested (register, document page, PDF
  rendered 40 kB, Issue dialog, Sheet, both import dialogs, Clients,
  Business; no console errors); evals 6/6. *Not verified:* a real
  Excel-written .xlsx (only hand-built workbooks in tests — the owner can
  try one); Excel on Windows and in English (the comma layout); Numbers
  and Google Sheets. *Once:* the IME-undo eval hung 8.8 min (its 90 s
  timeout not honoured — a CDP call stuck) in one full run; it passed
  alone and in the next full run (25 s). *Follow-ups:* importing into a
  new custom column (today a file's column maps only to existing ones);
  the clients' import notice stays after an undo.

- **2026-11-16 — SV3 closed: the register.** *Engine:* the `library`
  query is split into `directory` (businesses, clients, documents per
  client — every screen) and `register` (every document's summary — Home
  only). Before, every screen subscribed to the whole library, so with
  10,000 documents each keystroke in a draft sent 10,000 summaries to the
  page; the directory is now the same object while a document is edited
  (engine test). *Home is the register* (`app/register.ts`, pure and
  tested; `app/Home.tsx`): columns number (with the invoice a credit note
  corrects), client (with what the document is for), issued, due, state,
  total, paid, balance; sort by any column (`aria-sort`, nothing-to-sort-by
  last, ties newest first); filters by state (all, drafts, unpaid,
  overdue, paid, credit notes), year and client, and a search over number,
  client (saved and printed names), first line and credited number, with
  case and accents folded ("lodz" finds "Łódź"); group by client
  (unregistered last); per-currency totals of what is shown — invoiced,
  credited, paid, outstanding, overdue — and the drafts counted apart;
  rows virtualised against the window (`useWindowVirtualizer`), ↑ ↓
  PageUp/PageDown Home End between rows; **N** makes a new draft — for the
  client filtered on, if one is; filters, sort, grouping and scroll kept
  for the tab when a document is opened and left. `formatDate` gains a
  short form for dense lists (`7 Sep 2026`). Dev: `__seedRegister(n)`
  (`apps/web/src/dev/registerSeed.ts`) adds n documents made by core's own
  issuing rules — drafts, issued invoices paid, part paid, unpaid and
  overdue, credit notes; two currencies; 60 clients — through the
  engine's `importArchive`.
  *Measured* (10,472 documents: 10,000 generated, their 470 credit notes,
  the worked example). Before, development build: Home shown 14.1 s after
  a reload, a search keystroke 346 ms. After — **production build**
  (`build:perf`): cold reload to the register's rows committed **580 ms**
  (budget 1.5 s; the pane was hidden at the time, so paint was not
  timed — the browser's paint and Element Timing entries are not recorded
  in a hidden pane; `elementtiming="register"` is on the count line for
  A1); a state filter committed in **7 ms**, a sort of all rows by client
  **26 ms** (budget 100 ms). In Node: 10,000 rows built 17.7 ms, filtered
  0.9 ms, sorted 13.8 ms, totalled 1.0 ms (a test). Development build,
  pane visible: search keystrokes 40–130 ms to the next frame. 30 rows in
  the DOM at any time.
  *Verified live* (development build): search "harbor" (747 of 10,472);
  sort by balance (`aria-sort` descending); state "Overdue" (only overdue
  rows); group by client; ↓ three rows and End to row 10,471 (scrolled
  there, focused); N with a client filter made a draft for that client
  and opened it; back on Home the filter and count were as left;
  screenshot. *Review:* by the implementing agent against the task's
  checks, not independent. *Not verified:* VoiceOver on the register;
  4× throttled; a production search keystroke to paint. *Left:* sorting
  by an amount compares minor units across currencies (no rates: a mixed
  list is ordered by face value); credit notes are not netted against the
  invoice they correct in "Outstanding" (they are shown as Credited);
  the register's look awaits the impeccable critique (DS / A3); the
  first screen's JS grew from 165.0 to 178.9 kB gzip (the virtualiser and
  the register now load with Home; budget 200 kB) — A1 should find what
  else came with it. Gate green (584 tests, 6 evals).

- **2026-11-16 — Evals: the owner's defects kept fixed (owner's request).**
  The owner asked that the typing flash and the Cmd+Z behaviour become
  evals "so no future edit will introduce it". pstack (the owner's pointer)
  has no eval directory: its rule is a cheap regression check of the
  failure on the surface where it happened, committed with the fix. So:
  `evals/` (workspace package `@inevoice/evals`), Playwright 1.64.1 driving
  the production build in the installed Chrome (`channel: "chrome"`, no
  browser downloaded), each test restoring a fixture backup through the
  Setup screen; `pnpm eval`, now part of the gate (CLAUDE.md). Six evals,
  ~25 s: no painted frame of the page at another size while typing, on
  LS-001 and 300 lines (a MutationObserver at the end of each patch's task
  and the SVG's width in every animation frame); field boxes within 2.5 px
  of their text at both ends of 300 lines; one undo step for a Japanese
  composition over a selection (Chrome's `Input.imeSetComposition`; the
  selection cleared just before it as macOS's IME does); Cmd/Ctrl+Z on the
  Arabic layout (`key` "ئ", `code` KeyZ); two fields undone one at a time.
  *Proved by mutation*, each defect put back and its eval failing with the
  owner's symptom: sizing only in the effect — 24 and 16 unsized patches;
  sizing from the page width — a box 14.1 px off; no `continues` — the
  title left "empty"; `key` only — the Arabic title not undone. Chrome's
  emulated IME alone did not reproduce the two-step undo (it clears no
  selection as an edit of its own); the eval says so where it models it.
  This brings A1's Playwright harness forward; A1 adds the budgets.

- **2026-11-16 — PV2 follow-ups from the owner's tests.** (1) **An IME
  edit took two undo steps** (title → empty → old): the composition
  clears the selection as it starts and commits seconds later, past the
  1.5 s typing window. `editDocument` gains `continues`; the field sends
  it at composition end when it sent an edit as the composition began,
  and skips input events inside a composition (engine test). Owner: "Undo
  is working now great". (2) **The page flashed on every keystroke**
  (owner's screen recording: frame-difference analysis showed the page
  drawn for one frame smaller and to the left). A patch rewrites the SVG
  root's attributes, `style` included, and its size was restored only in a
  React layout effect, which runs after a re-render React schedules as a
  later task — so a frame could paint at the SVG's intrinsic size. The
  size is now set in the same task as the patch (`sizeSvg`). Probe: at the
  end of each patch's task the SVG was unsized 20 times in 40 before, 0 in
  20 after. (3) **Field boxes drifted from their text** in long documents
  (owner's screenshot, 300 lines): typst.ts rounds the viewBox up to whole
  points, and the SVG was sized from the exact page width, so the drawing
  was shrunk and centred — up to 10 px off at the ends. Sized from its
  viewBox, boxes are within 0.1 px of their text across the document
  (measured against the drawn glyphs' boxes). ARCHITECTURE invariant 47.
  *Review:* by the implementing agent, not independent. *Not verified by
  the owner yet:* the flash fix (the probe stands in).

- **2026-11-16 — CJK fonts on demand (decision 26, from PV2's IME test).**
  `packages/document/fonts/`: Noto Sans JP, SC, TC, KR, Regular, the region
  subsets from notofonts/noto-cjk (OFL, `OFL-NotoSansCJK.txt`), 4.5–8.3 MB
  each. `render/src/scripts.ts` decides which to load (`fontsToLoad`:
  Hangul → KR, kana → JP, Han → the document's `hanPreference` — client's
  country, business's, browser languages — then SC, TC, JP, KR while
  characters stay missing); `RenderClient` gives the needed ones to a fresh
  worker (the one way typst.ts takes a font) and renders whole on it, with
  no tofu warning meanwhile (`loadingFonts`); a font that cannot be fetched
  is not asked for again and the warning tells the user to connect once.
  The program falls back to `/fonts.json`'s families (only loaded ones are
  named). Issuing (`createPdfRenderer`, `font-plan.ts`) makes the same
  choice and keeps in the issued record the fonts that printed something.
  The service worker caches `.otf` on first use (CacheFirst), not in the
  precache (still 44 entries, 37.8 MB). Tests: the choice (pure), the
  real fonts' coverage, the WASM host printing 日本語 on the page and in
  the PDF, the client's init message parsed by the worker's own schema
  (a key too many once passed the fake worker and stopped the renderer in
  the app — found live). *Verified live* (development build): the owner's
  日本語 title from the IME test now prints in Noto Sans JP (screenshot),
  Arabic unchanged, no warning, no console error. *Not verified:* the
  service worker's cache of an `.otf` offline (production build), a
  Korean or Chinese document in the browser (the tests cover them), the
  issued PDF in the browser. Gate green (42 files, 574 tests); first
  screen 164.8 kB gzip.

- **2026-11-16 — PV1–PV3 closed.** *Decided by the owner:* edit-mode
  affordances take no room — **the Page view is the PDF**. An empty value
  inside a line that prints anyway (a party's name, a line's title, unit or
  custom cell) is an affordance when editing and the same text hidden in
  print (`ghost`, Typst's `hide`), so both lay out alike; an empty optional
  line or block (due date, terms, an address line, city, country, email,
  notes, thank-you line, footer text) is left out of both and added from
  **"Add to the page"** in the side panel: it opens on the page, and is put
  away again if left empty. `recordView` takes `open` (the field being
  added) and returns `closed` (what the list offers). LS-001 in the Page
  view is now 2 pages, as its PDF (it was 3). A render test holds every
  printed field where the Page view puts it — both designs; LS-001, a
  sparse draft, 40 lines.
  *Found by measuring, fixed:* (1) the bench hung at 300 lines: an edit
  merged into the whole re-render a worker recycle queues took the
  recycle's time, so its result looked older than the edit it showed
  (`RenderClient`, tested). (2) **Edit → pixels at 300 lines was 402 ms**,
  two long tasks a keystroke: a patch resets every page group's `style`,
  `cullPages` then read `scrollTop` — a 59 ms forced layout with all 14
  pages visible — and hiding them again cost a ~130 ms repaint. `cullPages`
  now reads the scroll position kept from the scroll and resize events:
  148 ms, no long task. (Hiding by stylesheet rules instead was tried and
  dropped: scrolling fell from 112 to 106 fps.) (3) On a non-Latin
  keyboard layout Cmd/Ctrl+Z was not recognised (`key` is the layout's
  letter) and fell through to the field's own undo: `historyKey` reads the
  physical key then (tested; the Sheet view's editor uses it too).
  *Measured* (performance build — production React with the seed —
  browser pane visible at 120 Hz, Apple Silicon, unthrottled; the pane
  cannot throttle the CPU, so there is no 4× run). **Page scroll**
  (scripted, 1,440 px/s, frame-to-frame times): LS-001 120 fps, median
  8.3 ms, max 9.4–16.6 ms, no frame over 16.7 ms in two runs; 300 lines
  112.9 fps, median 8.3, p95 9.2, p99 33.4, max 50 ms — 12 of 904 frames
  over 16.7 ms, each a culled page first drawn; at 7,200 px/s 102 fps, p95
  16.7 ms. **Edit → pixels in the Page view** (40 edits to a title, from
  the input event to the frame after the SVG changed): LS-001 medians
  37.2 / 38.8 / 48.6 ms and p95 74.9 / 106.8 / 58.9 ms over three runs, no
  long task (budget ≤ 100 ms p95 at 50 lines: met in two runs of three at
  26 lines — A1 calibrates with a harness); 300 lines median 148 ms, p95
  238–281 ms with the recycles in it. **`#/bench`** (development build,
  render only): 26 lines median 23.8, p95 30.8 ms; 100 lines 58.6 / 84.9;
  300 lines worker 113 ms, edit → pixels 292 ms there (the bench page
  draws every page, with no culling). **Worker recycling, live:** 1,000
  edits of LS-001 ended at 243 MB of WASM memory (152 → 243; unbounded it
  reached 2.7 GB), median 24.8, p95 31.2 ms, the longest edit 484 ms — a
  recycle. Opening the 300-line draft: pages drawn 1.16 s after the click,
  two long tasks (174, 189 ms).
  *The real IME* (owner, macOS, the performance build): Japanese romaji
  → 日本語 composed and committed correctly, then printed as three tofu
  boxes with "No bundled font can print “日” “本” “語”" (decision 26);
  Arabic typed and printed right. Cmd+Z twice: the first cleared the
  Arabic title, the second restored both titles — see the hand-off, item
  2. *Verified live* (development build): "+ Notes" opens the note on the
  page with focus in it, typing prints it and Tab moves on; "+ Footer
  text" left empty goes away and its button returns; no console errors.
  *Review:* by the implementing agent against the checks above, not
  independent. *Not verified:* a 4× throttled run; VoiceOver on the "Add
  to the page" list. *Left:* the hand-off's list.

- **2026-11-09 — SV2 closed: the Sheet view's Columns panel.**
  *Built:* `sheet/ColumnsPanel.tsx` — "Columns" above the grid: add (named
  "Column N", never twice), name, type, formula (with a live hint: the
  value on line 1, or the error and why), "Sets" (nothing / quantity /
  unit price), "On the page", remove (no confirmation: undo brings the
  column back with its cells; focus goes to "Add column"). Every control
  is a command as it changes; names and formulas coalesce keystroke by
  keystroke into one undo step. The engine gains `editColumn` (one change
  and undo step for a column and its cells: a column that becomes computed
  loses its typed cells, a new type keeps each cell whose meaning survives
  — core's `convertCell`; "Sets" takes the field from any other column
  and is refused for a column without a formula). The grid shows computed
  cells read-only, their value or error (the detail on hover and in the
  status line); typing there says why nothing happens. The page prints a
  driven field instead of editing it, and names custom fields by their
  column for screen readers (they were read out by the column's id).
  *Decisions taken on the way, from the live check:* (1) a computed cell is
  **blank, not 0,** on a line where none of the typed cells its formula
  reads is filled, and then drives nothing — choosing "Sets: Unit price"
  had set all 26 prices of LS-001 to 0.00; fixed-price lines now keep
  theirs beside hourly ones. (2) A driven field is locked **per line**,
  only where the driving column has a value, so those fixed prices stay
  editable. (3) A column of the same name wins over `quantity`, `price`,
  `amount`; a percentage counts as a fraction (20 % is 0.2, as in a
  spreadsheet); `×`, `÷` and `−` are read as `*`, `/`, `-`. (4) Column names
  are unique (case and spaces aside) in the schema: formulas name columns;
  the panel says so instead of sending a clashing name. (5) **Issuing
  refuses** a document where a driving column is in error on a line (its
  field kept an older value) or a printed computed column is (it would
  print blank) — `columnProblems`; a driving value its field cannot hold
  (a negative quantity) is an error in the cell, not a valid-looking value.
  (6) A column kept off the page is not offered to the design at all, so
  `custom:<id>` cannot print it either.
  *Verified live* (dev build, browser pane, LS-001 seeded): through the
  panel, Hours (number), Rate (money, off the page), "Hours × Rate"
  (`[Hours] * [Rate]`, sets the unit price); keys typed in the grid,
  7.5 h × 600.00 → price 4,500.00 and amount MAD 4,500.00 on line 1, line
  2 keeping 465.00 and editable, line 1's price refusing typing with a
  message; Hours on line 2 driving its price, Cmd+Z from the sheet
  restoring 465.00; the formula edited to `[Hours] * [Rat` (#SYNTAX! in
  cell and hint) then `[Rat]` (#REF!), the price kept, one Undo restoring
  the formula; Remove Rate → #REF! in the dependent cell and a status
  offering undo, Undo bringing Rate back with 600.00; the page printing
  Hours and "Hours × Rate" (Rate kept off) — screenshots; a duplicate
  name refused inline and the field restored on leaving it; Issue… with
  the formula broken listing "Line 1: the column “Hours × Rate” cannot set
  the unit price (#REF! …)" with Issue disabled; no console errors.
  *Measured* (Node on the Apple Silicon Mac, not the browser): 1,000 lines,
  4 formula columns — `applyDrivenFields` 3.7 ms per edit, `computedCells`
  over every line 5.0 ms (17.2 and 16.5 ms before formulas were parsed once
  per set of columns). Gate green (39 files, 551 tests); first screen
  162.9 kB gzip, the sheet's chunk 16.5 kB.
  *Review* (an Opus agent of this session, not independent of the
  session): found the driving failures thrown away (now errors in cells
  and an issue refusal), the builtin-name shadowing, percent as points,
  duplicate names, "Sets" moved before being checked, focus lost on
  Remove, wrong messages, `−`/`×` refused, `convertCell` not reading as
  the app does, hidden columns printable by id, no input limits, no
  boundary around the panel, the hint not announced, and the per-line
  parsing cost — all fixed. *Left:* renaming a column breaks formulas
  that name it (keystroke by keystroke — references by id, or rewriting
  them on rename, would fix it; until then the cell shows #REF! and
  issuing refuses); a computed column made typed again does not keep its
  values; after Tab out of a grid editor, focus returns to the grid one
  frame later, and keys within that frame are lost (seen with synthetic
  keys only — for A3); the panel is cramped when the sheet is narrow, and
  the page's item column narrows as custom columns are added (DS2); the
  type label "Money" and the panel's wording await the impeccable critique.

- **2026-11-09 — SV2, first half.** Core: `formula/formula.ts`
  (exact rationals, `+ - * /`, comparisons, `ROUND MIN MAX IF`,
  `quantity`/`price`/`amount`, `[Column name]`; errors as values
  `#SYNTAX! #REF! #DIV/0! #VALUE! #CYCLE!`; rounding only when stored,
  half away from zero; property tests: never throws, exact arithmetic) and
  `formula/columns.ts` (`computedCells`, `applyDrivenFields`). The model:
  a column may have `formula`, `drives` ("quantity" | "unitPrice", one
  column each) and `hidden` (kept off the page); a computed column's cells
  are never stored. The engine applies driven fields in every document
  edit, same change and undo step (tested). The page: `custom:*` in a
  design is every printed custom column; starter designs put it before
  Amount; computed cells print their value (their error code in edit
  mode). Gate green (39 files, 537 tests).
  *Left for SV2:* the Sheet view must show computed cells read-only (value
  or error, `computedCells`) and offer a "Columns" control — add, rename,
  type, formula, drives, "Not on the page", remove (commands: `addColumn`,
  `set ["columns", {id}, key]`, `removeColumn`); live check in the UI
  ("Hours × Rate" driving the price, an error in a cell, the column on the
  page, screenshots); review; docs (CONTEXT terms *formula*, *computed
  column*; ARCHITECTURE invariant: computed cells are never stored, driven
  fields follow every edit).

- **2026-11-07 — SV1, the Sheet view's grid.** `packages/ui/src/sheet/`:
  `grid.ts` (selection and the spreadsheet keyboard — arrows, Shift to
  extend, Ctrl/Cmd to the edges, Home/End, Tab across and wrapping,
  Enter/Shift+Enter, F2, typing replaces, Delete clears, Ctrl/Cmd+D fills
  down, Ctrl/Cmd+A — pure and tested), `tsv.ts` (ranges on the clipboard
  as Excel writes them, quotes and CRLF included), `columns.ts` (item,
  description, quantity, unit, unit price, tax %, custom columns, the
  computed amount — read through the Page view's codecs, now
  `page/codec.ts`), `LineSheet.tsx` (virtualised rows, one focus stop,
  cells edited in place keystroke by keystroke, Escape restoring, copy /
  cut / paste of ranges, a paste past the last line adding lines, a status
  line saying what a paste did and which cells it could not read). The
  engine gains `editLines`: many cells and new lines as one change and one
  undo step (a paste, a fill down, a range cleared). The document screen's
  "Sheet" opens it beside the page (remembered); it loads lazily (14 kB
  gzip), so the first screen stays at 159 kB gzip.
  *Performance, found on the way.* Beside a 1,000-line page the sheet
  scrolled at 16.7 fps: every change in it cost ~50 ms of work the
  browser did for the page's 70,821-node SVG — not layout (containment
  changed nothing), but paint and the accessibility tree (`visibility:
  hidden` removed it). Fixed, sound with the diffs (decision 23): pages
  more than a screen away are drawn `visibility: hidden` (re-applied after
  each patch), and typst.ts's text-selection layer (5,269
  `foreignObject`s, unused by the app) is not drawn. The page canvas also
  re-rendered its ~4,000 field boxes at every page boundary while
  scrolling, for "Page X of Y" — the current page is now a small store only
  the indicator and thumbnails read — and wrote the scroll position to
  `localStorage` on every scroll event (now when scrolling pauses).
  *Measured* (production build, browser pane in front, Apple Silicon,
  unthrottled, 1,000 lines, both panes): sheet scroll 53.7 fps, median
  14.7 ms, p95 17.7 ms; page scroll median 8.4 ms (120 Hz), p95 66.7 ms (a
  culled page first drawn during a very fast synthetic scroll); pasting
  1,000 rows 1.07 s, one command. Development build before the fixes:
  sheet 16.7 fps, page p95 133 ms.
  *Verified live:* typing in a cell (real keys) updating the page at once;
  Cmd+Z from the sheet reverting both views; Shift+↓, Ctrl/Cmd+D, Delete,
  each undone; a paste at the last line adding two lines and reporting an
  unreadable cell; a refused paste (found: an emptied optional cell read
  as `null`) changing nothing and saying so; screenshot of both panes.
  *Not verified / open:* the 4× throttled run (the pane cannot throttle);
  a screen reader (VoiceOver) on the grid; typing from an IME or dictation
  starts an edit only through F2 or a double-click (the grid starts edits
  on keydown, which they do not send) — for A3. The toolbar wraps when the
  sheet is open at this window size (for the UI critique). Refusal
  messages from the model are technical ("lines.26.description: Invalid
  input") — for A3's wording pass.
  *Review* (an agent of this session) — fixed: the cell editor followed a
  row number, so a line inserted or removed meanwhile (another tab, an
  undo) moved it onto another line, which the next keystroke or Escape
  then wrote (it now belongs to a line and a column, and stops when its
  line goes); a description edited in an `<input>` lost its line breaks,
  and copy wrote " ⏎ " into the data (a textarea now, Alt/Shift+Enter for
  a break; copy carries the stored text); a row scrolled to could sit under
  the sticky header (`scrollPaddingStart`); Ctrl/Cmd+Z in a cell left text
  that the next keystroke resent (it now leaves the editor first); Escape
  could miss a revert before the engine's echo (it reverts whatever was
  sent); the header row lay outside the grid and the active cell could be
  virtualised away under `aria-activedescendant` (the scroller is now the
  grid, the focus row always rendered); the sheet did not reflow below
  900 px; unreadable text was dropped without a word (the status says so);
  the page's line shortcuts acted on its last line while typing in the
  sheet; a scroll position was lost leaving within 300 ms. Left: SV1's
  60 fps (53.7 measured); Escape adds an undo step of its own.

- **2026-11-07 — V1, Q3, Q2: review.** A review agent read the three
  commits. Fixed: a tab's "Reload" reloaded every other tab without
  waiting (vite-plugin-pwa reloads on `controlling` unless `onNeedReload`
  is given — other tabs now say "updated in another tab"); `settled()`
  could hang the banner (10 s, then it says the last change is not saved
  yet) and edits could slip in between it and the reload (the page is
  covered); no boundary at the root, around a document screen or the issue
  dialog — a throw there blanked the app (now each has one, the document's
  and the page's with "Back to documents", the root's with "Reload the
  app"); the issue dialog dropped a refused numbering code (it says so
  now); issued records named fonts by their hashed URL when the hash held
  a "-" (names now come from the source list); a v2 tab blocking the
  deletion left "Loading…" for ever (it now fails with "close the other
  tab"), and v2 is told by its own `invoices` store, not by a missing one;
  Copy details' fallback never ran without a clipboard; de-duplication
  mixed a region's report with a notice; focus is moved to a fallback that
  replaced it; the fallback no longer claims nothing was lost.
  `catchUnhandled` runs before the first render. Docs made true (hand-off,
  ARCHITECTURE invariants 39–40 and a path). Left: the v2 clean-up runs on every
  start until A4 removes it (noted in its code).

- **2026-11-07 — Q2, the offline web app.** `vite-plugin-pwa` 2.0 (Workbox):
  a service worker precaches everything the app runs on — 43 entries,
  37.7 MB, of which Typst's compiler WASM is 28 MB (11 MB compressed) — the
  shell, both workers, the renderer WASM, the ten bundled fonts, pdf.js;
  navigation falls back to the shell. Manifest (standalone, theme colour,
  192/512/maskable icons drawn for it), theme colour and touch icon in the
  page. Updates wait: a banner offers "Reload", which first waits for every
  command sent to be answered (`EngineClient.settled()`, new), then
  activates the new version; nothing reloads on its own. "Inevoice now works
  offline on this device" once precached.
  *Verified live* (production build, `vite preview`): after one visit the
  worker was active with both WASM files, the fonts and all workers cached;
  the server stopped (fetches failing), a reload opened Home, the invoice
  opened and drew its page, took an edit, and exported a PDF (29 kB). A
  rebuilt version served: the banner offered it, "Reload" switched to it,
  the offline edit still there. The manifest is linked and complete.
  *Not verified:* the browser's install prompt (the pane offers none to
  click); issuing offline (it needs the same WASM and fonts, all cached).
  *Note:* a first visit downloads the whole precache in the background;
  on a slow line that is the 11 MB WASM — A1 may want it fetched after the
  first screen is idle (it already is: the worker installs after load).

- **2026-11-07 — Q3, error boundaries and one error sink.**
  `packages/ui/src/errors.tsx`: `reportError(error, context)` — one sink
  (`createErrorSink`, tested: the same error from the same place within
  10 s is counted, not logged or shown again; the newest 20 kept; never
  throws on whatever was thrown) — and `ErrorBoundary` per region: the page,
  the toolbar, the document's details, the annexes, the payments, the
  documents list, the clients, the business settings, the first-run screen.
  A region that fails says so in its place ("Your data is safe: nothing was
  changed"), with "Try again" and "Copy details" (stack, component stack,
  time); the rest keeps working. Refused commands go to the sink (callers
  that word their own refusal — the issue dialog, backup and import — say
  so with `useCommand({ ownsErrors: true })`), and so do uncaught errors,
  unhandled rejections and the library failing to open; the sink's
  notices show bottom right with "Copy details" and "Dismiss". React's
  root hooks: a caught error is left to its boundary, a recovered one is
  logged without a notice, an uncaught one is a notice. Development:
  `__throwIn("page")` (each region's id) arms that region to throw.
  *Verified live:* each of the nine regions thrown in turn — its fallback
  shown, the page still editable with a side region down, navigation still
  working with a screen down, "Try again" restoring a region; an uncaught
  timer error and an unhandled rejection shown as notices; a region's own
  failure not repeated as a notice. Found on the way: React retries a
  failed render once, so a throw-once tripwire was never seen (it now
  throws until caught); React's "recovered" report reached the window as an
  error and became a confusing notice (root hooks now).
  *Not verified:* a refused command's notice through the UI (the path is
  the same sink; none of today's controls can provoke a refusal on demand).

- **2026-11-07 — V1, the app on v3.** `apps/web` boots the v3 app at its
  root (`Root.tsx`; routes under `#`; `#/next` is gone, `#/bench` stays in
  development) on the database `"inevoice"`. The engine worker, holding the
  engine lock, deletes `"inevoice-next"` and a v2 `"inevoice"` before it
  opens the library — told by the asset-bytes store a v3 library has (no
  migration, decision 18; any local test data is gone with it). Deleted:
  `packages/templates`, react-pdf and the v2 export path of
  `packages/pdf` (its root is now the Typst-page module; `merge.ts` stays),
  the v2 model (`@inevoice/core`'s root is the former `/v3` entry, which is
  gone, and dinero.js with it), the v2 storage port and Dexie adapter
  (`@inevoice/storage`'s root is the former `/v3`), `apps/web`'s v2 views,
  data module, PDF worker, router and styles, TanStack Query and immer from
  the app. The dev seed is `__seedFixture()` at the root. The UI now loads
  the bundled faces with `@font-face` (they had never been declared: the
  page editor's input matched the printed text only where Inter was
  installed). The interim M4 screen's dead CSS went; `next.css` is
  `page.css`. ARCHITECTURE invariants 2–6 and 8–13, 17, 19, 20 rewritten or
  retired; CONTEXT's v2 terms removed.
  *Not done:* `spikes/typst` was to be deleted, but the owner has an
  uncommitted edit in it: it is out of the workspace (no longer built or
  type-checked) and left on disk for the owner to delete.
  *Measured.* Gate green: 34 test files, 502 tests (the v2 suites went with
  v2). First-screen JavaScript `index-*.js` 498.8 kB / 155.4 kB gzip
  (budget 200 kB); Typst, pdf-lib and pdf.js load only in workers or lazily.
  *Verified live* (the root URL, dev server): a planted v2-shaped
  `"inevoice"` (version 40, no asset store) was deleted and a fresh library
  opened on the first-run screen; `__seedFixture()` seeded LS-001; "New
  invoice" from Home, then typed on the page with real keys ("Website
  audit", 2 × 1,500.00 → MAD 3,600.00 with tax), a client linked, issued as
  KESTREL-26-0001, its PDF downloaded (intercepted) and read back with pdf.js
  (number, line, client and total on it).
  Production build (`vite preview`, a fresh origin): the first-run screen,
  a business named, "New invoice" drawn by the WASM worker, a draft PDF
  made, the issue dialog listing what blocks it in words; no dev seed in it.
  Found for A2: a fresh business's first line is standard-rated at 0 %,
  which issuing then refuses — the first-run defaults should set a rate or
  ask. *Not verified:* the bundled faces' load timing.

- **2026-11-07 — M5, the `.invoice` package and the backup.** New
  `packages/formats` (the target architecture's): one zip format for both
  — `manifest.json`, one JSON entry per record, each asset once by hash
  (metadata and bytes, stored as they are). The container is its own
  (`zip.ts`, on Blobs; fflate only deflates the JSON): every entry's size
  and CRC in its header, files placed into the archive by reference and
  read back as slices of it, the central directory read first and the
  entries walked when it is missing (a download cut short still gives its
  records). fflate's streaming `Zip`/`Unzip` was the first build and review
  proved it unsound: its data descriptors make the reader scan a stored
  file for signatures, which a PDF or font holds by chance about once in
  1.4 GB. Reading
  checks every entry on its own (JSON, a `__proto__` key, its schema, its
  id against its name, an asset's bytes against its hash and size) and
  reports what it leaves out; only a file that is not ours, or from a newer
  format, is refused whole. The engine (`archives.ts`): `exportLibrary`
  (every record, tombstones included, every file they name),
  `exportDocument` (the document, its payments, its issued record, its
  business and client, their files), `importArchive` — files first (each
  once), then one changeset per record so one refusal leaves the rest in:
  last writer wins by clock stamp, an issued document here is never
  replaced, an issued one there comes with its issued record (a draft here
  that comes back issued is said so in the report), stamps far ahead are
  re-stamped; each step re-checked and put in memory before its write, so
  an edit another view makes meanwhile wins; undo steps for replaced
  records dropped; files left named by nothing deleted. Not undoable (a
  merge of whole records). An export's file is not kept in the engine's
  resend cache. Core gains
  `blobHash`, a streamed SHA-256 (`@noble/hashes`) past 8 MB, which the
  port now uses — M3's follow-up — and `blobChunks`, which reads Blobs as
  4 MB slices: `blob.stream()` of a 200 MB IndexedDB-backed Blob failed in
  the engine's worker with "network error" (its `arrayBuffer()` worked, and
  its stream worked in a fresh worker and in the page) — slices read alike
  everywhere. UI: "Back up" and "Import…" on Home with a report of what
  came in, what was already here and each part left out; "Restore from a
  backup…" on the first-run screen (its report handed on to Home, which
  replaces it); "Export .invoice" on a document; refusals shown inline with
  a next step. Unexpected command failures are now logged by the engine
  host with their stack.
  *Measured.* Node: a 200 MB backup written and read back grows heap +
  ArrayBuffers (which in Node include Blob bytes) by at most 14.8 MB.
  Browser pane (times indicative): a library with a 200 MB annex backed up
  through the button in 0.81 s (204 MB file); wiped and restored from the
  first-run screen in 8.3 s (IndexedDB writes, and the file hashed twice —
  on read and by the port); the page's heap 116 → 116 MB; the annex came
  back byte-identical.
  The engine worker's own heap cannot be read without cross-origin
  isolation. Also live: restore of a small library (7 records, 13 files),
  the same backup again ("7 records were already here"), a non-archive
  refused with its reason, an issued invoice's `.invoice` (document, issued
  record, payment, 13 files). Engine tests: a library carried into another
  (issued documents and their PDF as sent; the next number there follows),
  a re-import changing nothing, a newer local edit kept, a package carried.
  *Review* (an agent of this session): found the descriptor scan above
  (proved), a cut-short archive refused whole (proved), an edit made during
  an import lost, undo steps left pointing at replaced records, export
  files kept in the resend cache, an unbounded JSON entry, a silent failed
  "Export .invoice", drafts replaced without a word, orphaned files — all
  fixed, with tests for the format ones and for undo and the notice.
  `blobHash` named a non-Blob as the empty file; it now rejects.
  *Follow-ups.* A `readAsset` that names no hash is dropped by the engine
  and never answered (the client waits for ever) — answer invalid reads.
  `putAsset` takes bytes, not a Blob, so attaching a large
  annex holds it whole on both sides (4.4 s for 200 MB) — take a Blob and
  hash it streamed; an import hashes each file twice; no design files yet
  (starter designs are code; DS4's designs will need `designs/<id>.json`).

- **2026-11-07 — PV1–PV3, functional checks.** Driven in the browser pane
  through the page's own editors and controls, every result read back from
  the engine. *PV2:* a title with Polish letters; quantity "2.5"; money
  "1,234.50" → 123450 minor units; the tax popover (10 %, S); the issue
  date with Net 15 moving the due date; terms; the client's country and
  postal code + city; multi-line notes. A simulated Arabic composition
  (composition events; the pane cannot drive a real IME) sent nothing until
  it ended, then one command, and printed in Noto Sans Arabic. *PV3:*
  Alt+↓, Ctrl/Cmd+Shift+D, Ctrl/Cmd+Shift+Backspace, drag (line 3 dropped
  above line 1), "Cite annex B" from the line menu (focus moves into the
  menu), an annex attached from a real PDF (titled from its file name),
  retitled, moved, thumbnails for all three, removed; a client linked; a
  payment recorded — each undone with Cmd+Z. *PV1:* Ctrl+wheel zoom in
  keeps the point under the cursor (0.3 px drift); zooming out keeps it
  vertically, and the page re-centres once narrower than the view;
  screenshots at 50, 100 and 200 %. Fixed on the way: field boxes and
  open editors were labelled by raw ids ("Client 0", "bankName",
  "lines.8c93….title"); a screen reader now hears what a field is and what
  it holds ("Client postal code and city: 75001 Paris", "Unit price:
  1,234.50"). The dev seed now survives the development server reloading
  the page under it (it did, twice): a seed cut short wipes and starts
  again. Found, left open (hand-off): no starter design prints the unit;
  affordances can paginate the Page view apart from the PDF; Arabic weight.

- **2026-11-07 — P3, PDF export on Typst (web).** `@inevoice/pdf/document`:
  `sentPdf` (the document's pages, then each annex, its first page stamped
  "Annex A — …" in the document's language, through `merge.ts` unchanged),
  `draftFiles` and `issuedFiles` for "merged" and "separate", and
  `splitSentPdf`, which cuts a stored PDF where its annexes begin. Issuing
  stores the **PDF as sent** (CONTEXT): the engine reads the document's
  annex files from storage and hands them to its renderer, which merges in
  the engine worker. Exports run in the render worker (a `files` message,
  validated, replacing `pdf`); pdf-lib loads with the first export. The
  toolbar's "Download PDF" serves both drafts and issued documents, with
  "Annexes appended / as a second file" when there are annexes. The banner
  font moved from `packages/templates` (V1 deletes it) to
  `packages/document/fonts` — the same file. `export.test.ts` (render):
  LS-001 through the WASM Typst the web ships, read back with pdf.js —
  page order, a banner on each annex's first page only, citations, the
  annex list and the banners lettered alike and re-lettered together on a
  move, French wording, the banner's glyph outlines present.
  *Verified live* (browser pane, the toolbar's own button, downloads
  intercepted in the page and read back with pdf.js): a draft LS-001 merged
  (3 + 3 pages, "Annex A — Łódź site survey", "Annex B — Timesheet Q1") and
  separate (two files); issued it as KESTREL-26-0001 in 1.0 s (Typst loaded
  in the engine worker on that first issue) — its download is the stored
  file, 2 + 3 pages, and "separate" cuts it 2 | 3; no Delete for it.
  **Closes M2's running-app check:** a duplicate issued as KESTREL-26-0002,
  its credit note as KESTREL-26CN-0001. Found and fixed: the issue dialog
  asked "Issue this invoice?" for a credit note.
  *Not done.* Desktop PDF/A-3b and veraPDF need the native compiler in the
  utility process (DT1/DT2). The upstream typst.ts issue for a web
  `pdfStandard` option is the owner's to open (it posts publicly).

- **2026-11-07 — PV2, the two open problems of the hand-off.**
  *The undo that did nothing.* Reproduced live on LS-001: after a quantity
  edit the page still showed the old row while the engine held the new
  value; the next Cmd+Z then *showed* the edit. The engine was right; the
  page was a render behind. Cause: typst.ts 0.7's windowed
  `renderSvgDiff` with `patchRoot` (pages outside the window are stand-ins
  sharing one `data-tid`; `patchRoot` misorders them; the page drifts from
  the session). Once the window moved, `patchRoot` threw "no available
  resource for reuse" inside the render client's listener, before
  `settle()`: `inFlight` stayed true and no render was ever shown again.
  Proved in the browser with a probe (a diff-patched page against a fresh
  whole render after each step: windowed — diverged at the first edit,
  threw after a scroll; unwindowed — equal throughout). Fixed: every page
  rendered, never a window (decision 23), so scrolling sends no render;
  the render client calls each listener in isolation and always settles;
  `resync()` re-renders whole for a page that could not apply a result;
  results carry their `docKey` and a page ignores another document's;
  `applySvg` puts page groups back in document order (`patchRoot`
  misordered them when pages were added — found by the new test, without
  windows). `patch.test.ts` (jsdom; happy-dom's parser drops everything
  after Typst's `<style>`) holds a patched page equal to a whole render
  through scripted edits, undo to the start and 40 seeded random edits.
  Live after the fix: 10 cycles of scroll, edit, title wrap and undo, no
  error, no resync, pages in order; edit → one render, undo → one render.
  *The late new line.* Reproduced: "+ Add line" then typing at once — the
  editor opened empty, all 13 characters lost (it waited for the command's
  durable answer and then the page's layout). Fixed: the line tools tell
  the editor before sending `addLine`; the editor takes the request during
  render, so the input mounts and takes focus in the same commit as the
  click or Ctrl/Cmd+Enter, at a provisional box (the anchor line's title
  box one row down, or under the table — the program now reports
  `items.end` in edit mode, which also fixes "+ Add line" sitting at the
  top of the page on a draft with no line). Text typed goes out as
  commands the engine applies after `addLine`. A Tab, arrow, Enter or Esc
  pressed before the line is laid out waits for it; text typed meanwhile is
  held at `beforeinput` (keys, paste, dictation; an IME composition, which
  cannot be held, stays in the field being left) and given to the field
  the move opens; a wait that does not end in 2 s gives up and types the
  held text where it is. Typing on a focused field's box now starts the
  edit with that key (it was dropped). Live, with renders delayed 500 ms:
  "Slower", Tab, "12" → title "Slower", quantity 12; Cmd+Z three times →
  quantity, title, line. A closing field no longer pulls focus back from
  an editor that just opened.
  *Review.* Two review agents (standards, spec), not independent of the
  session. Fixed from them: Esc before the engine's echo did not revert;
  `typed` re-sent on a remount and twice under StrictMode; IME text
  duplicated into the held buffer; Enter/Esc before layout dropped focus
  to the body; no editor on a draft with no line. Left: a refused
  `addLine` reports one error per key typed into its title; text held for
  a move that lands on a list or date field is dropped.
  *Not verified.* Timing in a visible pane (this session's pane was hidden
  throughout); the first-paint cost of decision 23 on the main thread is
  measured (63 ms at 300 lines) but over the 50 ms task budget — A1.

- **2026-11-06 — PV1–PV3, first round (not closed).** The Page view and
  the v3 app shell, built and partly verified live; what is open is in the
  *Hand-off* section at the top. Also: engine-backed inputs queue every
  pending echo (an echo of an earlier keystroke arriving after a later one
  used to overwrite it — found in review); the engine worker renders the
  issued PDF with the bundled fonts; the interim M4 screen was deleted
  (PV1 replaces it, as M4's text said). Review not independent.
- **2026-11-06 — P2, the render module.** `packages/render`: `WasmRenderer`
  (typst.ts 0.7 compiler and renderer, warm: incremental compile, every
  render through `renderSvgDiff`, an optional `window`, field boxes queried
  per render, the bundled fonts only, another document resets the caches,
  PDF from the same layout), the render worker around it (messages
  validated), `RenderClient` (latest-only; recycles the worker to bound
  memory, below), `applySvg` (diffs patched in place with typst.ts's
  `patchRoot`) and `pageOffsets`; a glyph check against the bundled fonts
  that turns a character no font has into a warning (`No bundled font can
  print “🍵”`), never silent tofu. The design program's per-line cells are
  a function of their own, capturing only small values.
  *Measured.* In the browser pane, live (Apple Silicon, unthrottled, the
  `#/next/bench` page, 40 edits to a title near the top, edit → painted
  frame, windowed): 26 lines (3 pages in edit mode) median 25.0 ms, p95
  25.9 ms, no long task; 100 lines median 54.0, p95 61.4 ms; 300 lines
  median 184, p95 220 ms; DOM apply 0.5 ms at every size (windowing works:
  the page's cost does not grow). In Node, the same WASM, worker only
  (render + field query, no DOM), after the per-line restructure: 26 lines
  median 14.9 / p95 19.4 ms (compile 11.6, query 1.2); 100 lines 55.0 /
  63.1 ms; 300 lines 204 / 351 ms. Cold start in the pane: fonts 12–31 ms,
  compiler 96–113 ms, renderer 41–56 ms.
  *Budgets.* LS-001 ≤ 30 ms p95: met (25.9 live). 100 lines ≤ 100 ms p95:
  met (61.4 live). **300 lines ≤ 100 ms p95: not met** (220 live, 351 in
  Node). Windowing removed the SVG and DOM cost the spike hit; what remains
  is Typst laying out the whole document on every edit (compile is 90 % of
  it). The spike's WASM figures (1.1 ms / 6.9 ms compile) did not
  reproduce: its own template measures 9.8 ms / 150 ms through the same
  harness, so they are not a target this program misses by 30×. Ours
  costs about 1.6× the spike's template (more fields per line, fallback
  fonts, edge metrics). Left for A1 to calibrate, with these options:
  render while typing only the page being edited's region (pages as
  separate documents), or debounce the page re-layout for long documents
  while the overlay input shows each keystroke at once.
  *Memory, found:* typst.ts never evicts Typst's memo caches and offers no
  way to (0.8.0-rc3's package is empty): WASM memory grows about 2.4 MB per
  edit of LS-001 without end (1,000 edits reached 2.7 GB, and a run that
  followed 300-line renders crashed out of memory). Linear memory is freed
  only with its worker, so `RenderClient` recycles the worker — past
  256 MB once rendering has been idle 2 s, past 640 MB at once — and the
  new worker renders the last request whole while the page keeps showing
  what it had. Tests: the recycling (a fake worker), and a guard that an
  edit costs under 5 MB.
  *Not verified.* The recycle in a real browser (the pane was hidden for
  the second half of this task: a background page runs no animation
  frames and throttles timers, so the bench's later runs could not
  complete there); both hosts passing the same render tests — the native
  compiler is P1's tests, the WASM one these; 4× throttled numbers.
- **2026-11-06 — P1, the design model and Typst.** `packages/document`:
  the design as data (`Design`, version 1: a typed theme — bundled font
  families, `#rrggbb` colours, sizes in ranges, density, radius — margins,
  and a tree of blocks: title, meta, party, items, totals, payment, notes,
  thank-you, footer text, annexes, text, image, rule, spacer, group,
  columns); `parseDesign` (refuses `__proto__` keys); the record view
  (`recordView`: every string formatted by core, every editable value a
  field with an id, and the field map from id to document path and value
  type; `print` leaves empty fields out, `edit` shows them as muted
  affordances); one fixed Typst program (`typst/program.typ`) that reads
  `/design.json` and `/data.json` and lays them out — no design and no user
  text is ever Typst source (a test types `#panic`, `$x$` and `]#[` into a
  title and a note); `typstFiles`; the starter designs `classic` and
  `columns`; the LS-001 fixture in v3 terms; bundled OFL fonts (Inter,
  Noto Sans, Noto Sans Arabic, in `packages/document/fonts/`). Every field
  reports its box (page, position, width, text width, height, size,
  weight, font, colour). Core gains unit labels in English and French
  (M1's follow-up), country names, and prints a negative amount with U+2212
  (parsing takes it and "-").
  *Measured.* Both designs lay LS-001 out on 2 pages, as v2 does. The
  pagination series, 0–40 lines in each design, every one checked (no row
  lost or split, the header on page 1, no empty page): classic turns to 2
  pages at 10 lines and 3 at 39; columns at 9 and 38. Native compiler, the
  whole series of 82 renders: 0.9 s. Gate green: 46 test files, 714 tests.
  *Compared with v2* (react-pdf PDFs of LS-001 in both presets, rendered
  for this and looked at page by page beside the Typst ones): the same
  layout — title and meta table (or sender and title), parties, items with
  descriptions and citations, totals, footer at the page foot. Differences,
  on purpose: the table header repeats on page 2; with an amount paid, the
  totals read Total, Paid, then Balance due (v2 printed Balance due, then
  Paid, and no Total); page numbers `1 / 2` at the foot; a draft's number
  reads "Draft" (numbers come at issue); the parties print v3's structured
  address, tax ids and contact, so page 1 holds 14 lines where v2's held
  15; bank labels say "Account holder" and "BIC / SWIFT"; negative amounts
  use the minus sign. Not on the page yet: the logo (DS3), notes in v2 (v3
  adds them under the totals).
  *Review.* Not independent. Found while comparing: rows were 6 pt shorter
  than v2's (Typst's text box runs cap height to baseline; the program now
  sets ascender to descender, which also gives the Page view exact line
  metrics); the totals block sat left (its block had no width); the #/next
  screen stripped the new minus sign from unit prices.
  *Not verified.* The edit-mode affordances only in tests (the Page view,
  PV1–PV2, shows them); right-to-left layout of a whole page; the web's
  WASM compiler (P2).
- **2026-11-06 — M4, the engine.** `packages/engine`: commands (one per
  intention, zod-validated where they enter), applied to the in-memory
  library at once and written with their operation in one changeset, each
  answered once it has committed; undo/redo per view from immer's inverse
  patches, typing into one field within 1.5 s one step, creations undone by
  tombstone, no step ever reaching an issued document; queries as
  subscriptions keyed on record identity; issuing (M2) with an injected PDF
  renderer, serialised, retried when storage refuses a taken number; one
  versioned protocol validated at both ends; `EngineClient` resends what
  was unanswered when a new engine announces itself; `serveAsLeader` holds
  the Web Lock and drains its writes before handing over (decision 22);
  records stamped more than an hour ahead re-stamped on open, with a
  notice. `packages/ui`: `EngineProvider`, `useQuery`, `useCommand`,
  Ctrl/Cmd+Z everywhere, engine-backed inputs that send every keystroke.
  `apps/web`: the engine worker, `#/next` (development only) on
  `"inevoice-next"`. The storage port lists every payment; `Business`
  gains `defaults.lineTax` and `issueRules`; core gains v3 formatting
  (`formatMoney`, `parseAmount`, `formatDate`, labels).
  *Measured* (browser pane, Apple Silicon, unthrottled): a command's round
  trip to a durable commit, 60 edits, median 3.4 ms, p95 8.0 ms, max 25 ms;
  the main thread opened no database during them. Gate green: 45 test
  files, 701 tests; main bundle `index-*.js` 498.83 kB / 151.53 kB gzip
  (+0.09 kB, the route), no engine code in it.
  *Verified live* (browser pane): business set up, draft created, client
  created and linked, a line's title, quantity, price and rate typed
  (€1,620.00), notes typed; Cmd+Z undid the whole note in one step, then the
  rate, Shift+Cmd+Z redid it; a line deletion and a client unlink undone;
  text typed and the tab reloaded at once — kept; two tabs, one engine
  (one lock held, one waiting), each showing the other's typing; the
  holder's tab closed, the other's worker took the lock, text typed after
  it survived a reload. Found and fixed live: the view missed an engine
  that answered between its first render and its effect ("Loading…" for
  ever); a hot reload started a second worker and client.
  *Review.* By the implementing agent, not independent (the owner asked
  for the whole plan in one session). Found: a subscriber whose result
  cannot cross its transport would have thrown inside the commit and lost
  the edit — now rethrown on its own task, with a test; a closed view's
  history was never dropped (`bye` now forgets it).
  *Not verified.* No performance profile screenshot (the numbers above
  stand in); no 4× throttled run; a frozen (not closed) leader tab would
  stall the others — no timeout steals the lock yet; receiving another
  device's changes (sync) does not exist, so the drift rule runs only on
  open.
- **2026-11-06 — M2, the issuing rules (core).** `packages/core/src/issuing`:
  number templates (`{CODE}-{YY}{SERIES}-{SEQ:4}`, tokens checked, a year
  and exactly one sequence required, a series letter only with
  `{SERIES}`), checked against decision 4 at the number they would
  produce; `fiscalYearOf`; `checkIssue` (EN 16931 or basic rules, the
  saved-account rules on the printed account, emails as warnings);
  `planIssue` (highest + 1, the default series added to the business);
  credit-note drafts (decision 21); the gap report. All total on plain
  data. The engine (M4) issues with them; the UI (issue button, number
  confirmation, credit notes) is PV3's, so M2 stays in progress until its
  running-app check there.

- **2026-11-04 — Re-plan: no data to carry; v3 beside v2, then V1.** The
  owner confirmed nobody uses Inevoice and every invoice stored so far was
  test data (the owner wiped the browser pane's — the "unexplained" losses
  in the Q0 and M3 live checks). So:
  - `CLAUDE.md` › *Stage*: local data is test data until the first public
    alpha; a change may start a database afresh, and says so (decision 18).
  - Removed (about 5,500 lines): Q0's move from `"invoice-maker"` — its
    fingerprinted copy and exclusive retire, the waiting-for-another-tab
    screen, the older-copy notice and the 1,247-line `move.test.ts`; M3's
    v2 → v3 conversion (`@inevoice/core/from-v2`), its migration and tests,
    and the `provenance` field. Kept: the app's open gate and its "could not
    open your data" screen; M3's port, rules, both adapters and the contract
    suite. The v3 IndexedDB adapter now opens a database of its own (schema
    version 1, no `v3_` prefix, no default name).
  - Decision 20's relaxations stay, for the reason drafts have them: a
    business or client record is saved as it is typed.
  - Plan: decision 19 (the v3 app grows beside the v2 one, behind `#/next`
    on its own database, and V1 replaces v2 whole — P4 merged into it); Q1
    later (before A4), Q4 and Q5 dropped; M4 mounts the engine in the v3
    app instead of under the v2 views; M5 loses its v2 importer; M2, M3, P1,
    C2 and Q3 lose their notes about converted data. The M3 entry below
    names decisions 18 and 19 as they were on 2026-10-28; today's decision
    18 replaces both.
  *Measured.* Gate green at each commit: 41 test files, 625 tests (746
  before; the 121 removed tested the move, the conversion and the
  migration). Main bundle `index-DArwYAeO.js` 498.74 kB / 151.50 kB gzip,
  down from 505.89 / 153.97 (the move was in it).
  *Review.* Done by the implementing agent itself, at the owner's request —
  not independent. It found two test comments in `party.test.ts` still
  giving the conversion as their reason; fixed.
  *Verified live* (browser pane, 3e097bb): the app opens as "Inevoice" on
  `"inevoice"`@40 with no console errors; a database shaped as a
  pre-rename build left it (`"invoice-maker"`@40, one invoice) is ignored —
  not read, moved or deleted, no notice — and was removed by hand after; a
  new invoice with a client name and a line at 450.00 survives a reload,
  totals $450.00.
  *Not verified live.* The "could not open your data" screen (unchanged but
  for the removed blocked screen; `storageState.test.ts` covers its state):
  making the open fail in the pane needs a database a v4 build cannot open,
  which would have to be deleted again by hand.

- **2026-10-28 — M3, storage port v3.** `@inevoice/storage/v3`: the port
  (`StoragePort`), its rules once (`rules.ts`: each write alone, then
  between records over the state the changeset would leave; every problem
  reported, typed, in write order), `MemoryStorage` and `IndexedDbStorage`
  (the v3 tables at Dexie v5 in the same database, decision 18), one
  contract suite run against both, and the migration of today's data in
  `IndexedDbStorage.open`, after Q0's move, unchanged. The conversion is
  `convertV2` in `@inevoice/core/from-v2` (decision 19). Nothing in the app
  imports any of it: the app still runs the v2 port at v4.
  *Conversion decisions* (each at its site in `fromV2/convert.ts`, and in
  the report's `rules`): v2 invoices become drafts with `provenance`
  `{ from: "v2", number?, status }`; `paid` becomes one payment dated the
  day the invoice was last saved, the last day it can have been entered
  (since round 1: in the device's time zone, and never before the issue
  date); tax rates become `S` above 0% and `Z` at 0% (`Z` says only the
  rate v2 printed; exempt, reverse charge and out of scope each claim a
  reason v2 never kept); lines get unit `C62`; slots become one of four
  design ids (P1's text); annexes become `application/pdf` assets by
  SHA-256, ids, titles and citations kept, the same bytes stored once
  (an untitled annex whose file is stored under another name takes the
  name v2 printed as its title); the profile becomes the business (`bank-1`
  account as typed; thank-you line and footer text as new defaults; no
  numbering code), made only when a profile or an invoice needs one;
  clients keep their ids, acronyms are noted, not carried; templates are
  reported and stay in the v2 table; MGA and MRU amounts ×20, and any total
  v3 computes differently from v2 is noted; clock stamps name this device
  at the invoice's `updatedAt`, the client's `createdAt`, the conversion's
  time for the profile. No currency v2 knows is missing from v3's list (the
  two sets are equal; only MGA and MRU's minor units differ). A row v3
  cannot hold — a quantity with more than six decimals, a rate with more
  than four, an id v3 refuses, an amount past ±10^15 — is skipped whole and
  reported; never rounded.
  *Model changes* (decision 20, M1 tests changed with the reason in each):
  a saved address may lack its country and has any number of lines (so has
  a draft one); a saved contact's email is the text typed; a business's
  legal name may be blank, its bank accounts are held at draft strength and
  its numbering code may be unset; its defaults gain `thankYou` and
  `footerText`; a document gains `provenance`.
  *Hard deletes:* only an asset no record names (garbage). Everything else
  is tombstoned or, issued, kept.
  *Found.* The IndexedDB adapter's transaction committed early
  (`PrematureCommitError`) once a changeset had more than about a hundred
  clients, businesses or payments in a row — the migration of a
  150-invoice library failed. Dexie follows its transaction across `await`s
  for at most 100 microtask hops with no Dexie promise among them, and the
  rules check those records without a read; reads and writes now go through
  the transaction's own tables (`tx.table`). The contract suite and the
  migration tests have the case, each red before the fix. A v2 build's
  Dexie opens the v5 database as it is and keeps writing its v2 tables
  (probed), so the migration re-checks the v2 rows in its write and a later
  open reports `v2Changed`.
  *Measured* (Node 22, fake-indexeddb, unthrottled, Apple M1 Pro). Gate:
  45 test files, 719 tests; main bundle unchanged, `index-D1mY0czG.js`
  505.89 kB / 153.97 kB gzip. `apply` of a 50-line draft: IndexedDB 0.66 ms
  median (p95 0.79), memory 0.36 ms; an edit with its operation, IndexedDB
  0.86 ms (p95 1.95). At 1,000 documents (300 issued, 1,000 payments):
  documents by client 1.13 ms (100 results), by issue-date month 0.91 ms
  (84), by status 3.18 ms (300), every document 8.75 ms, Unregistered (a
  scan) 8.85 ms; one series' issued documents 4.18 ms (300); a document's
  payments 0.03 ms; 100 operations by clock range 0.93 ms; an issued record
  read and parsed 0.08 ms; one payment applied, bound checked, 0.36 ms. One
  changeset of all of that: 363 ms. Opening a v4 database holding the
  worked example, with its upgrade and migration: 6.5 ms median; 200
  invoices of 26 lines with their annexes: 197 ms. A later open of that
  converted library, the v2 rows fingerprinted for `v2Changed`: 16.6 ms
  (the worked example: 1.6 ms). Mutations (each run
  against the v3 storage and conversion tests): of the implementer's 43, 41
  failed at least one test — schemas, issued immutability, an issued
  document without its record, uniqueness (rules, IndexedDB's indexes and
  the memory adapter's own), annex and issued-record assets referenced,
  bytes verified, the amount bound (with stored payments, on a document's
  own put), tombstones only, append-only operations, an asset a document
  names in use, duplicate writes, the memory queue, issued records parsed
  on read, tombstoned drafts out of lists, one transaction per changeset
  and per migration write, the migration's re-checks (record, v3 records,
  v2 rows) and its record written with the records, the conversion's rules.
  Two survived, equivalent in their end state: the migration's first look
  for v3 records (its write refuses the same; the look saves hashing), and
  the conversion's per-invoice dedupe of assets (the output is keyed by
  hash as well). *Corrected in review round 1:* that list claimed more than
  the tests held. The review's own 23 mutations found seven that no test
  failed — a payment moved off a document still counted there (R1) or its
  old document not checked (R2), an issued record's fonts not counted as
  using their assets (R3), an issued record accepted beside its document
  put as a draft (R4), the operations' range end made inclusive (R9), an
  invalid client link kept (R11), and the call-order defect (R20; round 1's
  K1). Each but R9 now fails a test (below); R9 is equivalent.
  *Not verified.* No browser: everything ran on fake-indexeddb in Node.
  Real IndexedDB's Blob storage, durability and transaction timing, and
  Dexie's zone tracking in a browser, are argued, not observed; no 4×
  throttled timing. The `code-review` skill was not run (it works through
  sub-agents, which this session was told not to use); the diff was
  reviewed by hand and a separate review follows.
  *Follow-ups.* M4: wire `IndexedDbStorage`, show the migration's outcome
  and report, keep v2-build tabs from writing unseen (task text amended).
  M5: `convertV2` for v2 imports, the way out of `v2Changed`, an import
  into a library that has a business. M2: what issue checks since decision
  20. P1: the four design ids. DT2: the contract suite and `planChangeset`.
  The task that drops the v2 tables also retires Q0's move and
  `migrated:v2`'s `v2Changed` check (ARCHITECTURE invariants 19, 23).
  *Review round 1 (same day).* An independent review confirmed the
  migration lossless on the worked example as the app saves it, exactly
  once across concurrent tabs, safe at every failure point, the v2 tables
  never written, and the transaction fix good past 3,000 writes; it found
  two major defects and several smaller items, all fixed with a test that
  failed first, or that the review's mutation fails. K1 (major): an asset's
  bytes were hashed before its changeset joined the line, so a later
  changeset with nothing to hash committed first and an older edit
  overwrote a newer one; each adapter now lines changesets up from the
  call, hashing included (one asset at a time), and `apply`'s doc states
  the order. K2 (major): tests for an issued record's PDF and fonts in use,
  and for an issued record beside its document put as a draft. K3: the
  adapter's own v4 → v5 upgrade, blocked by another connection, now calls
  `onBlocked` (on the event, or after the deadline when none comes), not
  only Q0's move. K4: a client link to a client not converted, or not in
  the v2 data, is kept and noted; one v3 cannot use is dropped and noted.
  K5: each check decision 20 moved has its task — M2 (numbering code,
  names, countries, the printed account, email form, and confirming `Z`
  on converted 0% lines), C2 (address lines past three). K6: ARCHITECTURE
  invariant 23 and M5's text say what lives only in the v2 tables
  (skipped rows, rows saved after the conversion, template presets) and
  must be carried before they are dropped. K7: unknown keys at every depth
  (`from.vat`, `items.0.unit`, `footer.bank.label`…) and terms holding
  both a preset and text, or neither, are noted. K8: the profile is read
  part by part, so one bad part (`defaultTerms: {}`) no longer empties the
  business; invoices' parties, footer and terms likewise. K9: a payment is
  dated the later of the issue date and the day the invoice was last
  saved, in the time zone the conversion is given (the migration passes
  the device's), else UTC, as its note says. Nits: an annex left out says
  which letters move up; a second row with an id seen already is
  reported, the first kept; `Scope` is Dexie's `Transaction`, so reading
  through the database inside a transaction does not compile; the
  conversion's properties run over libraries the v2 schemas accept, with
  an oracle (invoices v3 certainly holds are all made); the migration's
  worked example is made with `newInvoice`/`newAnnex` and saved through
  today's `DexieAdapter`; `rules.ts` says why a document may name a
  missing business or client and a payment may be on a tombstoned draft
  (sync delivers them in any order).
  *Found in the round.* Rewriting the readers declared the parts read on
  their own `z.unknown()`, which zod 4 makes a required key, so every
  invoice with no terms would have been skipped; the review's probes
  caught it before it was committed, and the oracle property now fails on
  it. The K3 fix first exported two names from `dexie.ts`, which changed
  the main bundle (`index-OKUg4CTe.js`, 10 bytes smaller) in commit
  fbf813d; the next commit restored `dexie.ts` exactly.
  *Not true of every commit.* The gate was not green at b977e0e: the
  property test it added failed in the reviewer's gate run of that commit
  (seed 26743097), generating the invoice id `constructor`, a reserved key
  v3 rightly refuses, among ids meant to be ones v3 holds. My runs of it
  had passed by chance. 7426d85 fixed the generator (its clean ids are
  prefixed). So "the gate green before every commit" held for every
  commit of M3 but b977e0e.
  *Measured.* Gate green: 46 test files, 743 tests. Main bundle
  `index-D1mY0czG.js` 505.89 kB / 153.97 kB gzip, unchanged (except at
  fbf813d). The review's R1, R2, R3, R3b (an issued record's PDF not
  counted as a use), R4, R11 and R20 (re-expressed as its inverse — the
  hashing moved back ahead of the line — in each adapter) each fail a test
  now. Timings were not re-measured: the changes are to ordering and
  reading, not to the paths measured above.
  *Review round 2 (same day).* The reviewer re-checked round 1 and judged
  M3 ready to merge: every mutation but R9 fails a test, R9 is
  equivalent, and a diff of the old and new readers over 3,000 generated
  libraries found nothing but the intended fixes. Closed: the b977e0e
  gate failure above (L1); K1's head-of-line cost recorded in
  `StoragePort.apply` and M4's text, with why it is acceptable (L2);
  M5's importer passes `timeZone` (L3); a zone the conversion cannot use
  is reported as not recognised, UTC used, and a zone it can is named
  canonically (L4, tested); `hashAssetWrites` rejects on a Blob it cannot
  read, and the line survives it (L5, a contract test); the open's
  deadline also fires for an open that is only slow, so M4's screen must
  not claim another tab (L6). Gate green: 46 test files, 746 tests; main
  bundle `index-D1mY0czG.js` 505.89 kB / 153.97 kB gzip.

- **2026-10-26 — Q0, rename to Inevoice.** Packages `@invoice-maker/*` →
  `@inevoice/*` and the root `invoice-maker` → `inevoice`, with every import,
  CSS `@import`, script `--filter` and `.claude/launch.json`; `pnpm-lock.yaml`
  regenerated by `pnpm install`. A plain install left the hoisted
  `node_modules/.pnpm/node_modules/@invoice-maker` links behind, so
  `node_modules` was reinstalled clean. User-visible: the page title, the Home
  heading, the PDF's Creator, the backup file `inevoice-backup-YYYY-MM-DD.jsonl`.
  Docs and comments. The task text was amended: the IndexedDB database moves
  from `"invoice-maker"` to `"inevoice"` instead of keeping its name, because
  the owner wants every old name gone. `DexieAdapter` opened with no name
  moves it before anything reads or writes: the old database is inspected
  (one a newer build wrote is refused untouched), upgraded to v4 in place,
  read; the copy runs in Dexie's `populate`, inside the transaction that
  creates the new database — so it happens once, and an existing database is
  never written — and is verified against a fingerprint of what was read and
  committed with a move record; after a strict-durability flush the old
  database is deleted only while it still matches that record. One that does
  not (an older build wrote to it after the move) is kept, and the app says
  so. The app waits on the open: "Loading…", then Home — or a full-screen
  "Inevoice could not open your data" with the details and Try again.
  *Measured.* Gate green: 38 test files, 512 tests (495 before; the 17 new
  ones are `packages/storage/src/move.test.ts`). Main bundle: unchanged by
  the package rename (`index-AtIOM2_-.js`, 496.96 kB), 10 bytes shorter with
  the user-visible strings, and `index-WMKV3_IB.js` 502.02 kB / 152.81 kB gzip
  with the move and the error screen (+5.06 kB / +1.64 kB gzip). The PDFs
  `export.test.ts` renders read back Creator "Inevoice". A probe of the app's
  `data/storage.ts` in Node with fake-indexeddb: a v4 `"invoice-maker"`
  database → state "ready", its invoice and profile in `"inevoice"`, only
  `"inevoice"` left; a v5 one → state "failed" with the reason and "Nothing
  was deleted", the old database untouched at v5.
  *Found.* Dexie ignores the promise a `populate` handler returns: a copy that
  failed half-way let the creating transaction commit a partial database with
  no move record, which the next open would have taken as moved (the mid-copy
  test caught it; the handler now aborts the transaction itself). Dexie opens
  a database newer than its declared schema rather than fail, and patches its
  schema in place — so the old database is first looked at without a schema.
  Before this change a storage failure on Home showed an empty list (the
  queries' errors are not read); the open is now gated, the rest is Q3's.
  *Not verified.* Nothing was run in a browser in this session; the move
  against the owner's real database is verified live separately. In a
  browser an aborted creation may leave a version-0 database, which the next
  open creates again (argued, not tested: fake-indexeddb leaves none). The
  flush's durability cannot be observed in Node. Not run: the `impeccable`
  critique of the error screen and the "kept" alert, and the `code-review`
  skill (it works through sub-agents, which this session was told not to
  use).
  *Follow-ups.* Q3: send the open's failure and the "kept" notice through
  `reportError`. M3: keep or fold in the move (ARCHITECTURE invariant 19). A kept
  former database has no way out in the app, and the alert repeats each load
  (round 1 below drops the export-and-import advice and adds M5's task).
  *Live check (orchestrator, on 39c67a2).* A real v4 `"invoice-maker"` in
  the browser pane — 3 invoices, 2 clients, 2 annex PDFs, a profile — moved
  into `"inevoice"` at 40 with identical keys and bytes; the old database was
  deleted; an edit after the move survived a reload; no console errors.
  *Review round 1 (same day).* An independent review found no data-loss path
  for real builds but ten items, all fixed with a regression test that
  failed first or fails under a mutation. F3: a delete blocked by another
  connection was queued unconditionally, so anything written through that
  connection before it closed was destroyed. The old database is now
  retired by a check inside a versionchange transaction on it (IndexedDB
  runs one only once every other connection has closed): it reads every
  row, compares the fingerprint, drops every store on a match or aborts on a
  mismatch; then the storeless database is deleted — an older build that
  opens it in between finds no table to write to. F5: an empty `"inevoice"`
  with no move record stopped the move for good; the copy now runs in one
  readwrite transaction (no more `populate`), "moved before" means a move
  record is there, an empty database is moved into, one with rows of its own
  is never merged into. Exactly once still comes from IndexedDB: the second
  tab's transaction finds the first's record. F2: a blocked in-place upgrade
  of the old database left "Loading…" forever; the adapter now reports it
  (`onBlocked`) and the app shows "Waiting for another tab", carrying on by
  itself once that tab closes. F4: the "kept" alert advised exporting from
  the older build and importing here, which duplicates every shared invoice;
  it now says only what is true (an older copy is kept in this browser, not
  merged, nothing deleted). F6: the copied tables come from the schema.
  F7: the open that finishes an interrupted move flushes first too. F8:
  `clearAll` keeps move records. F9: error details name Dexie's inner error;
  the fingerprint's doc says what equal means; stale claims fixed. F10: the
  `impeccable` critique, run statically and single-context (it needs
  sub-agents for its two assessments; its detector found nothing): screen
  readers now hear the heading and text with "Try again", "Copy details",
  and the "Loading…" text is darker (#999 was 2.4:1 against the page, #666
  is 4.8:1 — Home's loading text too). F1: the 17 tests passed with the
  fingerprint reduced to a row count or to keys, or with the read-back check
  removed; new guards make each of those fail.
  *Measured.* Gate green: 39 test files, 531 tests. Main bundle
  `index-B59CgqHq.js` 505.28 kB / 153.76 kB gzip — past Vite's 500 kB chunk
  warning since the move (502 kB in round 0). react-pdf is not what makes it
  large — it is already out of the main chunk, in `pdfWorker-*.js` (ARCHITECTURE
  invariant 4); what shrinks it is P4 retiring the HTML variants and the
  editor half of `@inevoice/templates` (corrected in round 2). Mutations,
  each now failing tests: fingerprint as a row count (5), as keys only (5),
  no read-back check (1), retire without its check (5) or as a plain delete
  (6), `onBlocked` not wired (1), no flush on the retry (1), `clearAll`
  wiping records (1), the copy skipping a table (20).
  The reviewer's probes on this code: 81 interleavings of two tabs and three
  tabs at once each copy once, lose nothing and leave no old database; a
  write through the blocking connection survives (kept); an empty or
  listing-missed new database is moved into; the retry flushes before it
  deletes. A probe of the app's `data/storage.ts` against a held v1
  `"invoice-maker"`: opening → blocked → ready, data moved.
  *Not verified.* No browser run in this session (the blocked, failed and
  "kept" screens are screenshotted live separately); the critique's browser
  half was not done.
  *Follow-ups.* Q3's and M5's task texts now carry the console-only warnings
  and the way out of "kept".
  *Live check (orchestrator, on c47e555).* The normal move; a v3 old
  database whose in-place upgrade another connection blocked showed
  "Waiting for another tab", then carried on by itself and upgraded and
  moved it; the "kept" notice, with neither database overwritten; and the
  error screen for an old database at version 50, from which Try again
  recovered once that database was gone.
  *Review round 2 (same day).* G1: an old database the move cannot read
  (that live check made one at version 50 while `"inevoice"` held the moved
  data and its move record) stopped the whole app on the error screen, where
  Try again cannot help. Now a move record is checked first: once there, the
  old database is never read again, only retired — whose check finds it
  different and keeps it, so the app opens with the "kept" notice (its copy
  now says "stored under this app's former name… the version of the app that
  saved it can still open it", true for a newer build's too). Without a
  record a refused old database still stops the app. G2: "Loading…" could
  still wait for ever — tab B's open of the old database queued behind tab
  A's retire, itself queued behind a connection that never closes, with no
  "blocked" event for B. B now skips reading when the move record is there;
  reading the old database says "blocked" after 1.5 s even without an event
  (a healthy open takes milliseconds, and 1.5 s is the cold-start budget;
  an open that is only slow leaves the blocked screen the moment it ends);
  and the retire answers `pending` after the same time and goes on in the
  background. G3: guards pinned — an unknown store at retire time is kept,
  a storeless old database whose version climbed past v5 still opens, a
  read that fails because another tab emptied the database is not a failed
  move; the "gone" guard was said to be equivalent in its end state, so its
  reason was a comment (wrong — round 3 below). G4: the bundle note above.
  G5: "Copy details" without a clipboard says "Selected — press
  Ctrl/Cmd+C". G6: the test's comment says what an
  older build sees on the emptied old database: saves and reads fail, an
  empty Home until the delete, nothing lost.
  *Measured.* Gate green: 40 test files, 540 tests (8 new in
  `move.test.ts`, and `apps/web/src/data/storage.test.ts`, which runs the
  app's storage module through opening → blocked → ready with no "blocked"
  event of its own; fake-indexeddb is now a dev dependency of the web app).
  Main bundle `index-DWDKI9Kq.js` 505.81 kB / 153.96 kB gzip. The
  reviewer's mutations N1–N22 on this code: every one fails at least one
  test except N17 (the "gone" guard, then taken for equivalent in its end
  state — round 3 shows it is not) — N13 (a blocked retire answering at
  once) is pinned by a promptness check now that the deadline would
  otherwise cover it.
  *Not verified.* No browser run in this session; the round-2 states are
  re-verified live separately. Real browsers' timing for the 1.5 s deadline
  was not measured.
  *Live check (orchestrator, on 8182a82).* G1 (the version-50 old database
  after the move) and a normal move, both as intended.
  *Review round 3 (same day).* H1, a data-loss defect present since round
  0: `look()` opened the old database through Dexie without a schema, and
  for a missing database Dexie aborts the creation and then deletes the
  database unconditionally — an older build's tab whose open queued between
  the two recreated it, saved, and had the save destroyed after it was
  reported done (the reviewer's P8a: 12 of 1,681 timings on 8182a82, 22 on
  c47e555). `look()` is now a raw open that only aborts the creation.
  Checking for other unconditional deletes found a second, of the same
  class: a retire whose versioned open succeeded without an upgrade
  (another tab's retire had emptied the database at that version) still
  deleted it, queued behind the other tab's delete, so a database an older
  build recreated and saved to in between was destroyed. A retire now
  deletes only what its own check emptied. H2: the "gone" guard (N17) is
  observable — without it, when the old database is deleted between the
  retire's look and its open and the retire's own delete then fails, the
  retire leaves behind an empty, storeless database it created itself,
  reports "pending", and an older build's saves to it fail; the comment
  now says so and the reviewer's P8c is a test. H3: two overlong lines.
  *Found, not a defect.* The `"inevoice"` database seen emptied in the
  browser pane between two live checks (invoices, clients and annex bytes
  gone; the profile and the move record still there): the reviewer's p9
  probe recorded every store delete and clear, dropped store and database
  delete aimed at the new database across 7 move scenarios on c47e555 and
  8182a82, and none came from the move code. `clearAll` would have removed
  the profile too. The profile left was the dev fixture's ("Kestrel Labs
  SARL"), so the rows were the seeded example's; their loss matches deletes
  through Home's UI. No code defect was found.
  *Measured.* Gate green: 40 test files, 543 tests (3 new, each red before
  its fix or failing under its mutation). Main bundle `index-D1mY0czG.js`
  505.89 kB / 153.97 kB gzip. The reviewer's P8a on the fixed code: 0 of
  1,681 timings lose the older build's write; P10 shows an emptied old
  database left by a tab that died before deleting it is deleted by the
  next open. The reviewer's mutations N1–N27: every one fails at least one
  test, N17 included. Live on 87d5e7c (orchestrator): a pre-rename
  `"invoice-maker"`@40 moved into `"inevoice"`@40, the old database gone,
  the data on Home, no console errors.
  *Not verified.* A real older-build tab saving while the move retires the
  old database (the race is covered by the reviewer's P8a–P8d and P10 in
  fake-indexeddb, not in a browser).

- **2026-10-25 — M1, data model v3.** The v3 model is in
  `packages/core/src/` behind its own entry, `@inevoice/core/v3`:
  business, client, document (draft/issued × invoice/credit note), lines,
  payments, annexes, custom columns, assets, design reference and snapshot,
  the issued record, the operation and its hybrid logical clock, and an
  EN 16931 term map. Each is a zod schema, a hand-written type (held to its
  schema by `v3.types.test.ts`) and tests. `computeTotals` is ported to exact
  bigint arithmetic (decisions 15, 16), with v2's cases ported at the same
  expected totals. Nothing in the app changed: v2 files are untouched, and
  `fast-check` and `immer` are dev dependencies of core only.
  *Measured.* Gate green: 35 test files, 429 tests (main: 20, 274), about
  16 s. Main bundle unchanged at 496.96 kB / 151.17 kB gzip; no v3 string is
  in `dist`. In Node (vitest), unthrottled, on this Apple M1 Pro:
  `computeTotals` 0.024 ms median (p95 0.045) for 50 lines, 0.40 ms for
  1,000; a full `DocumentSchema` parse 0.11 ms for 50 lines, 1.35 ms for
  1,000. Property tests: 400 runs each over
  schema-valid documents, every required case generated (credit lines, zero
  subtotal, discount above the subtotal, exponents 0/2/3); 1,000 near-bound
  documents, about half accepted by the schema, all exact; v3 equals v2 on
  1,000 documents v2 computes exactly.
  *Found.* v2's arithmetic is wrong in MGA and MRU whenever a quantity is
  fractional or a percentage applies (10% tax on 100 gives 40; dinero.js
  scales them in base 5). v2 can return −0 for a 0% discount on a negative
  subtotal (harmless: its formatter prints no sign). v2's test comment gives
  the fixed-discount shares as [167, 333, 500]; dinero.js returns
  [166, 333, 501], and so does v3 (v2 never asserted them; the tax is the
  same). Left in v2 as found: M1 changes no v2 behaviour.
  *Not verified.* No UI or runtime effect to see in the app; nothing renders
  or exports v3 yet, so the EN 16931 map is checked as paths, not as XML; no
  4× throttled timing; immer compatibility proved against immer 11.1.15 only.
  The `code-review` skill was not run — it works through sub-agents, which
  this session was told not to use; the diff was reviewed by hand and a
  separate review follows.
  *Follow-ups.* Fix or retire v2's MGA/MRU arithmetic (it goes with M3/M4).
  M2: issue-time completeness, `vatRateProblem`, payments after issue (task
  text amended). C2: BR-CO-17 rounds VAT once per category where the totals
  round per line, so the breakdown can differ by a minor unit per line; BR-27
  forbids the credit line's negative price (export −quantity at +price);
  EN 16931 amounts have at most 2 decimals (3-decimal currencies); terms with
  no home yet (buyer reference, invoicing period, payment means, exemption
  reason) are listed in `EN16931_UNMAPPED`. M4: operations are per document,
  so last-writer-wins for business and client records needs a clock stamp of
  their own or operations with a wider target; `receiveHlc` has no guard
  against a remote clock far in the future. C1: per-scheme tax-id formats.
  P1: French labels for the curated units.
  *Review round 1 (same day).* An independent review's fixes, each with a
  regression test that failed first (two pin unchanged behaviour and pass
  either way, as said in their commits). R1: `freezeIssuedRecord` validates
  and returns a result like `parseIssuedRecord`, the record is the parsed
  copy deep-frozen (an immer draft is accepted), and `IssuedRecord` is
  branded. R2: the issued record freezes its totals as printed, checked
  against `computeTotals` of its document. R3: no exported pure function
  throws for any input (an `fc.anything()` property over all 20). R4: a
  document's payment account is checked at draft strength. R5: ids refuse
  `__proto__`, `constructor`, `prototype`, and a `__proto__` cell is
  reported. R6: clocks end at the year 9999; `receiveHlc` refuses a remote
  more than an hour ahead; a fractional wall clock is floored. R7: code
  lists are append-only (ARCHITECTURE invariant 18). R8: the allocation comment
  says "largest lines", which is the rule. R9: coverage counters count the
  computed conditions, per property; a weak-generator copy now fails. R10:
  clock stamps (`lastChange`) on business, client, document and payment,
  `updatedAt` dropped, a tombstone for businesses. R11: payments are records
  of their own (decision 17; the task text corrected). R12: annexes have ids
  and are cited by id. R13: stricter document numbers, invisible text as
  blank, total `pow10`, labelled `other` tax ids, `showsTax`. R14: these
  docs. *Measured:* gate green, 37 test files, 489 tests; main bundle
  unchanged (496.96 kB / 151.17 kB gzip); `computeTotals` 0.025 ms median
  for 50 lines, 0.45 ms for 1,000; `DocumentSchema` parse 0.12 ms for 50,
  1.61 ms for 1,000 (Node, unthrottled, the same machine). *Closed:* the M4
  follow-ups above (clock stamps on records, the drift guard) and M2's
  "payments after issue". *Found:* zod skips a `__proto__` key silently in
  strict objects too, not only in records; only the custom cells report it
  (R5's case). An import (M5) should scan raw JSON for `__proto__` keys
  before parsing. *Follow-ups:* refresh the code tables from their sources
  before each release, adding codes only (invariant 18): ISO 4217 from the
  maintenance agency's list one (SIX, published 2026-09-17; BGN kept after
  its withdrawal); ISO 3166-1 alpha-2, UN/ECE Rec 20 and the UNCL5305 VAT
  categories (D.16B) from Peppol BIS Billing 3.0's code lists, May 2026
  release (minus `1A` and `XI`, plus `XK`). M2: the credit-note sign rule
  and partial credits against negative-half rounding (task text amended).
  C2: BR-CO-17, now an open question in its task text.
  *Review round 2 (2026-10-26).* One defect R2 had introduced, four smaller
  items and nits, each with a regression test that failed first. S1: R2's
  comparison of issued totals with `computeTotals` sat in the schema, so it
  ran on every load and a change to the totals rules would have made older
  issued records unloadable; it now runs only in `freezeIssuedRecord`, and
  load checks the frozen totals against themselves (a record minted under a
  different rounding loads). S2: `sellerSnapshot`/`buyerSnapshot` return a
  result instead of an empty party, which had dropped `clientId` silently.
  S3: `computeTotals` sums only payments recorded against the document;
  every path that writes payments checks the bound (ARCHITECTURE invariant 15).
  S4: a refused fast clock is not cured by fixing the clock; the message
  says so, and M4's text now asks for a recovery path and for `lastChange`
  stamps to pass the same drift rule. S5: `currencyExponent` no longer
  throws (NaN for a non-code); the never-throws promise is narrowed to plain
  data (what JSON, structuredClone and IndexedDB carry) in the test, at
  `computeTotals` and in CONTEXT, and the test now checks it covers every
  exported function. Nits: U+2800 and lone combining marks are blank; the
  design module forbids `__proto__` keys; M5 scans raw JSON for them;
  payments in CONTEXT's Tombstone. *Measured:* gate green, 37 test files,
  496 tests; main bundle `index-AtIOM2_-.js`, unchanged; `computeTotals`
  0.029 ms median for 50 lines, 0.53 ms for 1,000 (round 1: 0.025, 0.45 —
  the defensive reads and the document filter); `DocumentSchema` parse
  0.105 ms for 50, 1.87 ms for 1,000 (Node, unthrottled, the same machine).
  Then, from the reviewer's last pass: `currencyExponent` returns `undefined`
  for a non-code instead of NaN (which `pow10` and `toFixed` read as 0 and
  `Intl.NumberFormat` throws on), and `pow10` left the v3 entry — every
  caller passes a `toScaled` scale, so nothing can feed it NaN.

- **2026-10-25 — Owner decisions.** Name Inevoice (11), app id
  `com.inevoice.app` (12), Apache-2.0 with `LICENSE` and `NOTICE` added (13),
  no GitHub repository yet (14). Decision 9 amended for cost: macOS ad-hoc
  signed with an update notice, Windows via the free Microsoft Store plus an
  unsigned installer, crash reports deferred. Phase 6 reworked accordingly
  (DT4, DT5, DT7 rewritten; DT8 Store and DT9 signing added); Windows and
  Linux tested in VMs, for function only.
- **2026-10-25 — Planning.** Docs reorganised: ADRs removed (their rules folded
  into `ARCHITECTURE.md` invariants, `CONTEXT.md` › *Rules* and code comments),
  `CLAUDE.md` rewritten around performance, UX/UI and reliability, product and
  audience documented, planned vocabulary added to `CONTEXT.md`. Typst spike
  built and measured (`spikes/typst/README.md`): go, with conditions.
  Numbering model settled with the owner (decision 4).
