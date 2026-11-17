// The one Typst program every design runs through. It reads the files the
// generator writes — /design.json (theme and blocks), /data.json (the
// record view: every string formatted, every editable value with a field
// id) and /fonts.json (the families of the fonts loaded on demand) — and
// lays them out. Nothing here is generated: a design is data this
// program interprets, so no design and no user text is ever Typst source.

#let data = json("/data.json")
#let design = json("/design.json")
#let th = design.theme
// The families loaded for this document's scripts (CJK), in fallback order.
// Only loaded ones are named: Typst warns of a family it does not have.
#let extra-fonts = json("/fonts.json")

#let color-of(role) = rgb(th.color.at(role))
#let size-of(name) = th.size.at(name) * 1pt
#let space(n) = n * th.density * 1pt
#let fonts(role) = {
  let family = if role == "heading" { th.font.heading } else { th.font.body }
  // Bundled fallbacks for scripts the design's font lacks (Arabic, Greek…).
  (family, "Noto Sans", "Noto Sans Arabic", ..extra-fonts)
}
#let hair = 0.5pt + color-of("rule")
#let editing = data.mode == "edit"
// Small slices of the data, for the functions called per row and per field.
// A closure is memoised with what it captures: one that captured `data`
// would hash the whole document on every call and miss the cache whenever
// anything changed — every row re-laid out on every keystroke.
#let labels = data.label
#let colinfo = data.columns

#set document(title: data.title + " " + data.meta.number.text)
#set page(
  paper: data.paper,
  margin: (
    top: design.margins.top * 1pt,
    right: design.margins.right * 1pt,
    bottom: design.margins.bottom * 1pt,
    left: design.margins.left * 1pt,
  ),
  footer: if design.pageFooter.pageNumbers {
    context {
      set text(size: size-of("micro"), fill: color-of("muted"), font: fonts("body"))
      h(1fr)
      counter(page).display("1 / 1", both: true)
    }
  },
)
// Text boxes run from ascender to descender, as a CSS line box does: rows
// get the height a reader expects, and an input laid over a field is the
// height of the text under it.
#set text(
  font: fonts("body"),
  size: size-of("body"),
  fill: color-of("ink"),
  lang: data.lang,
  top-edge: "ascender",
  bottom-edge: "descender",
)
// Leading is the gap between one line's descender and the next's ascender:
// 0.15em makes Inter's lines 1.36em apart, which the Page view's inputs use
// as their line height.
#set par(leading: 0.15em, spacing: 0.5em)
#set table.cell(breakable: false)

// ── text styles ─────────────────────────────────────────────────────────────

// A style from the design (`TextStyle`), with defaults.
#let resolve(st, base: (:)) = {
  let s = base + (if st == none { (:) } else { st })
  (
    size: size-of(s.at("size", default: "body")),
    weight: s.at("weight", default: 400),
    fill: color-of(s.at("color", default: "ink")),
    caps: s.at("caps", default: false),
    font: fonts(s.at("font", default: "body")),
  )
}

#let styled(s, body) = {
  let content = if s.caps and type(body) == str { upper(body) } else { body }
  text(
    size: s.size,
    weight: s.weight,
    fill: s.fill,
    font: s.font,
    tracking: if s.caps { 0.8pt } else { 0pt },
    content,
  )
}

#let micro-style = resolve((size: "micro", weight: 600, color: "muted", caps: true))
#let micro(s) = styled(micro-style, s)

// ── fields ──────────────────────────────────────────────────────────────────

