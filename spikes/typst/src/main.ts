import { currencyInfo, type Invoice, type LineItem, type Party } from "@invoice-maker/core";
import { patchRoot } from "@myriaddreamin/typst.ts/dist/esm/render/svg/patch.mjs";
import inter400 from "../../../packages/templates/assets/fonts/Inter-400.ttf?url";
import inter500 from "../../../packages/templates/assets/fonts/Inter-500.ttf?url";
import inter600 from "../../../packages/templates/assets/fonts/Inter-600.ttf?url";
import inter700 from "../../../packages/templates/assets/fonts/Inter-700.ttf?url";
import { lodzInvoice } from "./fixture";
import type { FieldBox, FromWorker, Mode, RenderTimings, ToWorker } from "./protocol";
import "./typst-base.css";
import { invoiceView } from "./view";

/**
 * The spike's page: renders the invoice through Typst in a worker, shows the
 * real pages as SVG, and lays an input over each editable field using the
 * boxes the document reports. Typing re-renders the page underneath on every
 * keystroke. Every step from edit to pixels is timed.
 */

// ── setup ───────────────────────────────────────────────────────────────────

/** Dev-only: an Arabic system font read off disk for the shaping check. Not shipped. */
const ARABIC = "/@fs/System/Library/Fonts/SFArabic.ttf";
const FONTS = { inter400, inter500, inter600, inter700, arabic: ARABIC };

/** CSS px per pt — the sheet is shown at 100 % (96 dpi). */
const SCALE = 96 / 72;

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const pagesEl = $("#pages");
const overlay = $("#overlay");
const metricsEl = $("#metrics");
const statusEl = $("#status");
const now = () => performance.now();

let invoice: Invoice = lodzInvoice({ shapingLine: true });
let mode: Mode = "patch";
const base26 = invoice.items;

/**
 * `?cold` in the URL: the worker loads its WASM under a fresh URL, so neither
 * the HTTP cache nor the browser's compiled-code cache can help — a first visit.
 */
const firstVisit = new URLSearchParams(location.search).has("cold");

const worker = new Worker(new URL("./typst.worker.ts", import.meta.url), { type: "module" });
const send = (msg: ToWorker) => worker.postMessage(msg);

// ── the render loop: latest-only, one in flight ─────────────────────────────

interface Painted {
  timings: RenderTimings;
  apply: number;
  editToPaint: number;
  svgKB: number;
  pages: number;
}

let seq = 0;
let inFlight: number | undefined;
let dirty = false;
/** When the oldest edit not yet sent happened: latency includes waiting. */
let oldestUnsent: number | undefined;
const editTime = new Map<number, number>();
const waiters = new Map<number, (p: Painted) => void>();
let lastFields: FieldBox[] = [];
let last: Painted | undefined;

function requestRender(editedAt = now()): number {
  oldestUnsent ??= editedAt;
  if (inFlight !== undefined) {
    dirty = true;
    return seq + 1;
  }
  const s = ++seq;
  inFlight = s;
  editTime.set(s, oldestUnsent);
  oldestUnsent = undefined;
  send({ type: "render", seq: s, data: JSON.stringify(invoiceView(invoice)), mode });
  return s;
}

const paintChannel = new MessageChannel();
const afterPaintQueue: Array<() => void> = [];
paintChannel.port1.onmessage = () => afterPaintQueue.shift()?.();
function afterPaint(fn: () => void) {
  afterPaintQueue.push(fn);
  paintChannel.port2.postMessage(0);
}

function rendered(msg: Extract<FromWorker, { type: "rendered" }>) {
  const t = now();
  const pages = msg.pages;
  const current = pagesEl.querySelector("svg");
  if (msg.diff && current) {
    // Parse the diff off-document, then let typst.ts move what is new into the
    // live SVG; everything the diff only refers to stays where it is.
    const holder = document.createElement("div");
    holder.innerHTML = msg.svg;
    patchRoot(current, holder.firstElementChild as SVGElement);
  } else {
    pagesEl.innerHTML = msg.svg;
  }
  const svg = pagesEl.querySelector("svg");
  if (svg) {
    svg.style.width = `${(pages[0]?.width ?? 595.28) * SCALE}px`;
    svg.style.height = "auto";
  }
  lastFields = msg.fields;
  layoutOverlay();
  const apply = now() - t;
  const editedAt = editTime.get(msg.seq) ?? t;
  const svgKB = msg.svg.length / 1024;

  // Measured after the frame that shows it: rAF runs before paint, the task
  // queued from it runs after. A MessageChannel task rather than setTimeout:
  // browsers clamp timers in a background page to ~1 s, which would be
  // measuring the clamp.
  requestAnimationFrame(() =>
    afterPaint(() => {
      last = { timings: msg.timings, apply, editToPaint: now() - editedAt, svgKB, pages: pages.length };
      waiters.get(msg.seq)?.(last);
      waiters.delete(msg.seq);
      showMetrics();
    }),
  );

  inFlight = undefined;
  if (dirty) {
    dirty = false;
    requestRender(oldestUnsent);
  }
}

