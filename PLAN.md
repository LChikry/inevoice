# Invoice Maker — Implementation Plan

A local-first, one-page invoice platform. Web app first, Electron later. No server, no external services.

---

## 1. Locked decisions (from design interview, 2026-07-23)

| Area | Decision |
|---|---|
| PDF engine | `@react-pdf/renderer` generates the invoice as vector PDF in-browser; `pdf-lib` appends uploaded attachment PDFs and stamps annex banners. One merged A4 file. |
| Storage | IndexedDB via Dexie, hidden behind a `StorageAdapter` interface so Electron can later swap in SQLite/files. |
| Stack | pnpm workspaces + Vite + React + TypeScript. |
| Templates | Slot system: page = fixed vertical stack of named slots (Header, Parties, Items, Totals, Footer). Each slot has swappable variants; a "template" is a saved combination of variant choices. Every variant has an HTML (editor) and a PDF (`@react-pdf`) implementation sharing design tokens. |
| Numbering | Counter keyed by acronym, e.g. `MMC-001`, `MMC-002`; acronym derived from BILL TO name (initials of words; single word → first 3 letters), 3-digit padded. Always manually editable — auto value is a suggestion. Next number = max existing for that acronym + 1, computed from stored invoices (never a stored counter). Acronyms are unique across clients: on derivation collision the suggestion auto-disambiguates with a numeric suffix (`MMC2`, `MMC3`, …), still user-editable — so per-acronym and per-client sequences coincide. |
| Clients | First-class records ("clients as groups"): client list → client's invoices → create new / edit existing. Client stores contact details + acronym. Invoices may also exist without a client (`clientId` unset): created from a global "New invoice" button, they appear under an **Unregistered** group on Home and get no prefill. The editor's BILL TO block has a client picker to link one mid-edit (sets `clientId`, prefills, moves it under that client). |
| Overflow | Auto-paginate. Editor renders additional A4 pages as content grows; `@react-pdf` wraps tables natively. Totals/footer sit on the last invoice page. |
| Citations | Attachments are lettered annexes (Annex A, B, …). Many-to-many: an item can cite several annexes, an annex can be cited by several items. Rendered as superscript `[A]` after the item title. |
| Annex labeling | pdf-lib stamps a slim banner on the first page of each appended PDF: "Annex A — <title>". Invoice footer gets a one-line annex index. |
| Backups | JSON (single invoice) and JSONL (all invoices) embed attachment PDFs as base64 with annex letter + title. Import fully restores state on any machine. |
| Currency | Full ISO 4217 searchable dropdown, USD/MAD/EUR pinned. Formatting via `Intl.NumberFormat`, English digit grouping. One currency per invoice. |
| Totals block | Subtotal, [Discount], [Tax], **Balance Due** (big, bold), [Paid]. Discount (percent or fixed) and Paid render **only when set**. When every row's tax is 0%, both the items-table Tax % column and the totals Tax line are hidden (a "+ tax" affordance / typing a rate brings them back). Balance Due = Total − Paid. |
| Dates | Spelled month, international order: `17 April 2026`. |
| Terms | Picker (Due on receipt / Net 15 / Net 30 / Net 45 / custom text). Picking Net-N sets Due Date = Issue + N days; both stay independently editable. |
| Language | Per-invoice EN/FR toggle translating fixed labels only (Invoice/Facture, Bill To, Subtotal, Annex/Pièce jointe…). Dates localize month names with the invoice language (`17 April 2026` / `17 avril 2026`) via `Intl.DateTimeFormat`; number grouping stays English-style. App UI stays English. |
| Saving | Autosave (debounced) to IndexedDB on every change. Invoice status chip: draft/final. **Final = soft lock**: editor turns read-only with a "Final — unlock to edit" affordance that flips back to draft; export available in both states. |
| Sender profile | Settings stores FROM details + footer payment/bank info; pre-fills every new invoice, editable per invoice. |

Decisions made by the implementer (uncontroversial defaults):
- Per-item tax defaults to 0%; typed as percentage per row. Invoice Tax total = Σ(row amount × row tax%).
- Export dialog offers: **merged PDF** (default), **invoice-only PDF + separate annex bundle PDF**, **JSON**, and (from the client/list views) **JSONL all**.
- Attachment previews in the editor use `pdfjs-dist` first-page thumbnails in an annex side panel; full pages are not simulated in the editor.
- Money math uses **dinero.js v2** (`dinero.js@^2.0.2` — now stable on npm, alpha risk resolved): immutable integer arithmetic, per-currency minor-unit exponents (JPY=0, BHD=3, …), and `allocate()` for prorating discounts across lines without rounding drift. `@dinero.js/currencies` is **not** used (still alpha-only): `core` ships its own full ISO 4217 table (code, display name, exponent) — needed for the currency dropdown anyway — and builds Dinero currency objects from it. Persistence stays library-agnostic: DB and JSON store plain integer minor units; `packages/core` hydrates them into Dinero objects for calculation.
- JSON schema carries a `schemaVersion` field from day 1; importers migrate forward.

