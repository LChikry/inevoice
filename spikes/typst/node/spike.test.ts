import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { expect, it } from "vitest";
import type { Invoice } from "@invoice-maker/core";
import { lodzInvoice } from "../src/fixture";
import { invoiceView } from "../src/view";

/**
 * The desktop half of the spike: the native Typst compiler (what an Electron
 * utility process would run), timed on the same invoices react-pdf was timed
 * on, plus the PDF/A-3b + attached XML output that Factur-X/ZUGFeRD need.
 * Writes what it renders to spikes/typst/.artifacts/ (gitignored).
 */

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const out = join(here, "../.artifacts");
mkdirSync(out, { recursive: true });

const fonts = [
  ...[400, 500, 600, 700].map((w) => join(root, `packages/templates/assets/fonts/Inter-${w}.ttf`)),
  "/System/Library/Fonts/SFArabic.ttf",
].map((p) => readFileSync(p));

const template = readFileSync(join(here, "../src/invoice.typ"), "utf8");
// The compiler only reads inside its workspace; files live under a virtual
// root, and the template's absolute paths ("/data.json") resolve against it.
const ROOT = "/typst";
const report: string[] = [];
const log = (line: string) => {
  report.push(line);
  console.log(line);
};

function withLines(n: number): Invoice {
  const base = lodzInvoice({ shapingLine: true });
  const items = Array.from({ length: n }, (_, i) => ({
    ...base.items[i % 26]!,
    id: `item-${i}`,
    title: `Instrumentation run ${i + 1}`,
  }));
  return { ...base, items: [...items, base.items[26]!] };
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

function setData(compiler: NodeCompiler, invoice: Invoice) {
  compiler.mapShadow(`${ROOT}/data.json`, Buffer.from(JSON.stringify(invoiceView(invoice))));
}

function compileOrThrow(compiler: NodeCompiler) {
  const res = compiler.compile({ mainFilePath: `${ROOT}/main.typ` });
  if (res.hasError()) {
    res.printErrors();
    throw new Error("Typst compile failed");
  }
  return res.result!;
}

it("compiles LS-001, reports field boxes, and times edits", () => {
  let t = performance.now();
  const compiler = NodeCompiler.create({ workspace: ROOT, fontArgs: [{ fontBlobs: fonts }] });
  compiler.addSource(`${ROOT}/main.typ`, template);
  const invoice = lodzInvoice({ shapingLine: true });
  setData(compiler, invoice);
  const doc = compileOrThrow(compiler);
  log(`native cold start (fonts + first compile): ${Math.round(performance.now() - t)} ms`);

  const fields = compiler.query(doc, { selector: "<field>", field: "value" }) as Array<{ id: string; page: number }>;
  log(`LS-001: ${doc.numOfPages} pages, ${fields.length} editable fields reported`);
  expect(fields.length).toBeGreaterThan(80);
  expect(new Set(fields.map((f) => f.id)).size).toBe(fields.length);

  for (const n of [26, 100, 300]) {
    const inv = withLines(n);
    setData(compiler, inv);
    compileOrThrow(compiler);
    const compileMs: number[] = [];
    const svgMs: number[] = [];
    for (let k = 0; k < 15; k++) {
      inv.items[5]!.title = `Instrumentation run 6 · edit ${k}`;
      setData(compiler, inv);
      t = performance.now();
      const d = compileOrThrow(compiler);
      compileMs.push(performance.now() - t);
      t = performance.now();
      compiler.svg(d);
      svgMs.push(performance.now() - t);
    }
    const pages = compileOrThrow(compiler).numOfPages;
    log(
      `native, ${n} lines (${pages} pages): edit → compile median ${median(compileMs).toFixed(1)} ms, ` +
        `+ full SVG ${median(svgMs).toFixed(1)} ms`,
    );
  }
});

it("exports PDF and PDF/A-3b with an attached XML", () => {
  const compiler = NodeCompiler.create({ workspace: ROOT, fontArgs: [{ fontBlobs: fonts }] });
  compiler.addSource(`${ROOT}/main.typ`, template);
  setData(compiler, lodzInvoice({ shapingLine: true }));

  // A stand-in for the CII XML a Factur-X profile carries. The point here is the
  // container (PDF/A-3b, an embedded file with a relationship), not the XML.
  compiler.mapShadow(
    `${ROOT}/factur-x.xml`,
    Buffer.from('<?xml version="1.0" encoding="UTF-8"?><rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100"/>'),
  );
  compiler.addSource(
    `${ROOT}/facturx.typ`,
    `#pdf.attach("/factur-x.xml", relationship: "alternative", mime-type: "text/xml", description: "Factur-X invoice")\n` +
      `#set document(date: datetime(year: 2026, month: 10, day: 25))\n` +
      template,
  );

  let t = performance.now();
  const plain = compiler.pdf({ mainFilePath: `${ROOT}/main.typ` });
  log(`PDF export: ${Math.round(performance.now() - t)} ms, ${(plain.length / 1024).toFixed(0)} KB`);
  writeFileSync(join(out, "ls-001.pdf"), plain);

  t = performance.now();
  const pdfa = compiler.pdf({ mainFilePath: `${ROOT}/facturx.typ` }, { pdfStandard: "a-3b", creationTimestamp: 1_792_915_200 });
  log(`PDF/A-3b + attachment: ${Math.round(performance.now() - t)} ms, ${(pdfa.length / 1024).toFixed(0)} KB`);
  writeFileSync(join(out, "ls-001-pdfa3b.pdf"), pdfa);

  expect(pdfa.toString("latin1")).toContain("pdfaid:part");
  expect(pdfa.toString("latin1")).toContain("factur-x.xml");
  writeFileSync(join(out, "node-report.txt"), report.join("\n") + "\n");
});
