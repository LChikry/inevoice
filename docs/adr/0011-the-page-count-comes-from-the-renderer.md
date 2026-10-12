# ADR-0011 — The editor's page count comes from the PDF renderer

**Status:** accepted (2026-10-12). Replaces the stance in `PLAN.md` §8 that the
editor's pagination is "approximate by design".

## Context

The editor shows how many pages an invoice will take and draws the breaks. It
worked that out by measuring its own sheet: the height of the slots, divided by
the height of a page. After the unit bug was fixed (F21) it was still wrong in a
way that could be seen — the dev fixture's `LS-001` showed three pages as a
draft and exported as two.

Two things were measured before deciding what to do.

**How far the sheet is from the PDF.** `LS-001` exports as 2 pages. Its sheet
measured 2.08 pages as a draft, 2.02 with the "+ field" rows hidden, and 1.75
once marked final. The difference is chrome a draft carries and the PDF never
prints: affordance rows, an empty description line under every item, an empty
note. And the sheet is one continuous strip, where the PDF spends its top and
bottom margins again on every page — an error in the *other* direction, which
grows with the page count.

**How the PDF itself paginates.** Rendering the same invoice with 0 to 70 items
gave these page counts:

```
items   0-6   7-14   15   16-29   30-53   54-70
pages    1     2      3     2       3       4
```

Fifteen items made three pages and sixteen made two. At fifteen, page 1 held
the header and parties and nothing else, page 2 the entire items table, page 3
the footer. react-pdf moves a block to the next page when the block fits but
its **bottom margin** does not, and the items table carried the gap below it as
a bottom margin; whenever the table ended within that gap of the page's end,
the whole table went to the next page.

That was a defect in the export, and it is fixed (below). But it also answers
the design question. Where a page breaks is decided by rules like that one —
which blocks may split, which must stay whole, what "fits" means — and they
belong to the renderer. No measurement of an HTML sheet reproduces them, and one
that tried would be a second implementation of react-pdf's pagination, kept in
step by hand, with nothing able to test that it was.

## Decision

**The page count is the renderer's.** `usePagination` asks the PDF worker to
render the invoice and count its pages, a moment after each edit settles. The
editor shows that number.

- `invoicePageCount(invoice)` in `packages/pdf` renders and counts. It runs in
  Node, so it is tested like any other function.
- The PDF worker (`apps/web/src/pdf/`) now does two jobs, export and page
  count, one at a time. `workerClient.ts` gives it request/response and a
  lifetime: started on first use, shut down after a minute idle, replaced if it
  dies. `latestOnly` makes sure only the newest invoice is ever rendered,
  however fast the edits come. Both are tested without a browser.
- **Measuring the sheet stays, as a stand-in.** It is what shows for the first
  moment after an invoice opens, and if the renderer fails. It is not a second
  opinion and should not be refined into one.

**In a react-pdf variant, no block carries a bottom margin.** The gap between
two blocks is the leading space of the second: the totals block has the gap
under the items table as its top margin, and the footer carries the minimum gap
above it as padding inside its own unbreakable block (and prints nothing when
it has nothing to print — an empty block would still carry the gap, and a gap
that does not fit gets a page to itself). The HTML variants mirror this so the
two implementations stay one shape. `pagination.test.ts` renders 0 to 40 items
in three layouts and checks the series: no page is lost when an item is added,
the table starts on page 1, every row is there in order, no page is empty.

### Considered and not done

- **Exclude the editing chrome from the measurement.** It would have made
  `LS-001` right (2.02 → 2) by a margin of five pixels, and left the
  continuous-strip error and every break rule untouched. It also needs every
  variant to mark what is chrome, which is the PDF variant's conditional
  rendering restated in the HTML one.
- **Simulate the break rules over the DOM.** A second pagination engine.

## Consequences

- The count is exact by construction, for drafts and final invoices alike.
  Checked in the running app from 34 rows down to 26, across the 2→3 page
  boundary: the editor and the exported PDF agreed at every length.
- It arrives a moment late. On opening, the estimate shows for the fraction of
  a second the first render takes (about a second, cold), and an edit is counted
  300 ms after it settles plus the render (about 150 ms for 26 items). The last
  count for each invoice is remembered for the session, so reopening one starts
  from the truth.
- The editor keeps a worker alive while it is being used: react-pdf, pdf-lib
  and four parsed fonts. It is released after a minute without a request.
- **A draft's sheet can be taller than its pages.** The count is the PDF's, but
  the sheet still holds the editing chrome, so a draft near a boundary shows,
  say, two pages on a sheet 2.1 pages long. That is the honest picture: the
  break lines mark the sheet, not the exact rows where the PDF breaks. Drawing
  the true break positions would need the renderer to report them, which it
  does not.

  Looked at on screen, with `LS-001` (two pages, on a draft sheet 2.14 pages
  long): it reads as an ordinary page end — the content, then the bottom
  margin — with one "Page 2" line and no third page. Nothing marks the extra
  length and nothing looks broken. Marked final, the same sheet is exactly two
  pages tall with the footer at the bottom of the second, as in the PDF. The
  "Page 2" line itself crosses the items table a row or so away from where the
  PDF really breaks, as it always has.
- When a block is pushed to the next page it now arrives with its leading gap,
  so totals that open a page sit 28pt below the top margin rather than at it.
