<div align="center">

<h1>Inevoice</h1>

<p><strong>Invoices you edit like a document, design like a poster, and fill like a spreadsheet.</strong></p>

<p>A local-first invoice app for people who work alone: freelancers, solo entrepreneurs and independent contractors who bill companies anywhere in the world.</p>

<p>
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache%202.0-blue"></a>
  <img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-orange">
  <img alt="Platforms: web, macOS, Windows, Linux" src="https://img.shields.io/badge/platforms-web%20%7C%20macOS%20%7C%20Windows%20%7C%20Linux-lightgrey">
  <img alt="TypeScript" src="https://img.shields.io/badge/built%20with-TypeScript-3178c6">
</p>

<p>
  <a href="#features">Features</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="#contributing">Contributing</a>
</p>

</div>

![The Page view: an invoice edited in place, with the Design panel open](docs/images/page-view.png)

## Why Inevoice

Invoicing tools tend to be one of three things: a form that spits out a PDF
you cannot see, a word-processor template you fight with, or a spreadsheet
that looks like one. Inevoice puts all three in one app and keeps them in
step:

- **Word-like editing.** The **Page view** shows real pages. Click any text
  on the invoice and type. What you see is exactly the PDF you send.
- **Canva-level design.** Starter designs, fonts, colours, layouts, logos
  and payment QR codes. Easy to change, and hard to make ugly.
- **Spreadsheet power.** The **Sheet view** is a keyboard-first grid: paste
  from Excel or Google Sheets, add typed columns, write formulas, and see
  every invoice you ever sent in one register.

There is no account and no server. Your invoices live on your machine and the
app works offline.

## Features

### The Page view: edit the invoice itself

- Real pages, rendered by [Typst](https://typst.app) in a worker: the page on
  screen and the exported PDF come from the same layout.
- Edit any field in place, add and reorder lines, cite annexes, record
  payments.
- Every edit can be undone with <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Z</kbd>.
- Attach PDFs as lettered annexes, appended to the invoice's PDF or sent as
  a second file.

### The Sheet view: work like a spreadsheet

![The Sheet view: the invoice's lines as a grid, with the computed Amount column](docs/images/sheet-view.png)

- A grid of the invoice's lines, beside the page and in step with it.
- Fast keyboard entry, paste from Excel or Google Sheets, import from CSV
  and XLSX, export to CSV.
- Typed custom columns (number, money, percent, text, date, duration) and
  **computed columns** with formulas.
- **The register**: every invoice as a row, searchable and filterable by
  state, year and client, and exportable.

### Design without a designer

![The design gallery: eight starter designs](docs/images/design-gallery.png)

- A gallery of eight starter designs: Classic, Columns, Bold, Minimal,
  Colourful, Letterhead and more.
- A theme editor with curated font pairings, accent colours and tones, all
  checked for contrast.
- A layout editor: reorder, show, hide and resize blocks in one to three
  columns, by drag or by keyboard.
- Your logo, a signature, pictures, and payment QR codes (EPC bank transfer
  or a payment link).
- Save any design as your own and reuse it.

### Built to be trusted with your money

- **Issuing is final.** An issued invoice is immutable, numbered in its
  series, and the exact PDF you sent is stored with it. Corrections go
  through credit notes.
- **No edit is lost.** Changes are saved as you type and survive a crash, a
  closed tab or a quit.
- **Your data is yours.** Everything stays local: IndexedDB in the browser, a
  plain SQLite file on the desktop. Back it up, or move a single invoice
  around as an `.invoice` package.
- **Multi-currency and multilingual** invoices, with money handled as exact
  decimals.

## Getting started

Inevoice is in **alpha** and has no downloadable release yet. To run it from
source you need [Node.js](https://nodejs.org) 22 or later and
[pnpm](https://pnpm.io).

```bash
git clone https://github.com/LChikry/inevoice.git
cd inevoice
pnpm install
```

Run the web app on <http://localhost:5173>:

```bash
pnpm dev
```

To try it with sample data, open the browser console and run
`__seedFixture()`. It wipes the local library and loads a worked example:
two clients, a 26-line invoice with annexes and a payment, and a 300-line
draft.

Build and run the desktop app (Electron):

```bash
pnpm build
```

```bash
pnpm start:desktop
```

### Checks

```bash
pnpm test        # unit tests (Vitest)
pnpm typecheck   # TypeScript
pnpm build       # web and desktop builds
pnpm eval        # browser regression checks on the build (Playwright, needs Google Chrome)
```

## How it works

Inevoice is one TypeScript codebase that ships as an offline-capable web app
and as a desktop app for macOS, Windows and Linux.

```
packages/core       the data model and domain rules: invoices, totals, issuing, formulas
packages/storage    one storage port: IndexedDB (web), SQLite (desktop), in-memory (tests)
packages/engine     the single owner of the data: commands, operation log, undo
packages/document   the design model, starter designs, the Typst program, bundled fonts
packages/render     Typst compiled to WebAssembly, running in a worker
packages/pdf        PDFs from the rendered pages, with annexes stamped and merged
packages/formats    backups, the .invoice package, CSV and XLSX
packages/ui         the React views: Home, the Page view, the Sheet view, the design panels
apps/web            the web app
apps/desktop        the Electron app: sandboxed window, utility process, SQLite library
```

The views never touch storage. They send commands to the **engine**, which
runs off the UI thread (a worker on the web, a utility process on the
desktop), applies them, records them for undo, and pushes the results back.
Pages are laid out by **Typst**, so the page you edit and the PDF you send
are the same layout.

For the full picture, including the rules the code must keep, read
[`ARCHITECTURE.md`](ARCHITECTURE.md). The vocabulary is defined in
[`CONTEXT.md`](CONTEXT.md).

## Roadmap

Inevoice is built in the open from a written plan, [`PLAN.md`](PLAN.md).
Where it stands:

- [x] Data model, issuing with stored PDFs, credit notes
- [x] The engine: off the UI thread, operation log, undo
- [x] The Page view, on Typst
- [x] The Sheet view: grid, custom columns, formulas, import and export
- [x] Design: theme editor, layout editor, images and QR codes, gallery
- [x] Offline web app
- [x] The desktop shell (Electron)
- [ ] Desktop backups, native integration and installers
- [ ] First-run onboarding, accessibility audit, performance budgets
- [ ] **Public alpha**
- [ ] E-invoicing: EN 16931, Factur-X / ZUGFeRD, Peppol

## Contributing

Inevoice is at an early stage and changes fast, so issues and ideas are the
most useful contribution right now. Before sending code, read
[`CLAUDE.md`](CLAUDE.md) for the standards and workflow, and
[`ARCHITECTURE.md`](ARCHITECTURE.md) for the invariants.

## License

[Apache License 2.0](LICENSE). Bundled fonts and third-party components keep
their own licences; see [`NOTICE`](NOTICE).