// An editable value. Reports where it landed — page, top-left and size in pt,
// with the type it prints in — so the Page view can lay an input exactly over
// the printed text. An empty field (edit mode only) prints as a muted
// affordance.
#let field(f, align: left, style: none) = {
  if f == none { return }
  if not ("id" in f) {
    // Plain text: computed, not editable. A ghost is an empty value's
    // affordance in print: laid out, not drawn, so the PDF keeps the room
    // the Page view gives it (the Page view is the PDF).
    let body = styled(resolve(style), f.text)
    std.align(align, if f.at("ghost", default: false) { hide(body) } else { body })
    return
  }
  let empty = f.at("empty", default: false)
  let s = resolve(style)
  let s = if empty { s + (fill: color-of("muted").transparentize(35%)) } else { s }
  let body = if empty { emph(styled(s, f.text)) } else { styled(s, f.text) }
  layout(avail => context {
    let p = here().position()
    let m = measure(body, width: avail.width)
    [#metadata((
      id: f.id,
      page: p.page,
      x: p.x.pt(),
      y: p.y.pt(),
      w: avail.width.pt(),
      textW: m.width.pt(),
      h: m.height.pt(),
      size: s.size.pt(),
      weight: s.weight,
      font: s.font.at(0),
      color: s.fill.to-hex(),
      caps: s.caps,
      align: repr(align),
      empty: empty,
    ))<field>]
    std.align(align, body)
  })
}

// ── blocks ──────────────────────────────────────────────────────────────────

#let align-of(name) = if name == "right" { right } else if name == "center" { center } else { left }

#let meta-block(b) = {
  let rows = ()
  for key in b.rows {
    let value = data.meta.at(key, default: none)
    if value == none { continue }
    let label = if key == "number" {
      if data.kind == "creditNote" { data.label.creditNumber } else { data.label.number }
    } else if key == "issueDate" { data.label.issueDate } else if key == "dueDate" { data.label.dueDate } else if key == "terms" { data.label.terms } else { none }
    rows.push((label, value))
  }
  let a = align-of(b.at("align", default: "right"))
  let st = b.at("style", default: none)
  if b.layout == "table" {
    grid(
      columns: (auto, 1fr),
      column-gutter: 16pt,
      row-gutter: 3pt,
      align: (left + bottom, a + bottom),
      ..rows
        .enumerate()
        .map(((i, (label, value))) => (
          if label == none { [] } else { micro(label) },
          // The first row (the number) in semibold, as v2's header/A.
          field(value, align: a, style: if i == 0 and st == none { (weight: 600) } else { st }),
        ))
        .flatten(),
    )
  } else if b.layout == "stacked" {
    stack(
      spacing: space(8),
      ..rows.map(((label, value)) => stack(
        spacing: 4pt,
        ..if label != none { (micro(label),) },
        field(value, align: a, style: st),
      )),
    )
  } else {
    stack(spacing: 3pt, ..rows.map(((label, value)) => field(value, align: a, style: st)))
  }
}

#let party-block(b) = {
  let p = data.at(b.party)
  let name-style = if b.emphasis == "name" { (weight: 600) } else { (:) }
  let line-style = if b.emphasis == "name" { (size: "small", color: "muted") } else { (:) }
  let name-style = name-style + b.at("style", default: (:))
  let line-style = line-style + b.at("lineStyle", default: (:))
  stack(
    spacing: if b.emphasis == "name" { 1pt } else { 2pt },
    ..if b.label { (micro(p.label), v(4pt)) },
    field(p.name, style: name-style),
    v(1pt),
    ..p.lines.map(f => field(f, style: line-style)),
  )
}

#let column-width(key) = {
  if key == "item" { 1fr } else if key == "qty" { 56pt } else if key == "unit" { 56pt } else if key == "unitPrice" { 86pt } else if key == "tax" { 56pt } else if key == "amount" { 91pt } else { 76pt }
}

// One line's cells. Takes only what it shows, so an unchanged line is laid
// out from the cache.
#let item-cells(line, keys, descriptions, colinfo) = keys.map(k => {
  let cell = line.cells.at(k)
  let a = if colinfo.at(k).align == "right" { right } else { left }
  if k == "item" {
    stack(
      spacing: 3pt,
      stack(
        dir: ltr,
        spacing: 2pt,
        field(cell, style: (weight: 500)),
        ..if line.cites.len() > 0 {
          (text(size: size-of("micro"), fill: color-of("muted"), baseline: -3pt, line.cites.map(c => "[" + c + "]").join(" ")),)
        },
      ),
      ..if descriptions and line.description != none { (field(line.description, style: (size: "small", color: "muted")),) },
    )
  } else {
    field(cell, align: a)
  }
})

