# Vocabulary and domain rules

The words the code and the UI use, and the rules attached to them. If a word is
defined here, it means exactly this everywhere — in types, in the UI, in commit
messages. Add a term the moment you name a new concept; move a term from
"Planned" to "In the code" in the same change that implements it.

## In the code

**Invoice** — the document, and the unit of storage. Everything an invoice
needs to render is on the record — parties, line items, discount, footer, its
list of annexes and its slot choices — except the annex PDFs (see **Annex
bytes**). Nothing is resolved by reference at render time, so an invoice
imported from another machine renders identically without its clients or
templates.

**Portable invoice** — an invoice together with its annex bytes: the unit that
leaves or enters the app (PDF export, JSON export, import), as opposed to the
row that is stored.

**Client** — a saved billing counterparty. An invoice may be attached to one
(`clientId`) or not. Attaching **copies** the client's details into `billTo`;
it does not link them. Editing a client never rewrites past invoices: an
invoice is a record of what was sent. Deleting a client moves its invoices to
Unregistered; it never deletes them.

**Unregistered** — the Home group for invoices with no `clientId`. Not a
client and not a placeholder record: the absence of one.

**Acronym** — a client's short prefix (`Acme Industries` → `AI`). Unique across
clients, stored normalised (trimmed, upper case). The app's suggestion is only
a suggestion; storage refuses a second client with a taken acronym, and an
import renames an incoming one (`AI` → `AI2`) rather than fail.

**Acronym sequence** — today's numbering: `AI-001`, `AI-002`, … per acronym,
next number = highest stored + 1, never a stored counter. **Being replaced** by
the invoice series (see Planned) — it numbers drafts, lets a deleted number be
reused, and splits numbering by client, which several jurisdictions do not
accept.

**Line item** — one row of the items table. `unitPrice` may be negative: that
is a **credit line**, and it is supported.

**Minor units** — every money amount is an integer in the currency's smallest
unit: 1234 is $12.34, ¥1234 or 1.234 BHD depending on the ISO exponent. There
are no floats in money anywhere.

**Annex** — a PDF attached to an invoice. On the invoice it is a small record
(id, title, file name, size). Annexes are lettered A, B, C… **by position**:
the letter is derived from the annex's place in the list and never stored.

**Annex bytes** — the PDF an annex stands for, stored apart from the invoice
under (invoice id, annex id), so saving an invoice never rewrites a PDF. Bytes
exist for an annex if and only if the stored invoice lists it.

**Citation** — a line item referencing an annex, rendered as superscript `[A]`.
Many-to-many. Removing an annex drops every citation of it.

**Slot** / **Variant** — the five fixed regions (`header`, `parties`, `items`,
`totals`, `footer`) and their swappable implementations (`header/A`, …). Each
variant exists twice, as HTML for the editor and react-pdf for the export.
Variant ids are persisted, so core owns the closed list; an unknown id coerces
to the slot's default on import and is reported. **Being replaced** by the
design (see Planned).

**Template preset** — a named set of slot choices. Applying one copies its
choices onto the invoice; deleting a preset never changes an invoice.
**Built-in** presets are computed from code, have no id, and cannot be
deleted; only presets the user saved are stored.

**Schema version** — the shape version of an invoice on disk and in an export
(currently 2). An export of another version is rejected with a message saying
so; a database written by an older build is converted when opened.

**Draft / final** — an invoice's status. Final is a soft lock today (one click
unlocks it). **Being replaced** by issuing (see Planned).

## Rules the code keeps

These are behaviour, not implementation. Any rewrite — the new data model, the
new renderer, the Sheet view — must keep them or change them here first.

- **Totals.** `lineAmount = qty × unitPrice` (tax-exclusive). `subtotal = Σ
  lineAmount`. A discount (percent or fixed) is prorated across **positive**
  lines only — a credit line keeps its own amount as its tax base — using
  rounding-exact allocation. `tax = Σ (line − its discount share) × taxPct`.
  `total = subtotal − discount + tax`; `balanceDue = total − paid`. A discount
  larger than the subtotal yields a negative total: that is a credit note, not
  a clamp. **`computeTotals` never throws, for any input** — it runs on render.
