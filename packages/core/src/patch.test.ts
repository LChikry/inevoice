import { describe, expect, it } from "vitest";
import { newInvoice } from "./defaults";
import { applyPatch, patched, type Patch } from "./patch";
import type { Invoice, Party } from "./types";

describe("applyPatch", () => {
  it("assigns what is given and leaves the rest alone", () => {
    const party: Party = { name: "Acme", email: "ap@acme.example" };
    applyPatch(party, { name: "Acme Industries", phone: "+212 5 00" });
    expect(party).toEqual({ name: "Acme Industries", email: "ap@acme.example", phone: "+212 5 00" });
  });

  it("removes a cleared field instead of storing undefined", () => {
    const party: Party = { name: "Acme", email: "ap@acme.example" };
    applyPatch(party, { email: undefined });
    expect(party).toEqual({ name: "Acme" });
    expect("email" in party).toBe(false);
  });

  it("keeps a falsy value that is not undefined", () => {
    // "" is a value: the footer note uses it to mean "suppressed" (ADR-0007).
    const footer: Invoice["footer"] = { note: "Thanks" };
    applyPatch(footer, { note: "" });
    expect(footer).toEqual({ note: "" });
  });
});

describe("patched", () => {
  it("returns a changed copy and does not touch the original", () => {
    const before: Party = { name: "Acme", email: "ap@acme.example" };
    const after = patched(before, { email: undefined, phone: "1" });
    expect(after).toEqual({ name: "Acme", phone: "1" });
    expect(before).toEqual({ name: "Acme", email: "ap@acme.example" });
  });
});

describe("Patch<T> — what the compiler allows", () => {
  // These are checked by `pnpm typecheck`, not at run time: each
  // `@ts-expect-error` fails the build if the line below it starts compiling.
  it("lets an optional field be cleared and a required one only replaced", () => {
    const clearOptional: Patch<Invoice> = { number: undefined, dueDate: undefined, paid: undefined };
    const replaceRequired: Patch<Invoice> = { issueDate: "2026-04-17", currency: "EUR" };

    // @ts-expect-error — issueDate is required: it cannot be cleared.
    const clearRequired: Patch<Invoice> = { issueDate: undefined };
    // @ts-expect-error — nor can the item list, the slots, or anything else the invoice needs.
    const clearItems: Patch<Invoice> = { items: undefined };

    expect([clearOptional, replaceRequired, clearRequired, clearItems]).toHaveLength(4);
  });

  it("applies to an invoice the way the editor uses it", () => {
    const invoice = newInvoice(undefined, { number: "MM-001", dueDate: "2026-05-01" });
    applyPatch(invoice, { number: undefined, issueDate: "2026-04-17" });
    expect("number" in invoice).toBe(false);
    expect(invoice.issueDate).toBe("2026-04-17");
    expect(invoice.dueDate).toBe("2026-05-01");
  });
});