Interview round 2 (2026-07-23, resolved with user):
- **Template snapshot**: every slot variant has a stable `VariantId` (`header/A`, `parties/B`, …). The invoice stores its own `slots: Record<SlotName, VariantId>` snapshot; a Template is just a named preset of variant references **copied** onto the invoice when applied. Editing/deleting a preset never changes existing invoices.
- **Reference images**: user will add `good_top_layout_and_design.png`, `nice_footer_with_payment_info.png`, `good_footer.jpeg` under `reference/` before M3; M8's visual pass checks against them.
- **Git**: repo initialized at M0; one commit per milestone when its acceptance check passes (PLAN.md update is the first commit). Local only, no remote.

---

## 2. Monorepo layout

```
invoice-maker/
├─ pnpm-workspace.yaml
├─ apps/
│  └─ web/                 # Vite + React SPA (future: apps/desktop for Electron)
├─ packages/
│  ├─ core/                # Domain model, calculations, numbering, serialization, i18n labels. Zero React.
│  ├─ templates/           # Slot/variant components: html/ and pdf/ implementations + shared tokens.ts
│  ├─ storage/             # StorageAdapter interface + Dexie implementation
│  └─ pdf/                 # Export pipeline: react-pdf render → pdf-lib merge/stamp
```

Rules:
- `core` imports nothing from React/DOM — it must run unchanged in Electron main or a worker.
- `apps/web` never touches Dexie directly; only through `storage`'s interface.
- `templates/html` and `templates/pdf` variants are kept visually in sync via `tokens.ts` (spacing, font sizes, colors) and per-variant visual snapshot tests.

## 3. Data model (packages/core)

```ts
type Money = number; // integer minor units (scale = the invoice currency's ISO exponent); hydrated into Dinero objects for math

interface Party { name?; email?; phone?; address?; website?: string }   // all optional lines

interface Client extends Party { id: string; acronym: string; createdAt: string }

interface LineItem {
  id: string;
  title: string;          // full color
  description?: string;   // grayed out
  qty: number;
  unitPrice: Money;
  taxPct: number;         // 0–100
  annexRefs: string[];    // Attachment ids (many-to-many)
}

interface Attachment {
  id: string;
  letter: string;         // 'A', 'B', ... assigned by order, reassigned on delete
  title: string;          // user label shown in banner + index
  fileName: string;
  data: Blob;             // PDF bytes (base64 in JSON export)
}

interface Invoice {
  schemaVersion: 1;
  id: string;
  clientId?: string;
  status: 'draft' | 'final';
  language: 'en' | 'fr';
  currency: string;               // ISO 4217
  number?: string;                // editable; auto-suggested
  issueDate?: string;             // ISO date
  dueDate?: string;
  terms?: { preset?: 'receipt'|'net15'|'net30'|'net45'; text?: string };
  from: Party;                    // prefilled from profile
  billTo: Party;                  // prefilled from client
  items: LineItem[];
  discount?: { kind: 'pct'|'fixed'; value: number };
  paid?: Money;
  footer: { note?: string; bank?: { accountName?; bankName?; iban?; rib?; swift?; accountNumber?: string }; extra?: string };
  slots: Record<SlotName, VariantId>; // the invoice's own snapshot; presets copy into this
  attachments: Attachment[];
  createdAt: string; updatedAt: string;
}

interface Profile { from: Party; footer: Invoice['footer'] }
interface Template { id: string; name: string; slots: Record<SlotName, VariantId> } // preset only; applying copies slots onto the invoice
```

Calculations (pure functions over Dinero objects, unit-tested):
```
lineAmount   = qty × unitPrice                           // shown in Amount column, tax-exclusive
subtotal     = Σ lineAmount
discountAmt  = pct ? subtotal × pct : fixed              // only if discount set
taxAmt       = Σ ((lineAmount − proratedDiscount) × taxPct)
                 // proration via dinero allocate(), so rounded parts sum exactly
total        = subtotal − discountAmt + taxAmt
balanceDue   = total − (paid ?? 0)
```
Unit tests must cover a 0-decimal (JPY) and a 3-decimal (BHD) currency in addition to USD/MAD/EUR.

## 4. Template slot system (packages/templates)

Slots (fixed vertical order): `header`, `parties`, `items`, `totals`, `footer`.