// ── fields: where they are, and what editing one means ──────────────────────

/**
 * Where each page starts in the SVG on screen, read from the page groups'
 * transforms — the displayed truth. (`retrievePagesInfo()` reported every
 * `pageOffset` as 0 here, which put page 2's fields on page 1.)
 */
function pageOffsets(): number[] {
  return [...pagesEl.querySelectorAll<SVGGElement>("svg > g.typst-page")].map((g) => {
    const m = /translate\(\s*[-\d.]+[ ,]+([-\d.]+)\s*\)/.exec(g.getAttribute("transform") ?? "");
    return m ? Number(m[1]) : 0;
  });
}
let offsets: number[] = [];

function fieldRect(f: FieldBox) {
  const top = (offsets[f.page - 1] ?? 0) + f.y;
  const right = f.align.includes("right");
  const width = right ? f.textW : Math.max(f.textW, 12);
  const left = right ? f.x + f.w - f.textW : f.x;
  return { left: left * SCALE, top: top * SCALE, width: width * SCALE, height: Math.max(f.h, f.size * 1.2) * SCALE };
}

/** One box per field id, kept across renders: an edit moves a few, not all. */
const boxes = new Map<string, HTMLDivElement>();

function layoutOverlay() {
  offsets = pageOffsets();
  const seen = new Set<string>();
  for (const f of lastFields) {
    seen.add(f.id);
    let el = boxes.get(f.id);
    if (!el) {
      el = document.createElement("div");
      el.className = "field-box";
      el.title = f.id;
      el.onclick = () => startEditing(f.id);
      boxes.set(f.id, el);
      overlay.append(el);
    }
    const r = fieldRect(f);
    const style = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    if (el.dataset.style !== style) {
      el.style.cssText = style;
      el.dataset.style = style;
    }
  }
  for (const [id, el] of boxes) {
    if (!seen.has(id)) {
      el.remove();
      boxes.delete(id);
    }
  }
  if (editing) placeEditor();
}

type PartyKey = keyof Party;
const money = () => currencyInfo(invoice.currency).exponent;

/** The raw value behind a field id, as the user edits it (not as it prints). */
function readField(id: string): string | undefined {
  const [head, a, b] = id.split(".");
  if (id === "number") return invoice.number ?? "";
  if (head === "from" || head === "billTo") return invoice[head][a as PartyKey] ?? "";
  if (head === "items") {
    const item = invoice.items.find((i) => i.id === a);
    if (!item) return undefined;
    if (b === "unitPrice") return (item.unitPrice / 10 ** money()).toFixed(money());
    if (b === "qty") return String(item.qty);
    return (item[b as "title" | "description"] as string | undefined) ?? "";
  }
  return undefined; // dates and terms are pickers, not text — out of the spike's scope
}

function writeField(id: string, text: string) {
  const [head, a, b] = id.split(".");
  const next: Invoice = structuredClone(invoice);
  if (id === "number") next.number = text;
  else if (head === "from" || head === "billTo") next[head][a as PartyKey] = text;
  else if (head === "items") {
    const item = next.items.find((i) => i.id === a) as LineItem | undefined;
    if (!item) return;
    if (b === "qty") item.qty = Math.max(0, Number.parseFloat(text) || 0);
    else if (b === "unitPrice")
      item.unitPrice = Math.round((Number.parseFloat(text.replace(/,/g, "")) || 0) * 10 ** money());
    else if (b === "title") item.title = text;
    else if (b === "description") item.description = text;
  }
  invoice = next;
}

let editing: { id: string; el: HTMLInputElement | HTMLTextAreaElement } | undefined;

