# Spike: Typst as the one rendering engine

**Question.** Can Typst lay out the invoice for both the on-screen pages and the
PDF — fast enough to re-render on every keystroke, with exact page breaks, real
PDF/A output and correct shaping — so the app stops keeping two renderers in
step (HTML in the editor, react-pdf in the export)?

**Verdict: go.** Typst is about 10× faster than react-pdf at every size we
measured, paginates exactly, reports where every field landed, and produces
PDF/A-3b that veraPDF accepts. Four things must be engineered around; none is a
reason to stop (see *Conditions*).

Measured 2026-10-25 on the owner's Apple Silicon Mac, Chromium in the Claude
desktop app's browser pane, typst.ts 0.7.0 (Typst 0.14), Node 22. **One
machine**: calibrate on the reference machines in `PLAN.md` before treating any
number as a budget.

## What was built

| File | Role |
|---|---|
| `src/invoice.typ` | LS-001's classic layout (header/A … footer/A) in Typst, same tokens as `packages/templates/src/tokens.ts`. Layout only. |
| `src/view.ts` | Invoice → display-ready JSON: every string formatted by `@invoice-maker/core`, every editable value tagged with a field id. User text arrives as JSON strings, so it is never parsed as Typst markup. |
| `src/fixture.ts` | LS-001 (26 lines, discount, paid, two annexes, citations) plus one French/Arabic line. |
| `src/typst.worker.ts` | Compiler + renderer in a worker, kept warm. Three modes: `full`, `incremental`, `patch`. |
| `src/main.ts` | SVG pages, an input laid over each field from the boxes Typst reports, live re-render per keystroke, timings, a 40-edit benchmark. |
| `node/spike.test.ts` | The native compiler (what an Electron utility process would run): timings, PDF and PDF/A-3b with an attached XML. |

```bash
pnpm --filter @invoice-maker/spike-typst dev        # http://localhost:5180 (?cold = first visit)
pnpm --filter @invoice-maker/spike-typst bench:node # native timings + PDFs → .artifacts/
docker run --rm -v "$PWD/spikes/typst/.artifacts:/data" verapdf/cli --flavour 3b /data/ls-001-pdfa3b.pdf
```

The browser half loads an Arabic font from `/System/Library/Fonts` and the Node
half reads it from there: **macOS only**, and that font is never shipped.

## Results

### Edit → compiled document, same invoices react-pdf was timed on

| Lines (pages) | react-pdf (Node) | Typst native (Node) | Typst WASM, incremental (worker) |
|---|---|---|---|
| 26 (2) | 102 ms | 6.8 ms + 3.5 ms SVG | 1.1 ms compile, 1.9 ms worker total |
| 100 (5) | 314 ms | 21 ms + 8 ms | 2.6 ms, 4.2 ms |
| 300 (12–13) | ~990 ms | 63 ms + 20 ms | 6.9 ms, 11.7 ms |

"Worker total" is compile + load into the renderer + SVG + field query.

### Edit → pixels on screen (40 sequential edits, median / p95)

| Mode | 27 lines | 101 lines | 301 lines |
|---|---|---|---|
| `full` — recompile, replace whole SVG | 46.7 / 82.9 ms | — | — |
| `incremental` — delta compile, replace whole SVG | 45.3 / 92.8 ms | 142 / 263 ms | 587 / 808 ms |
| **`patch`** — delta compile, SVG diff patched in place | **16.4 / 28.7 ms**, 0 long tasks | **33.3 / 110 ms** | 159 / 313 ms |

Replacing the whole SVG costs more than Typst does. Patching it is the step
that matters. At 300 lines the worker still takes 11.7 ms and the DOM patch
1.5 ms; the rest is the browser restyling one 32,856-node SVG.

### The other checks

