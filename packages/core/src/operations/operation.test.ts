import { applyPatches, enablePatches, produceWithPatches, type Patch as ImmerPatch } from "immer";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { DraftDocument } from "../record/document";
import {
  compareOperations,
  OperationSchema,
  PatchSchema,
  type Operation,
  type Patch,
} from "./operation";

enablePatches();

const NOW = "2026-10-25T09:00:00.000Z";
const STAMP = { hlc: { ms: 1_761_382_800_000, counter: 0 }, deviceId: "dev-a" };

const base: DraftDocument = {
  id: "doc1",
  kind: "invoice",
  status: "draft",
  businessId: "biz1",
  seller: { name: "Atelier Nord", address: { lines: [] }, taxIds: [] },
  issueDate: "2026-10-25",
  dueDate: "2026-11-24",
  currency: "EUR",
  language: "fr",
  columns: [],
  lines: [
    {
      id: "l1",
      title: "Survey",
      quantity: "1",
      unit: "HUR",
      unitPrice: 9000,
      tax: { category: "S", rate: "20" },
      citations: [],
      custom: {},
    },
    {
      id: "l2",
      title: "Report",
      quantity: "2",
      unit: "HUR",
      unitPrice: 9000,
      tax: { category: "S", rate: "20" },
      citations: [],
      custom: {},
    },
  ],
  payments: [],
  annexes: [],
  designId: "classic",
  paperSize: "a4",
  createdAt: NOW,
  lastChange: STAMP,
};

function operation(forward: unknown[], inverse: unknown[]): unknown {
  return {
    id: "op1",
    documentId: "doc1",
    hlc: { ms: 1_761_382_800_000, counter: 0 },
    deviceId: "dev-a",
    kind: "setLineField",
    forward,
    inverse,
  };
}

describe("patches are immer's", () => {
  it("validates what immer produces and gives it back to immer unchanged", () => {
    // The edits a command makes: change a field, add a line, delete one,
    // clear an optional field, set a nested object.
    const [next, forward, inverse] = produceWithPatches(base, (draft) => {
      draft.lines[0]!.title = "Site survey";
      draft.lines[0]!.quantity = "1.5";
      draft.lines.push({ ...draft.lines[0]!, id: "l3", title: "" });
      draft.lines.splice(1, 1);
      delete draft.dueDate;
      draft.discount = { kind: "percent", rate: "5" };
    });
    expect(forward.length).toBeGreaterThan(0);

    const parsed = OperationSchema.parse(operation(forward, inverse));
    // Parsed patches go straight back into immer, no cast: same result both ways.
    expect(applyPatches(base, parsed.forward)).toEqual(next);
    expect(applyPatches(next, parsed.inverse)).toEqual(base);
  });

  it("are assignable to immer's Patch type", () => {
    expectTypeOf<Patch>().toExtend<ImmerPatch>();
  });

  it("survive JSON, which is how the log stores them", () => {
    const [, forward, inverse] = produceWithPatches(base, (draft) => {
      draft.notes = "Merci";
      draft.lines.pop();
    });
    const stored = JSON.parse(JSON.stringify(operation(forward, inverse)));
    expect(OperationSchema.parse(stored)).toEqual(operation(forward, inverse));
  });
});

describe("PatchSchema", () => {
  const ok = (p: unknown) => PatchSchema.safeParse(p).success;

  it("takes add, replace and remove", () => {
    expect(ok({ op: "replace", path: ["lines", 0, "title"], value: "x" })).toBe(true);
    expect(ok({ op: "add", path: ["lines", 2], value: { id: "l3" } })).toBe(true);
    expect(ok({ op: "remove", path: ["dueDate"] })).toBe(true);
    expect(ok({ op: "replace", path: ["discount"], value: null })).toBe(true);
  });

  it("refuses a path that reaches an object's prototype", () => {
    // A patch from another device is untrusted input: applied blindly, one of
    // these would rewrite Object.prototype for the whole engine.
    for (const key of ["__proto__", "constructor", "prototype"]) {
      expect(ok({ op: "replace", path: ["lines", 0, key], value: {} }), key).toBe(false);
    }
  });

  it("refuses values JSON cannot carry, and malformed paths", () => {
    expect(ok({ op: "replace", path: ["notes"], value: undefined })).toBe(false);
    expect(ok({ op: "replace", path: ["notes"] })).toBe(false);
    expect(ok({ op: "replace", path: ["n"], value: Number.NaN })).toBe(false);
    expect(ok({ op: "replace", path: ["lines", -1], value: 1 })).toBe(false);
    expect(ok({ op: "replace", path: ["lines", 1.5], value: 1 })).toBe(false);
    expect(ok({ op: "move", path: ["a"], from: ["b"] })).toBe(false);
    expect(ok({ op: "remove", path: ["a"], value: 1 })).toBe(false);
  });
});

describe("OperationSchema", () => {
  const forward = [{ op: "replace", path: ["notes"], value: "x" }];
  const inverse = [{ op: "remove", path: ["notes"] }];

  it("needs a change and its inverse", () => {
    expect(OperationSchema.safeParse(operation(forward, inverse)).success).toBe(true);
    expect(OperationSchema.safeParse(operation([], inverse)).success).toBe(false);
    expect(OperationSchema.safeParse(operation(forward, [])).success).toBe(false);
  });

  it("names its kind as a command, from a set that grows with the app", () => {
    const op = operation(forward, inverse) as Record<string, unknown>;
    for (const kind of ["addLine", "issue", "importV2"]) {
      expect(OperationSchema.safeParse({ ...op, kind }).success, kind).toBe(true);
    }
    for (const kind of ["", "Add line", "add-line", "1st"]) {
      expect(OperationSchema.safeParse({ ...op, kind }).success, kind).toBe(false);
    }
  });
});

describe("compareOperations", () => {
  const op = (ms: number, counter: number, deviceId: string, id = "op"): Operation => ({
    id,
    documentId: "doc1",
    hlc: { ms, counter },
    deviceId,
    kind: "setLineField",
    forward: [{ op: "remove", path: ["notes"] }],
    inverse: [{ op: "add", path: ["notes"], value: "x" }],
  });

  it("orders by clock, then device, then id: one order on every device", () => {
    const shuffled = [
      op(2, 0, "b"),
      op(1, 5, "a"),
      op(2, 0, "a", "y"),
      op(2, 0, "a", "x"),
      op(1, 0, "z"),
    ];
    const label = (o: Operation) => `${o.hlc.ms}.${o.hlc.counter}.${o.deviceId}.${o.id}`;
    expect(shuffled.sort(compareOperations).map(label)).toEqual([
      "1.0.z.op",
      "1.5.a.op",
      "2.0.a.x",
      "2.0.a.y",
      "2.0.b.op",
    ]);
  });
});
