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
// Every family's text box is Inter's: ascender to descender, 1.21 em, as
// a CSS line box is — rows get the height a reader expects, and an input
// laid over a field is the height of the text under it. A family with a
// taller box (Source Sans 3's is 1.42 em) is centred in Inter's, as CSS
// centres a font in its line-height; otherwise a font pairing would make
// every line taller and could add a page. Ascender and descender (hhea,
// em) of each bundled family: a family added to FONT_FAMILIES is added here
// (render.test.ts sets LS-001 in every pairing on Inter's page count).
#let frame-metrics = (
  "Inter": (0.96875, 0.2412109375),
  "Noto Sans": (1.069, 0.293),
  "IBM Plex Sans": (1.025, 0.275),
  "Source Serif 4": (1.036, 0.335),
  "Source Sans 3": (1.024, 0.4),
  "Playfair Display": (1.082, 0.251),
)
#let frame-of(family) = {
  let (asc, desc) = frame-metrics.at(family, default: frame-metrics.at("Inter"))
  let (inter-asc, inter-desc) = frame-metrics.at("Inter")
  let excess = (asc + desc - inter-asc - inter-desc) / 2
  (top-edge: (asc - excess) * 1em, bottom-edge: -(desc - excess) * 1em)
}
#set text(
  font: fonts("body"),
  size: size-of("body"),
  fill: color-of("ink"),
  lang: data.lang,
  ..frame-of(th.font.body),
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
    ..frame-of(s.font.at(0)),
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

// A column's width, pt; the item column takes what is left.
#let column-width(key) = {
  if key == "qty" { 56 } else if key == "unit" { 56 } else if key == "unitPrice" { 86 } else if key == "tax" { 56 } else if key == "amount" { 91 } else { 76 }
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
// "Add line" there, which a table with no line has no row to place by. It
// sits in the table's own block: a block of its own would add the space
// between blocks while editing only, and the Page view would then break
// pages where the PDF does not (DS4: Minimal's footer went to page 3).
#let items-end(width) = if editing { context {
  let p = here().position()
  [#metadata((
    id: "items.end", page: p.page, x: p.x.pt(), y: p.y.pt(), w: width.pt(), textW: 0pt.pt(), h: 0pt.pt(),
    size: size-of("body").pt(), weight: 400, font: "Inter", color: "#000000", caps: false, align: repr(left), empty: false,
  ))<field>]
} }

#let items-block(b, lines, colinfo, show-tax) = {
  // `custom:*` stands for every custom column the document prints, in order.
  let keys = b.columns.map(k => if k == "custom:*" { data.customColumns } else { (k,) }).flatten()
  let keys = keys.filter(k => k in colinfo and (k != "tax" or show-tax))
  let banded = b.rows == "banded"
  let header-fill = if b.header == "shaded" { color-of("fill") } else if b.header == "accent" { color-of("accent") } else { none }
  // Filled rows and headers are inset at the table's edges, so text never touches the fill's edge.
  let edged = banded or header-fill != none
  let aligns = keys.map(k => if colinfo.at(k).align == "right" { right } else { left })
  // On the accent the labels print white: contrast.ts holds such an accent to 4.5:1 against white.
  let header-style = if b.header == "accent" { micro-style + (fill: white) } else { micro-style }
  let fill-at(x, y) = if y == 0 { header-fill } else if banded and calc.even(y) { color-of("fill") } else { none }
  layout(avail => {
    // The item column keeps at least a third of the table: past that, the
    // other columns narrow together, however many custom columns are added.
    let fixed = keys.filter(k => k != "item").map(column-width).sum(default: 0)
    let room = avail.width.pt() * 2 / 3
    let scale = if fixed > room { room / fixed } else { 1 }
    let pad(i) = 16pt * calc.min(1, scale * 1.25) + if i == keys.len() - 1 and edged { 6pt } else { 0pt }
    // …but never narrower than its values' longest word, or a long amount
    // (rupiah, dong) prints over its neighbour: text wraps at its spaces, a
    // number cannot. One measure a column, whatever the number of lines.
    // (Headings are not counted: with a dozen columns, their words alone
    // would leave the item column nothing.)
    let longest(texts) = texts.map(t => t.split(" ")).flatten().fold("", (a, w) => if w.len() > a.len() { w } else { a })
    let need(k, i) = measure(styled(resolve(none), longest(lines.map(l => l.cells.at(k, default: (text: "")).text)))).width + pad(i)
    let widths = keys.enumerate().map(((i, k)) => if k == "item" { 1fr } else { calc.max(column-width(k) * scale * 1pt, need(k, i)) })
    table(
      columns: widths,
      // Gaps are left padding, not column-gutter: a gutter would break the rules.
      inset: (x, y) => (
        left: if x == 0 and not edged { 0pt } else if x == 0 { 6pt } else { 16pt * calc.min(1, scale * 1.25) },
        right: if x == keys.len() - 1 and edged { 6pt } else { 0pt },
        y: 7pt,
      ),
      fill: fill-at,
      stroke: (x, y) => {
        // A filled cell is stroked in its own colour, or a viewer rounding
        // the cells' edges apart shows a hairline seam between them.
        let f = fill-at(x, y)
        let own = if f != none { 0.5pt + f } else { none }
        if banded { own } else if y == 0 and f != none { (left: own, right: own, top: own, bottom: hair) } else {
          (bottom: hair, top: if y == 0 { hair })
        }
      },
      align: (x, y) => aligns.at(x),
      table.header(..keys.map(k => styled(header-style, colinfo.at(k).label))),
      ..lines.map(line => item-cells(line, keys, b.descriptions, colinfo)).flatten(),
    )
    items-end(avail.width)
  })
}

