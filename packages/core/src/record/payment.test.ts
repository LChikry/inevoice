import { describe, expect, it } from "vitest";
import { PaymentSchema, type Payment } from "./payment";
import { MAX_AMOUNT } from "./scalars";

const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: "pay1",
    documentId: "doc1",
    amount: 5000,
    date: "2026-11-01",
    lastChange: STAMP,
    ...overrides,
  };
}

const issues = (raw: unknown) => {
  const r = PaymentSchema.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("a payment (R11)", () => {
  it("is a record of its own, pointing at its document", () => {
    expect(issues(payment())).toEqual([]);
    const { documentId: _, ...orphan } = payment();
    expect(issues(orphan)).toEqual([expect.stringMatching(/^documentId/)]);
  });

  it("moves money: a refund is negative, nothing is zero", () => {
    expect(issues(payment({ amount: -1500 }))).toEqual([]);
    expect(issues(payment({ amount: 0 }))).toEqual([expect.stringMatching(/^amount/)]);
    expect(issues(payment({ amount: 12.5 }))).toEqual([expect.stringMatching(/^amount/)]);
    expect(issues(payment({ amount: MAX_AMOUNT }))).toEqual([]);
    const tooLarge = payment({ amount: -MAX_AMOUNT - 1 });
    expect(issues(tooLarge)).toEqual([expect.stringMatching(/^amount/)]);
  });

  it("has a real date, a clock stamp and, once deleted, a tombstone", () => {
    expect(issues(payment({ date: "2026-02-30" }))).toEqual([expect.stringMatching(/^date/)]);
    const { lastChange: _, ...unstamped } = payment();
    expect(issues(unstamped)).toEqual([expect.stringMatching(/^lastChange/)]);
    expect(issues(payment({ deletedAt: "2026-11-02T10:00:00.000Z" }))).toEqual([]);
  });
});
