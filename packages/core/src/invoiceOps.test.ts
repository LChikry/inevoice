import { describe, expect, it } from "vitest";
import { citedLetters } from "./annex";
import { newInvoice } from "./defaults";
import {
  addAttachment,
  applyTerms,
  linkClient,
  moveAttachment,
  nextNumberFor,
  nextNumberForName,
  partyFromClient,
  removeAttachment,
  toggleCitation,
  unlinkClient,
} from "./invoiceOps";
import type { Attachment, Client, Invoice, LineItem } from "./types";

function blob(): Blob {
  return new Blob([new Uint8Array([1, 2, 3]).buffer as ArrayBuffer], {
    type: "application/pdf",
  });
}

function att(id: string): Attachment {
  return { id, title: id, fileName: `${id}.pdf`, data: blob() };
}

function item(id: string, annexRefs: string[] = []): LineItem {
  return { id, title: id, qty: 1, unitPrice: 0, taxPct: 0, annexRefs };
}

function withAnnexes(): Invoice {
  return newInvoice(undefined, {
    attachments: [att("a1"), att("a2"), att("a3")],
    items: [item("i1", ["a1", "a2"]), item("i2", ["a2"])],
  });
}

describe("partyFromClient", () => {
  const client: Client = {
    id: "c1",
    name: "Kestrel Labs",
    acronym: "MM",
    createdAt: "2026-01-01T00:00:00.000Z",
    email: "hi@example.com",
  };

  it("copies the contact fields and omits the unset ones", () => {
    expect(partyFromClient(client)).toEqual({
      name: "Kestrel Labs",
      email: "hi@example.com",
    });
  });

  it("omits rather than sets undefined, so the key never persists", () => {
    expect("phone" in partyFromClient(client)).toBe(false);
  });
});

describe("linkClient / unlinkClient", () => {
  const client: Client = {
    id: "c1",
    name: "Kestrel Labs",
    acronym: "MM",
    createdAt: "2026-01-01T00:00:00.000Z",
    address: "Rabat",
  };

  it("sets clientId and prefills BILL TO together", () => {
    const inv = newInvoice();
    linkClient(inv, client);
    expect(inv.clientId).toBe("c1");
    expect(inv.billTo).toEqual({ name: "Kestrel Labs", address: "Rabat" });
  });

  it("detaches without clearing the typed BILL TO", () => {
    const inv = newInvoice();
    linkClient(inv, client);
    unlinkClient(inv);
    expect(inv.clientId).toBeUndefined();
    expect("clientId" in inv).toBe(false);
    expect(inv.billTo.name).toBe("Kestrel Labs");
  });
});

// Letters are positions (see annex.ts), so these only have to get the order
// right — there is no second copy of it to keep in step.
describe("annex order", () => {
  it("appends on add, each with its own id", () => {
    const inv = newInvoice();
    addAttachment(inv, { title: "One", fileName: "one.pdf", data: blob() });
    addAttachment(inv, { title: "Two", fileName: "two.pdf", data: blob() });
    expect(inv.attachments.map((a) => a.title)).toEqual(["One", "Two"]);
    expect(new Set(inv.attachments.map((a) => a.id)).size).toBe(2);
  });

  it("closes the gap after a removal, so later annexes move up a letter", () => {
    const inv = withAnnexes();
    removeAttachment(inv, "a1");
    expect(inv.attachments.map((a) => a.id)).toEqual(["a2", "a3"]);
    expect(citedLetters(["a3"], inv.attachments)).toEqual(["B"]);
  });

  it("swaps neighbours on a move", () => {
    const inv = withAnnexes();
    moveAttachment(inv, "a3", -1);
    expect(inv.attachments.map((a) => a.id)).toEqual(["a1", "a3", "a2"]);
    expect(citedLetters(["a3"], inv.attachments)).toEqual(["B"]);
  });

  it("ignores a move past either end", () => {
    const inv = withAnnexes();
    moveAttachment(inv, "a1", -1);
    moveAttachment(inv, "a3", 1);
    expect(inv.attachments.map((a) => a.id)).toEqual(["a1", "a2", "a3"]);
  });
});

describe("citations", () => {
  it("drops dangling citations when the annex is removed", () => {
    const inv = withAnnexes();
    removeAttachment(inv, "a2");
    expect(inv.items[0]!.annexRefs).toEqual(["a1"]);
    expect(inv.items[1]!.annexRefs).toEqual([]);
  });

  it("toggles a citation on and off", () => {
    const inv = withAnnexes();
    toggleCitation(inv, "i2", "a3");
    expect(inv.items[1]!.annexRefs).toEqual(["a2", "a3"]);
    toggleCitation(inv, "i2", "a2");
    expect(inv.items[1]!.annexRefs).toEqual(["a3"]);
  });

  it("ignores an unknown item", () => {
    const inv = withAnnexes();
    expect(() => toggleCitation(inv, "nope", "a1")).not.toThrow();
  });
});

describe("applyTerms", () => {
  it("couples a preset to the due date", () => {
    const inv = newInvoice(undefined, { issueDate: "2026-04-17" });
    applyTerms(inv, { preset: "net30" });
    expect(inv.dueDate).toBe("2026-05-17");
    expect(inv.terms).toEqual({ preset: "net30" });
  });

  it("leaves the due date alone for free-text terms", () => {
    const inv = newInvoice(undefined, { issueDate: "2026-04-17", dueDate: "2026-06-01" });
    applyTerms(inv, { text: "On completion" });
    expect(inv.dueDate).toBe("2026-06-01");
  });

  it("clears the terms without touching the due date", () => {
    const inv = newInvoice(undefined, { issueDate: "2026-04-17" });
    applyTerms(inv, { preset: "net15" });
    applyTerms(inv, undefined);
    expect("terms" in inv).toBe(false);
    expect(inv.dueDate).toBe("2026-05-02");
  });
});

describe("number suggestion", () => {
  const invoices = [{ number: "MM-001" }, { number: "MM-004" }, { number: "ACME-009" }];

  it("continues an acronym's own sequence", () => {
    expect(nextNumberFor("MM", invoices)).toBe("MM-005");
    expect(nextNumberFor("ACME", invoices)).toBe("ACME-010");
  });

  it("starts a fresh acronym at 001", () => {
    expect(nextNumberFor("NEW", invoices)).toBe("NEW-001");
  });

  it("derives the acronym from a typed name", () => {
    expect(nextNumberForName("Kestrel Labs", invoices)).toBe("MM-005");
  });
});
