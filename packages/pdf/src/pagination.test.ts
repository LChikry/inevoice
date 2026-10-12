import { beforeAll, describe, expect, it } from "vitest";
import {
  BUILT_IN_PRESETS,
  newInvoice,
  type Invoice,
  type LineItem,
  type Profile,
} from "@invoice-maker/core";
import { renderInvoicePdf } from "./index";

/**
 * How the exported invoice paginates as it grows.
 *
 * Every other test here renders one invoice. This one renders the same invoice
 * with 0, 1, 2, … items and looks at the whole series, because the defect it
 * was written for only exists at particular lengths: with exactly 15 of these
 * items the PDF came out as **three** pages — header and parties alone on the
 * first, the entire items table on the second, the footer on the third — and
 * with 16 it was back to two.
 *
 * The cause is a react-pdf rule that is easy to trip over: a block is moved to
 * the next page not only when *it* does not fit, but when it fits and its
 * **bottom margin** does not. The items table carried the gap below it as a
 * bottom margin, so whenever the table happened to end within that gap of the
 * page's end, the whole table was sent to the next page.
 */

const PROFILE: Profile = {
  from: {
    name: "Kestrel Labs SARL",
    email: "billing@kestrellabs.example",
    phone: "+212 5 37 00 00 00",
    address: "Rabat, Morocco",
  },
  footer: {
    bank: {
      accountName: "Kestrel Labs SARL",
      bankName: "Banque Populaire",
      iban: "MA64 0111 0000 0000 0000 0000 123",
      swift: "BCPOMAMC",
    },
  },
  defaultCurrency: "MAD",
  defaultTerms: { preset: "net30" },
};

function item(i: number): LineItem {
  return {
    id: `item-${i}`,
    title: `Instrumentation run ${String(i + 1).padStart(2, "0")}`,
    ...(i % 3 === 0 ? { description: "Includes calibration and on-site verification." } : {}),
    qty: 1 + (i % 4),
    unitPrice: 45000 + i * 1500,
    taxPct: i % 2 === 0 ? 20 : 0,
    annexRefs: [],
  };
}

function invoiceOf(n: number, overrides: Partial<Invoice> = {}): Invoice {
  return newInvoice(PROFILE, {
    number: `N-${String(n).padStart(3, "0")}`,
    issueDate: "2026-03-14",
    dueDate: "2026-04-13",
    billTo: { name: "Łódź Systems", address: "Łódź, Poland" },
    items: Array.from({ length: n }, (_, i) => item(i)),
    discount: { kind: "pct", value: 7.5 },
    paid: 250000,
    ...overrides,
  });
}

/** The text of each page, as a reader would find it. */
async function pagesOf(invoice: Invoice): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = await renderInvoicePdf(invoice);
  const task = pdfjs.getDocument({ data: bytes });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      pages.push(
        content.items
          .map((i) => ("str" in i ? i.str : ""))
          .join("")
          .replace(/\s+/g, " ")
          .trim(),
      );
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

const COLUMNS = BUILT_IN_PRESETS.find((p) => p.name === "Columns")!.slots;

/** Long enough to cross from one page to two and from two to three. */
const LENGTHS = Array.from({ length: 41 }, (_, n) => n);

describe.each([
  ["the default layout", {}],
  ["the Columns layout", { slots: COLUMNS }],
  // No bank details and no thank-you line: nothing is pinned to the bottom of
  // the last page, so the totals are the last thing on it.
  ["an invoice with no footer", { footer: { note: "" } }],
] as Array<[string, Partial<Invoice>]>)("pagination of %s as items are added", (_name, overrides) => {
  let series: string[][];

  beforeAll(async () => {
    series = [];
    for (const n of LENGTHS) series.push(await pagesOf(invoiceOf(n, overrides)));
  }, 120_000);

  it("never loses a page when an item is added", () => {
    const counts = series.map((pages) => pages.length);
    const drops = LENGTHS.slice(1).filter((n) => counts[n]! < counts[n - 1]!);
    expect(drops, `page counts by item count: ${counts.join(" ")}`).toEqual([]);
  });

  it("starts the items table on the first page", () => {
    const pushed = LENGTHS.filter((n) => n >= 1 && !series[n]![0]!.includes("Instrumentation run 01"));
    expect(pushed, "item counts whose first row is not on page 1").toEqual([]);
  });

  it("keeps the rows in order and loses none of them", () => {
    for (const n of LENGTHS) {
      const all = series[n]!.join(" ");
      const found = [...all.matchAll(/Instrumentation run (\d\d)/g)].map((m) => Number(m[1]));
      expect(found, `${n} items`).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    }
  });

  it("never emits a page with nothing on it", () => {
    const blank = LENGTHS.filter((n) => series[n]!.some((text) => text === ""));
    expect(blank, "item counts producing an empty page").toEqual([]);
  });
});