function placeEditor() {
  if (!editing) return;
  const f = lastFields.find((x) => x.id === editing!.id);
  if (!f) return;
  const r = fieldRect(f);
  const right = f.align.includes("right");
  Object.assign(editing.el.style, {
    left: `${right ? r.left + r.width - Math.max(r.width, 60) : r.left}px`,
    top: `${r.top}px`,
    // Text wraps where the printed text wraps: at the field's column width.
    width: `${Math.max(r.width, right ? 60 : f.w * SCALE)}px`,
    height: `${r.height}px`,
    font: `${f.weight} ${f.size * SCALE}px Inter, "SF Arabic", sans-serif`,
    // Typst's line pitch here: Inter's cap height (0.73 em) plus 0.5 em leading.
    lineHeight: "1.23",
    textAlign: right ? "right" : "left",
  });
}

function startEditing(id: string) {
  const value = readField(id);
  if (value === undefined) return;
  editing?.el.remove();
  // Numbers are one short line; text is a textarea so it wraps as it prints.
  // Only descriptions and addresses take a new line on Enter.
  const numeric = id.endsWith(".qty") || id.endsWith(".unitPrice");
  const multiline = id.endsWith(".description") || id.endsWith(".address");
  const el = document.createElement(numeric ? "input" : "textarea");
  el.className = "field-editor";
  el.value = value;
  el.spellcheck = false;
  editing = { id, el };
  overlay.append(el);
  placeEditor();
  el.focus();
  el.select();
  el.oninput = () => {
    const t = now();
    writeField(id, el.value);
    requestRender(t);
  };
  el.onkeydown = (e) => {
    if (e.key === "Escape" || (e.key === "Enter" && !multiline)) {
      e.preventDefault();
      el.blur();
    }
  };
  el.onblur = () => {
    el.remove();
    if (editing?.el === el) editing = undefined;
  };
}

// ── measurements ────────────────────────────────────────────────────────────

const cold: Record<string, number> = {};
const benches: Array<{ name: string; rows: Painted[]; longTasks: number }> = [];
let memoryLine = "";

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  return { median: q(0.5), p95: q(0.95), max: s[s.length - 1]! };
}

const ms = (x: number) => `${x.toFixed(1)} ms`;

function showMetrics() {
  const coldRows = Object.entries(cold)
    .map(([k, v]) => `<tr><td>${k}</td><td>${ms(v)}</td></tr>`)
    .join("");
  const wasm = performance
    .getEntriesByType("resource")
    .filter((e) => e.name.includes(".wasm"))
    .map((e) => {
      const r = e as PerformanceResourceTiming;
      return `<tr><td>${r.name.split("/").pop()!.split("?")[0]}</td><td>${(r.decodedBodySize / 1048576).toFixed(1)} MB · ${ms(r.duration)}</td></tr>`;
    })
    .join("");
  const lastRows = last
    ? [
        ["Typst compile", last.timings.compile],
        ["load into renderer", last.timings.load],
        ["SVG, all pages", last.timings.svg],
        ["field query", last.timings.query],
        ["DOM apply (main thread)", last.apply],
        ["<b>edit → pixels</b>", last.editToPaint],
      ]
        .map(([k, v]) => `<tr><td>${k}</td><td>${ms(v as number)}</td></tr>`)
        .join("") +
      `<tr><td>worker WASM memory</td><td>${last.timings.wasmMB.toFixed(0)} MB</td></tr>` +
      `<tr><td>pages · SVG · delta</td><td>${last.pages} · ${last.svgKB.toFixed(0)} KB · ${(last.timings.artifactBytes / 1024).toFixed(0)} KB</td></tr>`
    : "";
  const benchRows = benches
    .map(({ name, rows, longTasks }) => {
      const e = stats(rows.map((r) => r.editToPaint));
      const c = stats(rows.map((r) => r.timings.compile));
      const w = stats(rows.map((r) => r.timings.compile + r.timings.load + r.timings.svg + r.timings.query));
      const mem = `${rows[0]!.timings.wasmMB.toFixed(0)}→${rows[rows.length - 1]!.timings.wasmMB.toFixed(0)} MB`;
      return `<tr><td>${name}</td><td>compile ${ms(c.median)} · worker ${ms(w.median)}<br><b>edit→pixels ${ms(e.median)}</b> (p95 ${ms(e.p95)}) · long tasks ${longTasks} · wasm ${mem}</td></tr>`;
    })
    .join("");
  metricsEl.innerHTML = `
    <h3>Cold start</h3><table>${coldRows}${wasm}</table>
    <h3>Last edit · ${mode} · ${invoice.items.length} lines</h3><table>${lastRows}</table>
    <h3>Runs (40 edits each)</h3><table>${benchRows || "<tr><td>none yet</td></tr>"}</table>
    <p class="lines">Lines:
      ${[26, 50, 100, 300].map((n) => `<button data-lines="${n}">${n}</button>`).join(" ")}
      · Mode: ${(["patch", "incremental", "full"] as const).map((m) => `<button data-mode="${m}">${m}</button>`).join(" ")}
      · <button id="mem">memory</button></p>
    <p>${memoryLine}</p>`;
  metricsEl.querySelectorAll<HTMLButtonElement>("[data-lines]").forEach((b) => {
    b.onclick = () => setLines(Number(b.dataset.lines));
  });
  metricsEl.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => {
    b.onclick = () => {
      mode = b.dataset.mode as Mode;
      requestRender();
    };
  });
  $("#mem").onclick = () => void measureMemory();
}

