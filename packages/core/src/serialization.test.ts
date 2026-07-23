import { describe, expect, it } from "vitest";
import { newInvoice } from "./defaults";
import {
  base64ToBytes,
  bytesToBase64,
  invoiceFromJSON,
  invoiceToJSON,
} from "./serialization";

describe("base64 round trip", () => {
  it("preserves arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 255, 37, 128]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });
});

describe("invoice JSON round trip", () => {
  it("restores attachments as Blobs with identical bytes", async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"
    const inv = newInvoice(undefined, {
      attachments: [
        {
          id: "att-1",
          letter: "A",
          title: "Timesheet",
          fileName: "timesheet.pdf",
          data: new Blob([pdfBytes.buffer as ArrayBuffer], { type: "application/pdf" }),
        },
      ],
    });

    const json = await invoiceToJSON(inv);
    expect(json.attachments[0]!.dataBase64).toBe(bytesToBase64(pdfBytes));

    const restored = invoiceFromJSON(JSON.parse(JSON.stringify(json)));
    expect(restored.id).toBe(inv.id);
    const restoredBytes = new Uint8Array(
      await restored.attachments[0]!.data.arrayBuffer(),
    );
    expect(restoredBytes).toEqual(pdfBytes);
  });

  it("rejects unknown schema versions", () => {
    expect(() => invoiceFromJSON({ schemaVersion: 99 })).toThrow(/schemaVersion/);
    expect(() => invoiceFromJSON(null)).toThrow();
  });
});