// Where the items table ends, reported like a field's box but marking no
// field (id `items.end`, nothing printed; edit mode only): the editor places
// "Add line" there, which a table with no line has no row to place by.
#let items-end = if editing { layout(avail => context {
  let p = here().position()
  [#metadata((
    id: "items.end", page: p.page, x: p.x.pt(), y: p.y.pt(), w: avail.width.pt(), textW: 0pt.pt(), h: 0pt.pt(),
    size: size-of("body").pt(), weight: 400, font: "Inter", color: "#000000", caps: false, align: repr(left), empty: false,
  ))<field>]
}) }

#let items-block(b, lines, colinfo, show-tax) = {
  // `custom:*` stands for every custom column the document prints, in order.
  let keys = b.columns.map(k => if k == "custom:*" { data.customColumns } else { (k,) }).flatten()
  let keys = keys.filter(k => k in colinfo and (k != "tax" or show-tax))
  let style = b.style
  let header-fill = if style == "boxed" { color-of("fill") } else { none }
  let aligns = keys.map(k => if colinfo.at(k).align == "right" { right } else { left })
  table(
    columns: keys.map(column-width),
    // Gaps are left padding, not column-gutter: a gutter would break the rules.
    inset: (x, y) => (
      left: if x == 0 and style == "lines" { 0pt } else if x == 0 { 6pt } else { 16pt },
      right: if x == keys.len() - 1 and style != "lines" { 6pt } else { 0pt },
      y: 7pt,
    ),
    fill: (x, y) => if y == 0 { header-fill } else if style == "zebra" and calc.even(y) { color-of("fill") } else { none },
    stroke: (x, y) => if style == "zebra" { none } else { (bottom: hair, top: if y == 0 { hair }) },
    align: (x, y) => aligns.at(x),
    table.header(..keys.map(k => micro(colinfo.at(k).label))),
    ..lines.map(line => item-cells(line, keys, b.descriptions, colinfo)).flatten(),
  )
  items-end
}

// Rows of label and amount; the amount to pay set large under a rule, what
// was paid muted.
#let totals-block(b) = {
  let cells = ()
  for r in data.totals {
    let strong = r.at("strong", default: false)
    let muted = r.at("muted", default: false)
    let fill = if muted { color-of("muted") } else if strong { color-of("accent") } else { color-of("ink") }
    let size = if strong { size-of("total") } else { size-of("body") }
    let weight = if strong { 700 } else { 400 }
    let label = text(size: size, weight: weight, fill: fill, r.label)
    let amount = text(size: size, weight: weight, fill: fill, r.amount)
    if strong {
      // The accent's: it marks the amount due with the figure (a starter's accent is its ink).
      cells.push(grid.hline(stroke: 1pt + color-of("accent")))
    }
    let pad = if strong { 6pt } else { 3pt }
    cells.push(grid.cell(inset: (y: pad), label))
    cells.push(grid.cell(inset: (y: pad), amount))
  }
  let body = box(
    width: b.width * 1pt,
    grid(columns: (1fr, auto), column-gutter: 28pt, align: (left + bottom, right + bottom), ..cells),
  )
  block(width: 100%, breakable: false, align(if b.align == "left" { left } else { right }, body))
}

