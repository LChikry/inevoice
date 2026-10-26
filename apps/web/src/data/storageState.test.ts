import { describe, expect, it, vi } from "vitest";
import { createStorageState } from "./storageState";

describe("the storage state the first screen waits on", () => {
  it("goes from opening to blocked while another tab holds the database, then to ready", () => {
    const state = createStorageState();
    const seen: string[] = [];
    state.subscribe(() => seen.push(state.get().status));

    expect(state.get()).toEqual({ status: "opening" });
    state.blocked();
    expect(state.get()).toEqual({ status: "blocked" });
    state.opened({ former: "deleted" });
    expect(state.get()).toEqual({ status: "ready", formerKept: false });
    expect(seen).toEqual(["blocked", "ready"]);
  });

  it("is never blocked again once it has settled", () => {
    const state = createStorageState();
    state.opened({ former: "none" });
    state.blocked();
    expect(state.get()).toEqual({ status: "ready", formerKept: false });
  });

  it("says when an older copy of the data was kept", () => {
    const state = createStorageState();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    state.opened({ former: "kept" });
    expect(state.get()).toEqual({ status: "ready", formerKept: true });
  });

  it("fails with what went wrong, and logs it", () => {
    const state = createStorageState();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("Could not move the data."), { name: "DatabaseMoveError" });
    state.failed(err);
    expect(state.get()).toEqual({
      status: "failed",
      details: "DatabaseMoveError: Could not move the data.",
    });
    expect(log).toHaveBeenCalledWith("Could not open the database.", err);
  });
});