// Rows of label and amount; the amount to pay set large — under an
// accent rule, or on a shaded or accent band — and what was paid, muted.
#let totals-block(b) = {
  // With a band, every row is inset as the band's text is, so the figures
  // stay in one column; the gutter narrows to keep the box's width.
  let banded = b.due != "none"
  let gutter = if banded { 16pt } else { 28pt }
  let edge = if banded { 6pt } else { 0pt }
  let cells = ()
  for r in data.totals {
    let strong = r.at("strong", default: false)
    let muted = r.at("muted", default: false)
    let band = strong and b.due != "none"
    let fill = if muted { color-of("muted") } else if strong and b.due == "accent" { white } else if strong { color-of("accent") } else { color-of("ink") }
    let size = if strong { size-of("total") } else { size-of("body") }
    let weight = if strong { 700 } else { 400 }
    let label = text(size: size, weight: weight, fill: fill, r.label)
    let amount = text(size: size, weight: weight, fill: fill, r.amount)
    if strong and not band {
      // The accent's: it marks the amount due with the figure (a starter's accent is its ink).
      cells.push(grid.hline(stroke: 1pt + color-of("accent")))
    }
    let pad = if strong { 6pt } else { 3pt }
    if band {
      // One cell across the row, so the band is one shape with the theme's
      // corners — exactly as tall as the row under a rule, so a band never
      // moves a page break.
      let shade = if b.due == "accent" { color-of("accent") } else { color-of("fill") }
      cells.push(grid.cell(colspan: 2, inset: 0pt, block(
        width: 100%,
        fill: shade,
        radius: th.radius * 1pt,
        inset: (x: edge, y: pad),
        grid(columns: (1fr, auto), column-gutter: gutter, align: (left + bottom, right + bottom), label, amount),
      )))
    } else {
      cells.push(grid.cell(inset: (left: edge, y: pad), label))
      cells.push(grid.cell(inset: (right: edge, y: pad), amount))
    }
  }
  let body = box(
    width: b.width * 1pt,
    grid(columns: (1fr, auto), column-gutter: gutter, align: (left + bottom, right + bottom), ..cells),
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

// Blocks one after another, `gap` apart.
// An image or a QR, reporting where it landed (`<placed>`: page, top-left
// of its column and its size, pt) — as `field` does for text.
#let placed(info, body) = layout(avail => context {
  let p = here().position()
  let m = measure(body, width: avail.width)
  [#metadata(info + (page: p.page, x: p.x.pt(), y: p.y.pt(), w: m.width.pt(), h: m.height.pt()))<placed>]
  body
})