// Under a hairline: each account detail as a small muted label over its value.
#let payment-block(b) = {
  if data.bank.len() == 0 { return }
  let label(l) = text(size: size-of("small"), fill: color-of("muted"), l)
  block(width: 100%, stroke: (top: hair), inset: (top: 8pt), stack(
    spacing: 6pt,
    micro(data.label.paymentInfo),
    if b.layout == "grid" {
      grid(
        columns: range(b.columns).map(_ => 1fr),
        column-gutter: 28pt,
        row-gutter: 8pt,
        ..data.bank.map(x => stack(spacing: 1pt, label(x.label), field(x.value, style: (size: "small", weight: 500)))),
      )
    } else {
      grid(
        columns: (auto, 1fr),
        column-gutter: 12pt,
        row-gutter: 4pt,
        ..data.bank.map(x => (label(x.label), field(x.value, style: (size: "small", weight: 500)))).flatten(),
      )
    },
  ))
}

// Blocks one after another, `gap` apart. A spacer collapses at a page break
// (weak), so a page never starts with a gap.
#let join-blocks(rendered, gap) = rendered.filter(c => c != none).join(v(gap, weak: true))

// Self-recursive (groups and columns hold blocks): Typst lets a function
// call itself by name, but not a function defined after it.
#let render-block(b) = {
  let k = b.kind
  if k == "title" {
    let s = resolve(b.at("style", default: none), base: (size: "title", weight: 600, font: "heading", color: "accent"))
    align(align-of(b.at("align", default: "left")), text(tracking: -0.5pt, styled(s, data.title)))
  } else if k == "meta" {
    meta-block(b)
  } else if k == "party" {
    party-block(b)
  } else if k == "items" {
    items-block(b, data.lines, colinfo, data.showTax)
  } else if k == "totals" {
    totals-block(b)
  } else if k == "payment" {
    payment-block(b)
  } else if k == "notes" {
    if data.notes != none { field(data.notes) }
  } else if k == "thankYou" {
    if data.thankYou != none { field(data.thankYou, style: b.at("style", default: (size: "small"))) }
  } else if k == "footerText" {
    if data.footerText != none { field(data.footerText, style: (size: "small", color: "muted")) }
  } else if k == "annexes" {
    if data.annexes.len() > 0 {
      block(width: 100%, stroke: (top: hair), inset: (top: 8pt), stack(
        spacing: 4pt,
        micro(data.label.annexes),
        text(
          size: size-of("small"),
          fill: color-of("muted"),
          data.annexes.map(a => [#text(weight: 600, fill: color-of("ink"), a.letter) #a.title]).join(h(1.2em)),
        ),
      ))
    }
  } else if k == "text" {
    let t = b.text.at(data.lang, default: b.text.at("en", default: ""))
    align(align-of(b.at("align", default: "left")), styled(resolve(b.at("style", default: none)), t))
  } else if k == "image" {
    if data.logo != none {
      align(align-of(b.at("align", default: "left")), image(data.logo, width: b.width * 1pt))
    }
  } else if k == "rule" {
    line(length: 100%, stroke: b.weight * 1pt + color-of(b.color))
  } else if k == "spacer" {
    if b.at("push", default: false) {
      v(space(b.size), weak: true)
      v(1fr)
    } else {
      v(space(b.size), weak: true)
    }
  } else if k == "group" {
    let inner = join-blocks(b.blocks.map(render-block), space(b.gap))
    let pad = b.at("padding", default: 0) * 1pt
    block(
      width: 100%,
      breakable: not b.at("keepTogether", default: false),
      fill: if b.at("fill", default: false) { color-of("fill") } else { none },
      radius: th.radius * 1pt,
      inset: if b.at("fill", default: false) { pad } else { (top: pad) },
      stroke: if b.at("ruleAbove", default: false) { (top: hair) } else { none },
      inner,
    )
  } else if k == "columns" {
    grid(
      columns: b.columns.map(c => if type(c.width) == str { float(c.width.slice(0, -2)) * 1fr } else { c.width * 1pt }),
      column-gutter: space(b.gap),
      align: if b.at("align", default: "top") == "bottom" { bottom } else { top },
      ..b.columns.map(c => join-blocks(c.blocks.map(render-block), space(6))),
    )
  }
}

#join-blocks(design.blocks.map(render-block), 0pt)
