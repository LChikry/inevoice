// LS-001's classic layout (header/A, parties/A, items/A, totals/A, footer/A)
// with the numbers from packages/templates/src/tokens.ts. Layout only: every
// string arrives formatted in /data.json (see src/view.ts).

#let data = json("/data.json")

#let ink = rgb("#111111")
#let muted = rgb("#777777")
#let hair = 0.5pt + rgb("#dddddd")

#set document(title: "Invoice " + data.number.text)
#set page(
  paper: "a4",
  margin: (top: 48pt, right: 48pt, bottom: 56pt, left: 48pt),
  footer: context {
    set text(size: 7pt, fill: muted)
    h(1fr)
    counter(page).display("1 / 1", both: true)
  },
)
// Inter first; SF Arabic only for what Inter cannot draw (the shaping check).
#set text(font: ("Inter", "SF Arabic"), size: 10pt, fill: ink, lang: data.lang)
#set par(leading: 0.5em, spacing: 0.5em)
#set table.cell(breakable: false)

// An editable value. Reports where it landed — page, top-left and size in pt,
// plus the type size and weight it prints at — so the editor can lay an input
// exactly over the printed text, aligned the way the text is.
#let field(f, align: left, ..style) = {
  let body = text(..style, f.text)
  let st = style.named()
  layout(size => context {
    let p = here().position()
    let m = measure(body, width: size.width)
    [#metadata((
      id: f.id,
      page: p.page,
      x: p.x.pt(),
      y: p.y.pt(),
      w: size.width.pt(),
      textW: m.width.pt(),
      h: m.height.pt(),
      size: st.at("size", default: text.size).pt(),
      weight: st.at("weight", default: 400),
      align: repr(align),
    ))<field>]
    std.align(align, body)
  })
}

#let micro(s) = text(size: 7pt, tracking: 0.8pt, fill: muted, weight: 500, upper(s))

// ── header/A ────────────────────────────────────────────────────────────────
#grid(
  columns: (1fr, 190pt),
  text(size: 26pt, weight: 600, data.label.invoice),
  grid(
    columns: (auto, 1fr),
    column-gutter: 16pt,
    row-gutter: 6pt,
    micro(data.label.number), field(data.number, align: right),
    micro(data.label.issueDate), field(data.issueDate, align: right),
    ..if data.dueDate != none { (micro(data.label.dueDate), field(data.dueDate, align: right)) },
    ..if data.terms != none { (micro(data.label.terms), std.align(right, data.terms)) },
  ),
)

// ── parties/A ───────────────────────────────────────────────────────────────
#v(44pt)
#grid(
  columns: (1fr, 1fr),
  column-gutter: 28pt,
  stack(spacing: 5pt, micro(data.label.billTo), ..data.billTo.map(f => field(f))),
  stack(spacing: 5pt, micro(data.label.from), ..data.from.map(f => field(f))),
)

// ── items/A ─────────────────────────────────────────────────────────────────
#v(44pt)
#let cols = if data.showTax { (1fr, 56pt, 86pt, 56pt, 91pt) } else { (1fr, 56pt, 86pt, 91pt) }
#table(
  columns: cols,
  // Gaps are left padding, not column-gutter: a gutter would break the rules.
  inset: (x, y) => (left: if x == 0 { 0pt } else { 16pt }, y: 7pt),
  stroke: (x, y) => (bottom: hair, top: if y == 0 { hair }),
  align: (x, y) => if x == 0 { left } else { right },
  table.header(
    micro(data.label.item),
    micro(data.label.qty),
    micro(data.label.unitPrice),
    ..if data.showTax { (micro(data.label.taxPct),) },
    micro(data.label.amount),
  ),
  ..data
    .items
    .map(it => (
      stack(
        spacing: 3pt,
        stack(
          dir: ltr,
          spacing: 2pt,
          field(it.title, weight: 500),
          ..if it.cites.len() > 0 {
            (text(size: 7pt, fill: muted, baseline: -3pt, it.cites.map(c => "[" + c + "]").join(" ")),)
          },
        ),
        ..if it.description != none { (field(it.description, size: 8.5pt, fill: muted),) },
      ),
      field(it.qty, align: right),
      field(it.unitPrice, align: right),
      ..if data.showTax { (it.tax,) },
      it.amount,
    ))
    .flatten(),
)

// ── totals/A ────────────────────────────────────────────────────────────────
#v(28pt)
#align(right, grid(
  columns: (auto, 110pt),
  column-gutter: 16pt,
  row-gutter: 8pt,
  align: (left + horizon, right + horizon),
  ..data
    .totals
    .map(r => if r.at("strong", default: false) {
      (micro(r.label), text(size: 14pt, weight: 700, r.amount))
    } else {
      (micro(r.label), r.amount)
    })
    .flatten(),
))

// ── footer/A ────────────────────────────────────────────────────────────────
#v(44pt)
#block(breakable: false, width: 100%, {
  if data.bank.len() > 0 {
    micro(data.label.paymentInfo)
    v(8pt)
    grid(
      columns: (1fr, 1fr, 1fr),
      column-gutter: 28pt,
      row-gutter: 10pt,
      ..data.bank.map(b => stack(spacing: 4pt, micro(b.label), text(size: 8.5pt, b.value))),
    )
    v(16pt)
  }
  if data.note != "" {
    text(size: 8.5pt, data.note)
    v(10pt)
  }
  if data.annexes.len() > 0 {
    micro(data.label.annexes)
    v(4pt)
    text(size: 8.5pt, fill: muted, data.annexes.join("   ·   "))
  }
})
