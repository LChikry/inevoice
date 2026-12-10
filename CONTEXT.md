# Vocabulary and domain rules

The words the code and the UI use, and the rules attached to them. If a word is
defined here, it means exactly this everywhere — in types, in the UI, in commit
messages. Add a term the moment you name a new concept; move a term from
"Planned" to "In the code" in the same change that implements it.

## In the code

The app runs on one model (`@inevoice/core`). Until task V1 a v2 model ran
the app while this one grew beside it; V1 deleted v2, and its terms
(invoice, portable invoice, acronym and its sequence, slot and variant,
template preset, schema version, draft/final) left with it. A term marked
"(v3)" below is one whose v2 meaning differed.

**Unregistered** — the Home group for documents with no client. Not a
client and not a placeholder record: the absence of one.

**Minor units** — every money amount is an integer in the currency's smallest
unit: 1234 is $12.34, ¥1234 or 1.234 BHD depending on the ISO exponent. There
are no floats in money anywhere.

**Citation** — a line referencing an annex, rendered as superscript `[A]`.
Many-to-many. Removing an annex drops every citation of it.

### The model

**Document** — an invoice or a credit note (`kind`), a draft or issued
(`status`): the unit of storage that replaces **Invoice**. It holds the
**record** and names its **design**. A draft has no number; an issued document
always has one, with the series, fiscal year and sequence it was allocated
from. The type and the schema both refuse a numbered draft, an unnumbered
issued document, a credit note without `creditFor` and an invoice with one.

**Record** — the business facts of a document: seller, buyer, dates, currency,
lines, taxes, discount (and, as records of their own, the payments against
it). Shaped after EN 16931, the EU's semantic
invoice model: `EN16931_MAPPING` gives the path of each business term an
export needs, and `EN16931_UNMAPPED` the terms with no home yet and why.

**Business** — the issuer: the user's own legal entity (legal name, optional
display name, address, tax identifiers, bank accounts), the defaults a new
document starts with (currency, language, terms, design, paper size, bank
account, thank-you line, footer text), its fiscal-year start and its
numbering configuration. Replaces the profile. A user may have more than
one. It holds what was typed — a legal name may still be blank, an address
may have no country, a bank account is kept as typed, the numbering code may
be unset — and issuing checks what a jurisdiction needs of it.

**Seller** / **buyer** — the business and the client **as a document holds
them**: copied when the document is made, so editing either never rewrites a
document. The buyer may also carry `clientId`, which only groups documents by
client; without it the document is Unregistered. Either may be incomplete — a
buyer being typed by hand has no name yet; what a document must contain to
be issued is the active jurisdiction's rule, checked at issue.

**Client** (v3) — a saved billing counterparty, as in v2, with no acronym:
it left with the acronym sequence. Holds lists of addresses and contacts (the
first of each is what a new document copies), tax identifiers, and a default
currency and language. An address may have no country yet, and a contact's
email is the text typed.

**Tax identifier** — `{ scheme, value }` over a closed list of schemes (VAT
number, SIREN, SIRET, ICE, IF, EIN…). Each scheme fills a known EN 16931 term:
VAT identifier, legal registration, tax registration, or additional legal
information. `other` carries its own label, for countries with no scheme yet.

**Line** (v3) — title, description, **quantity** (an exact decimal, never
negative), **unit** (a UN/ECE Rec 20 code from a curated list: `HUR`, `DAY`,
`C62`…), unit price in minor units (negative is a credit line), **VAT
category** and rate, citations, and custom cells.

**Exact decimal** — a quantity, rate or percentage written as a canonical
decimal string, `"1.5"`: one spelling per number, so equal values are equal
strings. Arithmetic reads it as a scaled integer, never as a float.

**VAT category** — EN 16931's UNCL5305 codes (`S` standard, `Z` zero, `E`
exempt, `AE` reverse charge…). EN 16931 ties the rate to the category (`S`
above 0, `AE` at 0…); that is checked when a document is issued under rules
that require it, never in a draft.

**Custom column** — a typed column defined on the document (number, money,
percent, text, date, duration); each line's cell for it must hold that type.
A column may be kept off the page ("On the page" unticked, `hidden`): a
working column, such as a rate, shown in the Sheet view only. Changing a
column's type keeps each cell whose meaning survives (45.50 → the number
45.5, 1.5 → the duration 1:30, text that reads as the new type) and drops
the rest, in one undoable step.