V1 variants (each exists as HTML editor component + react-pdf component):
- **header/A** — "Invoice" word top-left; details block top-right (Number, Issue Date, Due Date, Terms — each own line, hidden when empty). *(the spec's default)*
- **header/B** — sender identity top-left, "Invoice" + number stacked top-right (per `good_top_layout_and_design.png`).
- **parties/A** — BILL TO left, FROM right (spec default).
- **parties/B** — FROM / BILL TO / dates in three columns.
- **items/A** — table: Item (title + gray description), QTY, Unit Price, Tax %, Amount; superscript annex citations after titles.
- **totals/A** — right-aligned block: Subtotal, [Discount], Tax, **Balance Due**, [Paid].
- **footer/A** — left-aligned payment block: label column + bank fields, thank-you line, annex index (per `nice_footer_with_payment_info.png` / `good_footer.jpeg`).

Aesthetic (from reference images): black on white, thin hairline rules, uppercase letter-spaced micro-labels, generous whitespace, Inter/Helvetica-class type. Design tokens in `tokens.ts` consumed by both render paths.

## 5. PDF pipeline (packages/pdf)

1. Resolve template → react-pdf document (A4) → `pdf()` → invoice bytes.
2. `pdf-lib`: load invoice bytes; for each attachment in letter order, copy its pages, stamp banner "Annex X — title" on its first page (white band + hairline, top of page).
3. Output per export choice: merged file `INV <number>.pdf`, or invoice + `INV <number> — annexes.pdf`.
4. Runs in the browser; heavy work in a Web Worker to keep the editor responsive.

## 6. Views (apps/web)

- **Home / Clients**: client cards + an **Unregistered** group (invoices with no `clientId`) + "All invoices" list; create client; per-client invoice list with statuses; new-invoice button per client (pre-fills BILL TO + suggested number) and a global one (blank, unregistered).
- **Editor**: the A4 page(s), centered on a neutral canvas — everything edited inline on the paper:
  - Click-to-type fields with ghost placeholders; empty optional fields render nothing in the PDF.
  - Localized `+` affordances: "+ item" row under the table, "+ discount / + tax / + paid" inside totals, "+ field" in party blocks, "+ annex" in a right-side panel.
  - BILL TO block: client picker to link an existing client (sets `clientId` + prefills); otherwise free-typed → invoice lands in the Unregistered group.
  - Annex panel: upload PDFs, pdf.js thumbnails, retitle, reorder (letters reassigned); per-item citation picker (multi-select).
  - Page-break preview: measured heights draw page boundaries; content flows to page 2+ like the real PDF.
  - Top bar: template switcher (slot variant picker + saved presets), currency, EN/FR, status chip, Export menu.
- **Settings**: sender profile (FROM + bank footer), default currency/language/terms.
- Import: drop a JSON/JSONL anywhere or via Home button; collision on invoice id → duplicate-with-new-id prompt.

## 7. Milestones

Each milestone ends runnable (`pnpm dev`) with its acceptance checks passing.

- **M0 — Scaffold**: pnpm workspace, Vite React app, packages wired, tokens, CI-less test runner (vitest). ✔ app boots.
- **M1 — Core domain**: models, calculations, numbering/acronym, serialization + `schemaVersion`, i18n label tables. ✔ unit tests for money math, numbering, terms→due-date.
- **M2 — Storage**: StorageAdapter + Dexie impl (invoices, clients, profile, templates); autosave debounce util. ✔ CRUD tests against fake + real adapter.
- **M3 — Editor v1 (single page)**: A4 canvas, header/A + parties/A + items/A + totals/A + footer/A HTML variants, inline editing, `+` affordances, currency & date formatting, autosave. ✔ create/edit a full invoice that survives reload.
- **M4 — PDF export**: react-pdf variants for the five slots, worker pipeline, A4 download. ✔ pixel-sane PDF matching the editor for the sample invoice.
- **M5 — Attachments & citations**: annex panel, thumbnails, letters, per-item citation picker, pdf-lib merge + banner stamping + footer annex index, merged/separate export options. ✔ exported PDF has labeled annex pages; citations match letters.
- **M6 — Clients & navigation**: Home, client CRUD, per-client invoice lists, per-client numbering suggestions, settings/profile prefill. ✔ two clients get independent sequences.
- **M7 — Import/export JSON**: single JSON (base64 attachments), JSONL bulk, import with restore + collision handling. ✔ export → wipe DB → import → identical state.
- **M8 — Templates & polish**: header/B, parties/B variants, template presets (save/apply), EN/FR toggle end-to-end, auto-pagination in editor, empty-state/overflow polish, final visual pass against reference images.

V2 / explicitly deferred: Electron app (`apps/desktop`), freeform layout builder, more slot variants, non-PDF attachments (images), invoice email/sending, gapless legal numbering audit.

## 8. Risks to watch

- **HTML ↔ react-pdf drift**: the two render paths of each variant must match. Mitigate: shared tokens, one sample-invoice visual snapshot per variant per path, reviewed side by side.
- **Editor pagination fidelity**: measuring DOM heights to predict react-pdf page breaks is approximate. Accept small drift; the PDF is the source of truth, editor boundaries are a preview.
- **Large attachments**: base64 JSON exports grow ~33%; warn above ~25 MB total.
- **react-pdf font licensing**: bundle an open font (e.g. Inter) rather than relying on Helvetica availability.
