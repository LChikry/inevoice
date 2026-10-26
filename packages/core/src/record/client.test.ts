import { describe, expect, it } from "vitest";
import { buyerSnapshot, ClientSchema, type Client } from "./client";
import { ClientSnapshotSchema } from "./party";

const NOW = "2026-10-25T09:00:00.000Z";
const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };

function client(overrides: Partial<Client> = {}): Client {
  return {
    id: "cli1",
    name: "Acme Industries Ltd",
    addresses: [
      {
        id: "hq",
        address: { lines: ["1 Main St"], city: "Leeds", postalCode: "LS1 1AA", country: "GB" },
      },
      { id: "ap", label: "Accounts payable", address: { lines: ["PO Box 9"], country: "GB" } },
    ],
    contacts: [{ id: "c1", name: "Accounts", email: "ap@acme.example" }],
    taxIds: [{ scheme: "vat", value: "GB123456789" }],
    defaultCurrency: "GBP",
    defaultLanguage: "en",
    createdAt: NOW,
    lastChange: STAMP,
    ...overrides,
  };
}

const issues = (raw: unknown) => {
  const r = ClientSchema.safeParse(raw);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("ClientSchema", () => {
  it("accepts a complete client, and one with nothing but a name", () => {
    expect(issues(client())).toEqual([]);
    const bare = {
      ...{ id: "c", name: "Acme", addresses: [], contacts: [], taxIds: [] },
      ...{ createdAt: NOW, lastChange: STAMP },
    };
    expect(issues(bare)).toEqual([]);
  });

  it("needs a name", () => {
    expect(issues(client({ name: "" }))).toEqual([expect.stringMatching(/^name/)]);
  });

  it("has no acronym: numbering no longer depends on the client", () => {
    expect(issues({ ...client(), acronym: "AI" })).not.toEqual([]);
  });

  it("carries the clock stamp of its last change, and no second updatedAt (R10)", () => {
    const { lastChange: _, ...unstamped } = client();
    expect(issues(unstamped)).toEqual([expect.stringMatching(/^lastChange/)]);
    expect(issues({ ...client(), updatedAt: NOW })).not.toEqual([]);
  });

  it("keeps a deleted client as a tombstone, so another device learns of the deletion", () => {
    expect(issues(client({ deletedAt: NOW }))).toEqual([]);
    expect(issues(client({ deletedAt: "yesterday" }))).not.toEqual([]);
  });

  it("does not give two addresses or two contacts the same id", () => {
    const c = client();
    expect(issues({ ...c, addresses: [c.addresses[0], c.addresses[0]] })).toEqual([
      expect.stringMatching(/^addresses.1: .*hq/),
    ]);
    expect(issues({ ...c, contacts: [c.contacts[0], c.contacts[0]] })).toEqual([
      expect.stringMatching(/^contacts.1: .*c1/),
    ]);
  });
});

/** The buyer snapshot of `c`, which the test expects to succeed. */
function buyer(c: Client, addressId?: string) {
  const r = buyerSnapshot(c, addressId);
  if (!r.ok) throw new Error(r.error);
  return r.snapshot;
}

describe("buyerSnapshot", () => {
  it("says why, instead of giving an empty buyer, for a client the schema refuses (S2)", () => {
    // One stray key used to give an empty buyer with no clientId: the
    // document would silently have become Unregistered.
    const stray = buyerSnapshot({ ...client(), acronym: "AC" } as Client);
    expect(stray).toEqual({ ok: false, error: expect.stringMatching(/acronym/) });
    expect(buyerSnapshot({ ...client(), name: "" })).toEqual({
      ok: false,
      error: expect.stringMatching(/^name: /),
    });
  });

  it("copies the client and links it, using its first address and contact by default", () => {
    const c = client();
    expect(buyer(c)).toEqual({
      clientId: "cli1",
      name: "Acme Industries Ltd",
      address: { lines: ["1 Main St"], city: "Leeds", postalCode: "LS1 1AA", country: "GB" },
      taxIds: [{ scheme: "vat", value: "GB123456789" }],
      contact: { name: "Accounts", email: "ap@acme.example" },
    });
  });

  it("is always a valid buyer for a document", () => {
    for (const c of [client(), client({ addresses: [], contacts: [], website: "acme.example" })]) {
      expect(ClientSnapshotSchema.safeParse(buyer(c)).success).toBe(true);
    }
  });

  it("can bill another of the client's addresses", () => {
    expect(buyer(client(), "ap").address).toEqual({ lines: ["PO Box 9"], country: "GB" });
  });

  it("falls back to the first address for an id the client does not have, and to none", () => {
    expect(buyer(client(), "gone").address.lines).toEqual(["1 Main St"]);
    expect(buyer(client({ addresses: [], contacts: [] }))).toEqual({
      clientId: "cli1",
      name: "Acme Industries Ltd",
      address: { lines: [] },
      taxIds: [{ scheme: "vat", value: "GB123456789" }],
    });
  });

  it("is detached from the client", () => {
    const c = client();
    const snapshot = buyer(c);
    c.addresses[0]!.address.lines[0] = "2 Side St";
    expect(snapshot.address.lines[0]).toBe("1 Main St");
  });
});

describe("client contacts", () => {
  it("refuse unknown keys and empty contacts", () => {
    const c = client();
    expect(issues({ ...c, contacts: [{ id: "c1", fax: "1" }] })).not.toEqual([]);
    expect(issues({ ...c, contacts: [{ id: "c1" }] })).toEqual([
      expect.stringMatching(/^contacts.0: A contact needs/),
    ]);
  });
});
