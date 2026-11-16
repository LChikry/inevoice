import { describe, expect, it } from "vitest";
import { historyKey } from "./engine";

const press = (key: string, code: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  historyKey({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe("historyKey", () => {
  it("reads Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z and Ctrl+Y", () => {
    expect(press("z", "KeyZ", { metaKey: true })).toBe("undo");
    expect(press("Z", "KeyZ", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(press("z", "KeyZ", { ctrlKey: true })).toBe("undo");
    expect(press("y", "KeyY", { ctrlKey: true })).toBe("redo");
    expect(press("y", "KeyY", { metaKey: true })).toBeUndefined();
    expect(press("z", "KeyZ")).toBeUndefined();
    expect(press("z", "KeyZ", { metaKey: true, altKey: true })).toBeUndefined();
  });

  it("takes the physical key on a non-Latin layout (Arabic, Russian)", () => {
    expect(press("ئ", "KeyZ", { metaKey: true })).toBe("undo");
    expect(press("я", "KeyZ", { ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(press("н", "KeyY", { ctrlKey: true })).toBe("redo");
  });

  it("follows the letter on a Latin layout whose Z is elsewhere (AZERTY, QWERTZ)", () => {
    expect(press("z", "KeyW", { metaKey: true })).toBe("undo");
    expect(press("w", "KeyZ", { metaKey: true })).toBeUndefined();
    expect(press("y", "KeyZ", { ctrlKey: true })).toBe("redo");
  });
});
