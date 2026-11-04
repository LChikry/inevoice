import { describe, expect, it, vi } from "vitest";
import { createStorageState } from "./storageState";

describe("the storage state the first screen waits on", () => {
  it("goes from opening to ready, and tells its subscribers", () => {
    const state = createStorageState();
    const seen: string[] = [];
    state.subscribe(() => seen.push(state.get().status));

    expect(state.get()).toEqual({ status: "opening" });
    state.opened();
    expect(state.get()).toEqual({ status: "ready" });
    expect(seen).toEqual(["ready"]);
  });

  it("fails with what went wrong, and logs it", () => {
    const state = createStorageState();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("The database could not be opened."), {
      name: "OpenFailedError",
    });
    state.failed(err);
    expect(state.get()).toEqual({
      status: "failed",
      details: "OpenFailedError: The database could not be opened.",
    });
    expect(log).toHaveBeenCalledWith("Could not open the database.", err);
  });
});