// The place of an image or a QR that cannot print yet (edit mode only):
// dashed, with what goes there.
#let image-outline(w, h, words) = box(
  width: w,
  height: h,
  stroke: (paint: color-of("muted").transparentize(40%), thickness: 0.75pt, dash: "dashed"),
  radius: 2pt,
  inset: 6pt,
  align(center + horizon, text(size: size-of("micro"), fill: color-of("muted"), hyphenate: true, words)),
)

// A payment QR (the view draws it: `qrSvg`), its side quiet zone included,
// never wider than its column; under it, the transfer QR's caption or the
// payment link — its field, edited where it prints.
#let qr-block(b) = {
  let q = data.qr.at(b.payload, default: none)
  let link = if b.payload == "link" { data.paymentLink } else { none }
  if q == none and link == none { return }
  let a = align-of(b.at("align", default: "left"))
  layout(avail => {
    let side = calc.min(b.size * 1pt, avail.width)
    let under = if b.payload == "transfer" {
      if b.caption and q != none and "svg" in q { text(size: size-of("micro"), fill: color-of("muted"), data.label.scanToPay) }
    } else if link != none {
      field(link, align: a, style: (size: "micro", color: "muted"))
    }
    let code = if q == none { none } else if "svg" in q {
      image(bytes(q.svg), format: "svg", width: side)
    } else if editing {
      image-outline(side, side, q.missing)
    } else {
      hide(image-outline(side, side, q.missing))
    }
    let drawn = if q == none { "none" } else if "svg" in q { "qr" } else if editing { "outline" } else { "room" }
    placed((kind: "qr", key: b.payload, drawn: drawn), align(a, block(width: calc.min(calc.max(side, 120pt), avail.width), {
      if code != none { align(a, code) }
      if under != none {
        v(4pt, weak: true)
        align(a, under)
      }
    })))
  })
}

#let join-blocks(rendered, gap) = rendered.filter(c => c != none).join(v(gap, weak: true))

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
    // The business's logo or signature, or the design's picture; never
    // wider than its column. Missing — a business with no logo yet — it
    // takes no room, on the page or in the PDF: a starter with a logo block
    // must not leave a gap at the head of every logo-less invoice (DS4).
    // The Layout panel's chooser says it is missing and offers to add it.
    let key = if b.source == "picture" { b.at("asset", default: "") } else { b.source }
    let path = data.images.at(key, default: none)
    let a = align-of(b.at("align", default: "left"))
    layout(avail => {
      let w = calc.min(b.width * 1pt, avail.width)
      if path != none {
        placed((kind: "image", key: key, drawn: "image"), align(a, image(path, width: w)))
      }
    })
  } else if k == "qr" {
    qr-block(b)
  }
}

#let shown(xs) = xs.filter(x => not x.at("hidden", default: false))

// A section: room above (weak, so a page never starts with it), then its
// columns side by side — under a divider, on the shading, kept on one page,
// as the design says.
#let render-section(s) = {
  let width(w) = if type(w) == str { float(w.slice(0, -2)) * 1fr } else { w * 1pt }
  let column(c) = join-blocks(shown(c.blocks).map(render-block), space(s.stack))
  let body = if s.columns.len() == 1 { column(s.columns.at(0)) } else {
    grid(
      columns: s.columns.map(c => width(c.width)),
      column-gutter: space(s.gap),
      align: if s.align == "bottom" { bottom } else { top },
      ..s.columns.map(column),
    )
  }
  let pad = s.padding * 1pt
  v(space(s.space), weak: true)
  if s.push { v(1fr) }
  block(
    width: 100%,
    breakable: not s.keepTogether,
    fill: if s.shaded { color-of("fill") } else { none },
    radius: if s.shaded { th.radius * 1pt } else { 0pt },
    inset: if s.shaded { pad } else { (top: if s.divider != "none" { pad } else { 0pt }) },
    stroke: if s.divider == "rule" { (top: hair) } else if s.divider == "accent" { (top: 1pt + color-of("accent")) } else { none },
    body,
  )
}

#for s in shown(design.sections) { render-section(s) }
