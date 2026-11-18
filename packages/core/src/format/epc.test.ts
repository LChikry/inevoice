import { describe, expect, it } from "vitest";
import { transferQrText } from "./epc";

const account = { id: "acc", holder: "Atelier Lune SARL", iban: "FR76 3000 6000 0112 3456 7890 189", bic: "agrifrpp" };
const base = { kind: "invoice" as const, currency: "EUR", account, amountDue: 123456, reference: "ACME-26-0001" };

describe("the EPC payment QR's text (EPC069-12, version 002)", () => {
  it("carries the holder, the IBAN and BIC compacted, the amount due and the number, one per line", () => {
    expect(transferQrText(base)).toEqual({
      ok: true,
      text: ["BCD", "002", "1", "SCT", "AGRIFRPP", "Atelier Lune SARL", "FR7630006000011234567890189", "EUR1234.56", "", "", "ACME-26-0001"].join("\n"),
    });
  });

  it("leaves the BIC out when there is none, and ends at the amount when there is no reference", () => {
    const r = transferQrText({ ...base, account: { ...account, bic: undefined }, reference: undefined });
    expect(r).toEqual({ ok: true, text: ["BCD", "002", "1", "SCT", "", "Atelier Lune SARL", "FR7630006000011234567890189", "EUR1234.56"].join("\n") });
  });

  it("writes cents with two digits", () => {
    const r = transferQrText({ ...base, amountDue: 5 });
    expect(r.ok && r.text.split("\n")[7]).toBe("EUR0.05");
    const whole = transferQrText({ ...base, amountDue: 100 });
    expect(whole.ok && whole.text.split("\n")[7]).toBe("EUR1.00");
  });

  it("says why there is none: another currency, no or a wrong IBAN, no holder, a credit note, nothing due", () => {
    expect(transferQrText({ ...base, currency: "USD" })).toEqual({ ok: false, reason: "currency" });
    expect(transferQrText({ ...base, account: undefined })).toEqual({ ok: false, reason: "iban" });
    expect(transferQrText({ ...base, account: { ...account, iban: undefined } })).toEqual({ ok: false, reason: "iban" });
    expect(transferQrText({ ...base, account: { ...account, iban: "FR7630006000011234567890188" } })).toEqual({ ok: false, reason: "iban" });
    expect(transferQrText({ ...base, account: { ...account, bic: "NOT A BIC" } })).toEqual({ ok: false, reason: "bic" });
    expect(transferQrText({ ...base, account: { ...account, holder: "  " } })).toEqual({ ok: false, reason: "holder" });
    expect(transferQrText({ ...base, account: { ...account, holder: "x".repeat(71) } })).toEqual({ ok: false, reason: "holder" });
    expect(transferQrText({ ...base, kind: "creditNote" })).toEqual({ ok: false, reason: "creditNote" });
    expect(transferQrText({ ...base, amountDue: 0 })).toEqual({ ok: false, reason: "amount" });
    expect(transferQrText({ ...base, amountDue: -500 })).toEqual({ ok: false, reason: "amount" });
    expect(transferQrText({ ...base, amountDue: 100_000_000_000 })).toEqual({ ok: false, reason: "amount" });
  });

  it("keeps a long reference within the 140 characters the standard allows, and never throws", () => {
    const r = transferQrText({ ...base, reference: "R".repeat(200) });
    expect(r.ok && r.text.split("\n")[10]).toHaveLength(140);
    expect(() => transferQrText({ ...base, amountDue: Number.NaN })).not.toThrow();
    expect(transferQrText({ ...base, amountDue: Number.NaN })).toEqual({ ok: false, reason: "amount" });
  });
});