**Formula** — a small expression on a custom column, computed on each line:
`+ - * /`, comparisons, `ROUND MIN MAX IF`, the line's `quantity`, `price`
(unit price) and `amount`, and other columns by name in brackets
(`[Hours] * [Rate]`). Exact arithmetic; money is read in currency units and
a duration in hours; rounding happens only when the result is kept, half
away from zero. A formula that cannot be computed gives an error value in
the cell — `#SYNTAX!`, `#REF!` (no such column), `#DIV/0!`, `#VALUE!`
(text or a date where a number is needed), `#CYCLE!` — never an exception.

**Computed column** — a custom column with a formula. Its cells are never
stored and never typed in; they are computed wherever they are shown. On a
line where none of the typed cells its formula reads is filled in, its cell
is blank (not 0). Text and date columns are never computed.

**Driven field** — a line's quantity or unit price that a computed column
sets ("Sets: Quantity / Unit price"; one column per field). It follows every
edit of the document, in the same undoable step, so typing Hours moves the
amount. A line where the driving column is blank keeps its own value, typed
as usual — a fixed-price line beside hourly ones; where the column has a
value, the field is read-only in both views. A line where the formula gives
an error keeps its last value; the cell shows the error.

**Payment** — money received against a document, or refunded: a record of its
own (id, document id, a non-zero amount — negative is a refund — date, clock
stamp, tombstone), not part of the document, because payments arrive after a
document is issued and an issued document is frozen. A document's paid amount
is the sum of its live payments; what it printed as paid when issued is
frozen in its issued record.

**Annex** (v3) — `{ id, assetHash, title }`, in order; the letter is still
the position. A line cites an annex by its id, and only an annex the document
lists. The same file may be attached twice, under two titles: each is its own
annex, cited separately, sharing one stored asset.

**Asset** — a binary the user brought in or the app produced: a logo, a font,
an annex PDF, an issued PDF. Named by the SHA-256 of its bytes (lower-case
hex), stored once, never modified. Records hold the hash, never the bytes.
The only record ever removed outright, and only once no record names it
(garbage, such as the PDF of an annex taken off a draft).

**Design reference** / **design snapshot** — a document names its design by
id, so changing the design restyles every draft that uses it. Issuing freezes
a snapshot of it — opaque JSON to core, a `Design` to `packages/document` —
and an issued document is shown in that snapshot, whatever the design
became since.

