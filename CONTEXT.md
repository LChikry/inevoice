# Vocabulary

The words the code already uses, written down. If a name here means something
specific, it means that everywhere — in types, in the UI, and in commit
messages.

**Invoice** — the document, and the unit of storage. Everything an invoice
needs to render is on the record — parties, line items, discount, footer, its
list of annexes and its slot choices — except the annex PDFs themselves, which
are stored beside it (see **Annex bytes**). Nothing else is resolved by
reference at render time, so an imported invoice from another machine renders
identically without its clients or templates coming along.

**Portable invoice** — an invoice together with its annex bytes: the unit that
leaves or enters the app (a PDF export, a JSON export, an import), as opposed
to the row that is stored.

**Client** — a saved billing counterparty. An invoice may be attached to one
(`clientId`) or not. Attaching copies the client's details into `billTo`; it
does not link them. Editing a client afterwards does not rewrite past invoices,
which is deliberate: an invoice is a record of what was sent.

**Unregistered** — the Home group for invoices with no `clientId`, either
one-offs or invoices whose client was deleted. Not a client, not a placeholder
record: just the absence of one.

**Acronym** — a client's short prefix (`Acme Industries` → `AI`). **Unique
across clients**, and stored normalised (trimmed, upper case), so `ai` and `AI`
are the same acronym. What the app proposes is only a suggestion — the user can
type their own — but storage refuses a second client with one that is taken,
and an import gives an incoming client a new one (`AI` → `AI2`) rather than
fail.

**Acronym sequence** — the numbering series an acronym owns: `AI-001`, `AI-002`,
… The next number is computed by reading the stored invoice numbers and adding
one to the highest, never from a stored counter. A counter would drift the
moment an invoice was deleted or imported.

**Line item** — one row of the items table. `unitPrice` may be negative; that is
a **credit line**, and it is supported (ADR-0004).

**Minor units** — every money amount is an integer in the currency's smallest
unit: 1234 is $12.34, ¥1234, or 1.234 BHD depending on the currency's ISO
exponent. There are no floats in money anywhere.

**Annex** — a PDF attached to an invoice. On the invoice it is a small record:
id, title, file name, size. Annexes are lettered A, B, C… **by position**: the
letter is derived from where the annex sits in the invoice's list and is never
stored, so it cannot disagree with the order.

**Annex bytes** — the PDF an annex stands for. Stored apart from the invoice,
under (invoice id, annex id), so that saving an invoice never rewrites a PDF.
Storage keeps the two in step: bytes exist for an annex if and only if the
stored invoice lists it (ADR-0009).

**Citation** — a line item referencing an annex, rendered as a superscript
`[A]`. Many-to-many: an item may cite several annexes and an annex may be cited
by several items. Removing an annex drops every citation of it.

**Slot** — one of the five regions every invoice has, in render order:
`header`, `parties`, `items`, `totals`, `footer`.

**Variant** — an implementation of a slot, identified by `header/A`,
`parties/B`, … Every variant has two implementations that must agree: an HTML
one for the editor and a react-pdf one for the export. Variant ids are
persisted, so they are part of the data model and core owns the list
(ADR-0003).

**Template preset** — a named set of slot choices. Applying one *copies* its
choices onto the invoice; it does not link to it. Deleting a preset therefore
never changes an existing invoice. A preset is either **built-in** — computed
from code, always present, with no id and nothing to delete — or **saved** by
the user, which is the only kind that is stored (ADR-0008).

**Schema version** — the shape version of an invoice, on disk and in an
export. Currently 2. An *export* of another version is rejected with a message
that says so; a *database* written by an older build is converted when it is
opened.

**Draft / final** — an invoice's status. Final is a **soft lock**: the editor
renders read-only, but the user can unlock it in one click. It marks intent,
not immutability.
