import { useEffect } from "react";
import { useSaveStatus } from "../data";

/**
 * The editor's save indicator, and the guard that goes with it.
 *
 * Autosave used to be entirely invisible: there was no way to tell a saved
 * invoice from one whose save had failed, which is what made F1 (autosave
 * dying after a single failure) cost real data silently. The state has to be
 * on screen for the fix to be worth anything.
 */
export function SaveStatus() {
  const { status, error } = useSaveStatus();

  // Closing the tab mid-save loses the edit. The browser only honours this
  // during a real user gesture, so it is a guard, not a guarantee — the
  // pagehide flush in useInvoiceEditor is the other half.
  useEffect(() => {
    if (status === "idle") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [status]);

  if (status === "error") {
    return (
      <span className="save-status error" title={error?.message ?? "Unknown error"}>
        Not saved
      </span>
    );
  }
  return (
    <span className={`save-status ${status}`}>{status === "saving" ? "Saving…" : "Saved"}</span>
  );
}