- **What prints only when set.** Discount and Paid lines appear only when set.
  The Tax column and Tax line are hidden while every row is 0%, unless the
  user forces them on (persisted as `showTax`).
- **Terms.** Due on receipt / Net 15 / 30 / 45 / custom text. Picking Net-N sets
  `dueDate = issueDate + N`; both dates stay independently editable.
- **Dates and numbers.** Spelled month, international order: `17 April 2026` /
  `17 avril 2026`. Month names follow the invoice language; digit grouping
  stays English-style.
- **Language.** Per invoice, EN or FR; it translates fixed labels only, never
  the user's text. The app's own UI is English.
- **Thank-you line.** `footer.note` has three states: `undefined` → the
  localised default prints, `""` → the user removed the line, any other string
  → that text. `""` is not "empty"; normalising it to `undefined` would
  silently restore the line for everyone who removed it.
- **Import.** Every record is validated; invalid ones are reported, never
  fatal, and every valid one lands. An incoming invoice whose id exists is
  duplicated under a new id. A schema constraint is only added once the editor
  can no longer produce data that breaks it — otherwise users could not
  re-import their own export.
- **Required means required.** `exactOptionalPropertyTypes` is on; editor
  updates are `Patch<T>`, which can clear only optional keys.

## Planned — terms the plan introduces

Defined now so the work in `PLAN.md` uses one vocabulary. None of these exist
in the code yet.

**Business** — the issuer: the user's own legal entity (name, address, tax
identifiers, bank details, default design). Today's "profile". A user may have
more than one.

**Invoice series** — the numbering a business owns. One continuous sequence per
business, per series, per fiscal year: `ACME-26-0001`, `ACME-26-0002`. Unique
by (business, series, fiscal year, sequence). A business has one series unless
it has a reason for another (a second device issuing offline, a separate
activity), shown as a letter: `ACME-26B-0001`. Numbers are uppercase, use only
`A–Z 0–9 -`, and fit in 16 characters. The client is never part of the number.

**Fiscal year** — the period a series restarts on. Calendar year by default;
configurable, because many countries' tax year is not January–December.

**Issue** — the act that turns a draft into a legal document: it assigns the
next number in the series, freezes the record, the design and the fonts, and
stores the rendered PDF. **Drafts have no number.** An issued invoice is never
edited and never deleted; it is corrected by a credit note.

**Credit note** — an issued document that reverses all or part of an issued
invoice, numbered in its own series, referencing the invoice it corrects.

**Record** — the business facts of an invoice: parties, lines, taxes, dates,
payment. Shaped after EN 16931, the EU's semantic invoice model, so that a
jurisdiction's structured format can be produced from it.

**Design** — how an invoice looks: a **theme** (fonts, colours, spacing) and a
tree of **blocks** (text, field, table, image, shape, group, columns) bound to
record fields. Replaces slots and variants. Starter designs ship as data, not
code.

**Asset** — a binary the user brought in: a logo, a font, an annex PDF. Stored
once, named by the SHA-256 of its bytes, never modified.

**Page view** — the word-processor view: the invoice as real A4/Letter pages,
edited in place, with the design fully visible.

**Sheet view** — the accounting view: invoices and their lines as a grid, for
fast keyboard entry, paste from a spreadsheet, typed custom columns and
formulas. Both views edit the same record; an edit in one is undoable from the
other.

**Engine** — the module that owns the data: commands, the operation log, undo,
storage and queries. It runs off the UI thread (a worker on the web, a utility
process on desktop); the UI talks to it through one typed message channel.

**Jurisdiction pack** — one country's (or standard's) rules: required fields,
numbering constraints, tax rules, and the structured formats it exchanges
(e.g. Factur-X, Peppol UBL). Added one at a time.
