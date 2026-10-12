import { describe, expect, it } from "vitest";
import { newAnnex } from "./annex";
import { newInvoice } from "./defaults";
import { base64ToBytes, bytesToBase64, invoiceToJSON, parseInvoiceJSON } from "./serialization";
import { SCHEMA_VERSION, type PortableInvoice } from "./types";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"

function pdfBlob(): Blob {
  return new Blob([PDF.buffer as ArrayBuffer], { type: "application/pdf" });
}

/** An invoice with one annex, and that annex's bytes beside it. */
function withAnnex(): PortableInvoice {
  const data = pdfBlob();
  const annex = newAnnex({ title: "Timesheet", fileName: "timesheet.pdf", data });
  return {
    invoice: newInvoice(undefined, { annexes: [annex] }),
    annexBytes: new Map([[annex.id, data]]),
  };
}

describe("base64 round trip", () => {
  it("preserves arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255, 37, 128]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });
});

describe("invoice JSON round trip", () => {
  it("embeds annex bytes on the way out and hands them back beside the invoice", async () => {
    const portable = withAnnex();
    const annexId = portable.invoice.annexes[0]!.id;

    const json = await invoiceToJSON(portable);
    expect(json.annexes[0]!.dataBase64).toBe(bytesToBase64(PDF));

    const restored = parseInvoiceJSON(JSON.parse(JSON.stringify(json)));
    expect(restored.invoice).toEqual(portable.invoice);
    expect([...restored.annexBytes.keys()]).toEqual([annexId]);
    expect(new Uint8Array(await restored.annexBytes.get(annexId)!.arrayBuffer())).toEqual(PDF);
  });

  it("writes neither a letter nor a size — both are derived, not carried", async () => {
    const json = await invoiceToJSON(withAnnex());
    expect(Object.keys(json.annexes[0]!).sort()).toEqual(["dataBase64", "fileName", "id", "title"]);
  });

  it("recomputes sizeBytes from the bytes rather than trusting the file", async () => {
    const raw = JSON.parse(JSON.stringify(await invoiceToJSON(withAnnex())));
    raw.annexes[0].sizeBytes = 999_999;
    expect(parseInvoiceJSON(raw).invoice.annexes[0]!.sizeBytes).toBe(PDF.length);
  });

  it("refuses to export an invoice whose annex bytes were not supplied", async () => {
    const { invoice } = withAnnex();
    await expect(invoiceToJSON({ invoice, annexBytes: new Map() })).rejects.toThrow(
      /"Timesheet" has no PDF/,
    );
  });
});

describe("schema versions", () => {
  it("rejects an export from before the annex split, and says why", () => {
    expect(() => parseInvoiceJSON({ schemaVersion: 1, id: "old", attachments: [] })).toThrow(
      `Unsupported invoice format (schemaVersion 1). This build reads schemaVersion ${SCHEMA_VERSION} only; older exports are not converted.`,
    );
  });

  it("rejects an export from a newer build", () => {
    expect(() => parseInvoiceJSON({ schemaVersion: 99 })).toThrow(/schemaVersion 99.*newer/);
  });

  it("rejects something that is not an invoice at all", () => {
    expect(() => parseInvoiceJSON(null)).toThrow();
    expect(() => parseInvoiceJSON({})).toThrow(/schemaVersion/);
  });
});