function setLines(n: number) {
  const shaping = base26[26]!;
  const items = Array.from({ length: n }, (_, i) => ({
    ...base26[i % 26]!,
    id: `item-${i}`,
    title: `Instrumentation run ${i + 1}`,
  }));
  invoice = { ...invoice, items: [...items, shaping] };
  requestRender();
}

function renderAndWait(editedAt: number): Promise<Painted> {
  return new Promise((resolve) => waiters.set(requestRender(editedAt), resolve));
}

async function bench() {
  let longTasks = 0;
  const po = new PerformanceObserver((list) => (longTasks += list.getEntries().length));
  po.observe({ type: "longtask", buffered: false });
  const rows: Painted[] = [];
  const target = invoice.items[5]!.id;
  for (let k = 0; k < 40; k++) {
    const t = now();
    writeField(`items.${target}.title`, `Instrumentation run 6 ${"·".repeat(k % 7)}`);
    rows.push(await renderAndWait(t));
  }
  po.disconnect();
  benches.push({ name: `${invoice.items.length} lines · ${mode}`, rows, longTasks });
  showMetrics();
}

async function measureMemory() {
  const perf = performance as Performance & {
    measureUserAgentSpecificMemory?: () => Promise<{ bytes: number; breakdown: Array<{ bytes: number; types: string[]; attribution: Array<{ scope?: string }> }> }>;
  };
  if (!crossOriginIsolated || !perf.measureUserAgentSpecificMemory) {
    memoryLine = "memory: needs cross-origin isolation";
  } else {
    memoryLine = "memory: measuring (waits for a GC)…";
    showMetrics();
    const m = await perf.measureUserAgentSpecificMemory();
    const worker = m.breakdown
      .filter((b) => b.attribution.some((a) => a.scope === "DedicatedWorkerGlobalScope"))
      .reduce((s, b) => s + b.bytes, 0);
    memoryLine = `memory: ${(m.bytes / 1048576).toFixed(0)} MB total, of which worker ${(worker / 1048576).toFixed(0)} MB`;
  }
  showMetrics();
}

// ── wiring ──────────────────────────────────────────────────────────────────

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const msg = e.data;
  if (msg.type === "ready") {
    Object.assign(cold, msg.timings);
    cold["worker ready (since navigation)"] = now();
    const t = now();
    void renderAndWait(t).then((p) => {
      cold["first render → pixels"] = p.editToPaint;
      cold["<b>navigation → first pixels</b>"] = now();
      statusEl.textContent = "ready — click any value on the page to edit it";
      $<HTMLButtonElement>("#bench").disabled = false;
      $<HTMLButtonElement>("#pdf").disabled = false;
      showMetrics();
    });
  } else if (msg.type === "rendered") rendered(msg);
  else if (msg.type === "pdf") {
    const url = URL.createObjectURL(new Blob([msg.bytes as BlobPart], { type: "application/pdf" }));
    statusEl.innerHTML = `PDF: ${(msg.bytes.byteLength / 1024).toFixed(0)} KB in ${ms(msg.ms)} · <a href="${url}" target="_blank">open</a>`;
  } else {
    statusEl.textContent = "error — see console";
    console.error(msg.message);
  }
};

$("#bench").onclick = () => void bench();
$("#pdf").onclick = () => send({ type: "pdf", data: JSON.stringify(invoiceView(invoice)) });
$<HTMLInputElement>("#showBoxes").onchange = (e) =>
  document.body.classList.toggle("show-boxes", (e.target as HTMLInputElement).checked);

send({ type: "init", fonts: FONTS, cold: firstVisit });
showMetrics();