| Check | Result |
|---|---|
| Pagination | LS-001 = 2 pages, the same count react-pdf exports. Table header repeats; rows never split. |
| Field boxes | 100 fields with page, position, size, type size and weight; query 0.5–3.7 ms. Inputs laid over them align with the printed text (screenshots in the session). |
| Live editing | Typing a long title wrapped it to three lines; rows below reflowed on every keystroke. |
| PDF (browser) | 76 KB; 64 ms first export, 4–8 ms after. |
| PDF/A-3b (native) | **veraPDF 1.30.3: PASS.** Control (plain PDF): FAIL. `factur-x.xml` embedded with `AFRelationship /Alternative`. 83 KB, 91 ms. |
| PDF/A (WASM) | **Not available.** The code is in the binary, but typst.ts 0.7.0 and 0.8.0-rc3 expose no option to select a PDF standard. The native compiler's `pdf(doc, { pdfStandard })` does. |
| Shaping | French (Œ, « », ç) correct. Arabic joined, right-to-left, Arabic-Indic digits, mixed into an English line. Characters no loaded font has (U+FB01 ﬁ) print as tofu. |
| Cold start, cached | Worker ready 140–180 ms; first pixels 420–475 ms (first compile ~210 ms). |
| Cold start, first visit | WASM compile is lazy: 27 MB compiles in 25 ms. The cost is the download — compiler 28.3 MB raw, **7.1 MB brotli** (10.7 MB gzip); renderer 0.97 MB raw, 0.27 MB brotli. ≈1.2 s at 50 Mbps, ≈5.7 s at 10 Mbps, once. Desktop: local file. |
| Memory | Worker WASM linear memory 26 MB after first render → 44 → 47 → 48 MB over 120 edits: rising more slowly each run (caches filling), not yet shown to plateau. |

## Conditions — what the real engine must do

1. **Patch, don't replace, and window the view.** Use `renderSvgDiff` +
   `patchRoot`, with **every** render in the session going through
   `renderSvgDiff` (starting from `renderSvg` silently dropped glyphs first used
   in a later edit — "rig" printed "ri"), and load typst.ts's base stylesheet
   (`src/typst-base.css`): diffs omit it, and without it the selection layer
   prints over the glyphs. Then render per page with a viewport `window`, so
   off-screen pages cost nothing — the fix for the 300-line case.
2. **PDF/A on the web needs a typst.ts change.** Desktop has it today through
   the native compiler. For the web, add a `pdfStandard` option to the WASM
   build (the standards code is already compiled in) — upstream it, or carry a
   fork; Apache-2.0 allows either. Full **Factur-X** also needs the Factur-X
   XMP extension schema in the metadata, which Typst does not write: a
   post-processing step, then a Factur-X validator, not just veraPDF.
3. **Fonts are an asset, not an accident.** Ship fallback fonts with broad
   coverage (Noto Sans, Noto Sans Arabic, CJK on demand), treat Typst's
   missing-glyph warnings as a user-facing error, never a silent tofu.
4. **Bound memory over a session.** A 1,000-edit soak test, and a cache
   eviction policy (the native compiler has `evictCache(maxAge)`; on WASM,
   `reset()` between documents).

Smaller notes: `retrievePagesInfo()` reported every page offset as 0 — read
offsets from the SVG's page groups. `TypstWorld.query` returns parsed JSON; a
query needs its own snapshot compiled first (memoised, sub-millisecond).
`renderToSvg` does not patch — it replaces. The editing control needs exact
line metrics (the spike's textarea clips its first line by a few pixels).

## Risks that remain

- **typst.ts is largely one maintainer's project**, though it backs tinymist,
  the main Typst language server. Mitigation: everything Typst-specific stays
  behind the render module's interface; pin versions; be ready to fork.
- **Typst's text shaping is not the browser's.** The input laid over a field
  measures text differently from the page underneath while it is being typed
  into. Invisible at this spike's sizes; watch it with large type and
  justified text.
- **Rich text inside a field** (bold in a description) was not tried.