**PDF as sent** — the one file issuing stores: the document's pages, then
each annex's, its first page stamped with the annex's banner ("Annex A —
Site survey", in the document's language). An issued document's downloads
come from it, never from a new render: "Annexes appended" is the file
itself, "Annexes as a second file" cuts it where the annexes begin.

**Backup** — one file holding the whole library: every record (deleted
ones too, so a deletion is not undone by a restore) and every file they
name, each once. Restoring one merges it in: a record changed here since is
kept; an issued document is never replaced.

**`.invoice` package** — one document carried to another library: the
document, its payments, its issued record and PDF as sent if issued, its
business and client, and its annex files. Same format as a backup.

**Issued record** — what issuing writes: the frozen document and its totals
as printed (paid and balance due as they stood at issue), the design
snapshot, the font hashes, the hash of the **PDF as sent**, the app version and the
issue time. When it is made, its totals must be the document's under the
rules of the day; after that they are only checked against themselves (sums,
total, balance), never recomputed — so a later change to the totals rules
neither moves an issued invoice's amounts away from the PDF that was sent nor
stops its record loading. Deeply readonly, frozen at runtime, never changed
or deleted.

**Operation** — one entry in a document's operation log: the patches that
make a change and the patches that undo it (in immer's shape), the command
that made it, its device, and its **hybrid logical clock** timestamp.

**Hybrid logical clock** — time in milliseconds plus a counter, close to the
wall clock but never repeating or going backwards, and always later than
anything accepted from another device. A clock more than an hour ahead of
this device's is refused, not accepted: it would stamp every later local
edit in the future. Ties between devices are broken by device id, then
operation id, so every device orders operations the same way.

**Clock stamp** — `lastChange`: the hybrid-logical-clock time of a record's
last change and the device that made it, on every business, client,
document and payment. Per-record last-writer-wins compares stamps; equal clocks fall to
the device id, so every device picks the same winner. There is no separate
`updatedAt`: the stamp's time is the time of the last change.

**Tombstone** — `deletedAt` on a deleted business, client, draft or payment.
The record stays, so that a device syncing later learns of the deletion
instead of restoring it; a deleted payment counts for nothing. Issued
documents have none: they are never deleted. Storage refuses to remove any
of these outright.

**Amount bound** — every amount a document computes (each line, share and
tax, the totals, the balance) stays within ±10^15 minor units, so every
amount is an exact JS number. The document schema checks all but the paid
amount and the balance, which depend on the payments; recording a payment
checks those.

### The engine

In the code (`packages/engine`, task M4).

**Engine** — the one owner of the data: it keeps the library in memory,
applies commands, writes them to storage with their operations, and answers
queries. It runs off the UI thread — a worker on the web, one per origin
(the tab whose worker holds the engine lock serves every tab); the
**utility process** on the desktop.

**Utility process** (desktop) — the Node process that hosts the engine,
the **library file** and issuing's renderer; each window talks to it over
a port of its own, never through main.

**Library file** (desktop) — the SQLite file the library lives in
(`library.sqlite` in the app's data folder). On the web the library is the
IndexedDB database `"inevoice"`.

**Snapshot** (desktop) — a whole copy of the **library file**, made by the
app once a day (the last 7 kept) or when the user asks, in the
`Snapshots` folder beside it. **Restoring** one puts the library back as it
was then: the library it replaces is kept as a "before restoring"
snapshot, and every document issued since is carried in, so restoring
never loses an invoice that was sent. Not a **backup** (one file the user
saves and carries; restoring it merges).

**Issued-PDF folder** (desktop) — a folder the user chooses where the app
also saves a copy of each issued document's **PDF as sent**, by fiscal
year (`2026/KESTREL-26-0001.pdf`). Off until chosen; never writes over a
file. The library keeps the PDF either way.

**This computer** — the Settings card for what belongs to the machine,
not to the library: snapshots and the issued-PDF folder (desktop only).

**Command** — one user intention sent to the engine (`editDocument`,
`issue`, `undo`…), validated where it enters. Answered once its change is
durable; a refused command changes nothing.

**Query** — what a view asks the engine (`directory`, `register`,
`document`, `issuePreview`, `history`); a subscription, answered now and
again whenever the result changes.

**Directory** — the businesses and clients, with each client's document
count: the `directory` query, small, which every screen reads.

**Register** — every document as a row: number, client, what it is for,
dates, **state**, total, paid, balance — Home. Sorted by any column,
filtered by state, year and client, searched, grouped by client, with what
the rows shown add up to per currency (invoiced, credited, paid,
outstanding, overdue). The `register` query; only Home reads it.

**Import** (lines, clients) — rows of a CSV file or an Excel workbook
read into a document's lines or into saved clients, after the user has
seen how the file is read (its text encoding, delimiter, decimal mark,
date order, headings row) and which column fills which field, and a
preview of the rows as they will come in. A cell that cannot be read is
named and left empty; a client with no name, or one already saved under
that name, is left out and listed. One command, one undo step. Not to be
confused with importing a backup or an `.invoice` package (M5), which
merges whole records.

**CSV layout** — how an exported CSV is written for the spreadsheet that
will open it: commas and `1234.50` (Excel in English, Numbers, Google
Sheets), or semicolons and `1234,50` (Excel in French, German and most of
Europe). The export asks, this computer's first. CSV is for interchange,
never storage (PLAN decision 5).

**State** (of a document, in the register) — Draft; Credit note; Paid (no
balance left); Overdue (money due and its due date past); Part paid;
Unpaid. "Unpaid" as a filter means every invoice with money due.

**Undo step** — what one Ctrl/Cmd+Z undoes: one command, or a run of edits
to one field each within 1.5 s of the last (typing a word is one step).
Each view has its own history; no step reaches an issued document.

### The storage port

In the code (`@inevoice/storage`, task M3); only the engine uses it.

**Storage port** (v3) — `StoragePort`: everything the engine may know about
where records live. Adapters: in memory, IndexedDB, and SQLite to come; one
contract suite holds them equal.

**Changeset** — the writes applied together, all or nothing, in one
transaction: puts of whole records, tombstones, and deletes (of unused
assets only). A record is written at most once in one.

**Refusal** — a changeset storage would not apply (`ChangesetRejected`),
with every **problem** it found: which write, which record, why (a schema's
path and message, the document that already has a number, the missing
asset…). Nothing of a refused changeset is written.

**Change feed** — what storage tells its subscribers after each commit:
which records changed, in commit order, never for a refused changeset. One
adapter's own commits only; other tabs are the engine's to connect.

**Device id** — this device's id, kept with its data, which every clock
stamp it makes names.

## Rules the code keeps

These are behaviour, not implementation. Any rewrite — the new data model, the
new renderer, the Sheet view — must keep them or change them here first.

- **Totals.** `lineAmount = qty × unitPrice` (tax-exclusive). `subtotal = Σ
  lineAmount`. A discount (percent or fixed) is prorated across **positive**
  lines only — a credit line keeps its own amount as its tax base — using
  rounding-exact allocation: shares are truncated, then the units left over go
  to the largest lines, ties in line order, so they sum to the discount. Nothing
  is prorated when the subtotal is not positive. `tax = Σ (line − its discount
  share) × taxPct`, rounded per line. `total = subtotal − discount + tax`;
  `balanceDue = total − paid` (v3: `paid = Σ payments`). Every rounding is
  half-up, toward +∞ (2.5 → 3, −2.5 → −2). A discount larger than the subtotal
  yields a negative total, not a clamp. (In v2 such an invoice is how a credit
  is issued; v3 has credit notes of their own, `kind: "creditNote"`, whose
  sign convention is M2's to decide — a negative-total invoice is still an
  invoice.) **`computeTotals` never throws on plain data** — any value JSON,
  `structuredClone` or IndexedDB can carry, whatever its shape or type — since
  it runs on render; what the schema would refuse still produces numbers.
  (Revoked proxies and throwing getters are not data and are not guarded.)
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
- **Thank-you line.** `footer.note` (v3: `thankYou`) has three states:
  `undefined` → the localised default prints, `""` → the user removed the
  line, any other string → that text. `""` is not "empty"; normalising it to `undefined` would
  silently restore the line for everyone who removed it.
- **Import.** Every record is validated; invalid ones are reported, never
  fatal, and every valid one lands. An incoming invoice whose id exists is
  duplicated under a new id. A schema constraint is only added once the editor
  can no longer produce data that breaks it — otherwise users could not
  re-import their own export.
- **Required means required.** `exactOptionalPropertyTypes` is on; editor
  updates are `Patch<T>`, which can clear only optional keys.

## Planned — terms the plan introduces

Defined now so the work in `PLAN.md` uses one vocabulary. Where the v3 model
already has a term's shape, the entry says which part.

**Invoice series** — the numbering a business owns. *In the code since M2*
(`issuing/series.ts`): templates, defaults, `fiscalYearOf`. Text kept here
until the UI uses it (PV3). One continuous sequence per
business, per series, per fiscal year: `ACME-26-0001`, `ACME-26-0002`. Unique
by (business, series, fiscal year, sequence). A business has one series unless
it has a reason for another (a second device issuing offline, a separate
activity), shown as a letter: `ACME-26B-0001`. Numbers are uppercase, use only
`A–Z 0–9 -`, and fit in 16 characters. The client is never part of the number.
*In v3:* the configuration's shape (`Business.numbering`: a code and its
series) and the number's format on an issued document; templates and
allocation are M2's.

**Fiscal year** — the period a series restarts on. Calendar year by default;
configurable, because many countries' tax year is not January–December.
*In v3:* `Business.fiscalYearStart`, a month and day every year has (never
29 February); an issued document's `fiscalYear` is the calendar year its
fiscal year starts in.

**Issue** — the act that turns a draft into a legal document: it assigns the
next number in the series, freezes the record, the design and the fonts, and
stores the rendered PDF. **Drafts have no number.** An issued invoice is never
edited and never deleted; it is corrected by a credit note. *In v3:* the
issued document and the **issued record** it produces; the act itself is M2's.

**Credit note** — an issued document that reverses all or part of an issued
invoice, numbered in its own series, referencing the invoice it corrects.
Its amounts are positive: what is credited (PLAN decision 21).
*In v3:* a document of kind `creditNote`, which must name the invoice it
corrects (`creditFor`: its id, number and issue date).

**Design** — how an invoice looks: a **theme** (fonts, colours, sizes,
density) and its **sections**, top to bottom, each a row of one to three
columns of **blocks** (title, meta, party, items, totals, payment, notes,
thank-you line, footer text, annexes, text, image, payment QR) bound to the record.
Replaces slots and variants. Starter designs ship as data (`classic`,
`columns`). *In the code since P1* (`packages/document`); sections since
DS2 (design version 2); a design snapshot's `design` is one.

**Section** — a row of the page in a design: its columns (one to three, as
shares of the width or in points) and their blocks, the room above it, a
line above (hairline or accent), shading, and whether it keeps to one page
or sits at the page's foot. Named in the editor by what it shows ("Bill to
· From"). A section or a block can be **hidden**: kept, settings and place,
but not printed — never the title, the number, a party, the lines or the
totals (`REQUIRED_BLOCKS`).

**Band** — a fill behind part of the page: **shaded** (the theme's fill
colour) or **accent** (the accent, its text printed white). The lines
table's header and the amount due can each be plain, shaded or accent; the
table's rows can be **banded** (every other one shaded).

**Layout editor** — the Design tab's *Lines and totals* and *Layout*
groups: the table's header, rows and columns (the unit among them), the
amount due's band; the sections, reordered, shown or hidden, split into
columns (snapping to even fractions), and their blocks moved between
columns and sections, aligned and styled within the theme's roles. Every
drag has arrow buttons beside it; every change is one undo step. *In the
code since DS2.*

**Logo** / **signature** / **picture** — the images a design prints
(DS3). The logo and the signature are the **business's** (set in Business
settings or from a logo block): every design that places one prints the
user's own. A **picture** is the design's own image. Each is an asset,
stored once by hash, scaled for print on the way in. Issuing freezes the
logo and signature into the issued document's design as pictures.

**Payment QR** — a QR code block that pays the document. **Transfer QR**:
the EPC QR (European Payments Council, "SCT" version 002) a banking app
reads to fill in a SEPA transfer — the payment account's holder, IBAN and
BIC, the amount due in euros, the document's number; only for a euro
invoice with a valid IBAN and something due. **Link QR**: the document's
**payment link** (a PayPal.me or Stripe link, any text), printed beneath
it; new documents start with the business's default link. *In the code
since DS3.*

**Starter design** / **saved design** — a starter is code, the same in every
library, never stored and never changed by a user. A saved design ("your
design") is a record of the user's own (`designs`, PLAN decision 27), made
when a starter is first changed from the **theme editor** — "Classic
(edited)" — and edited in place after that; deleting one tombstones it, and
a draft that still names it keeps its look. *In the code since DS1.*
The starters (DS4, in the gallery's order): **Classic**, **Columns**,
**Bold**, **Minimal**, **Colourful**, **Letterhead**, **Compact**,
**Creative**.

**Design gallery** — the Design tab's *Change design*: every starter and
every saved design as a preview of the document's own first page; choosing
one shows the draft in it. A saved design can be **duplicated**,
**deleted** (undo brings it back) or used for **all drafts**; *Save as my
design* copies the design in use into a saved one the draft then uses.
*In the code since DS4.*

**Theme editor** — the side panel's **Design** tab beside the Page view: the
draft's design, its **font pairing** (a heading and a body family chosen to
go together, from the bundled OFL families), **accent** (the title and the
amount due), **tone** (ink, labels, lines and shading that belong together),
spacing (**density**), paper and margins (in millimetres). Every change shows
on the page at once and undoes; a colour too faint for print (under WCAG
AA) is named with its ratio and a one-click fix. *In the code since DS1.*

**Record view** — a document as a page is laid out from it: every string
formatted, every editable value a **field** with an id. In print mode an
empty field is left out; in edit mode it shows as a muted **affordance**,
on the editor's page only.

**Field** — an editable value on a page, named by an id (`buyer.name`,
`lines.<line id>.title`); the page reports where each landed (its box), and
the field map says which part of the document it edits.

**Affordance** — an empty value shown on the Page view so it can be filled
in ("Client name", "Item"). It never changes where anything prints: the Page
view is the PDF. An empty *optional* line or block (due date, terms, an
address line, notes, footer text) is not on the page at all; it is added from
**Add to the page**, the side panel's list of them, and put away again if
left empty. *In the code since PV2* (`recordView`'s `open` and `closed`).

**Page view** — the word-processor view: the invoice as real A4/Letter pages,
edited in place, with the design fully visible.

**Sheet view** — the accounting view: invoices and their lines as a grid, for
fast keyboard entry, paste from a spreadsheet, typed custom columns and
formulas. Both views edit the same record; an edit in one is undoable from the
other. In the code since SV1 for a document's lines, opened beside the page
("Sheet"), with its **Columns** panel (SV2) for the document's custom
columns; the **register** of every document is Home (SV3).

**Jurisdiction pack** — one country's (or standard's) rules: required fields,
numbering constraints, tax rules, and the structured formats it exchanges
(e.g. Factur-X, Peppol UBL). Added one at a time.
