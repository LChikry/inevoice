import type { Commit } from "./port";

/**
 * The change feed both adapters keep: listeners in subscription order, each
 * called once per commit, in commit order — the adapter calls `emit` from
 * the one place a commit becomes visible, so the order is the commit order.
 */
export class ChangeFeed {
  private readonly listeners = new Set<(commit: Commit) => void>();

  subscribe(listener: (commit: Commit) => void): () => void {
    // Wrapped, so the same function subscribed twice is two subscriptions.
    const entry = (commit: Commit) => listener(commit);
    this.listeners.add(entry);
    return () => void this.listeners.delete(entry);
  }

  /**
   * Tells every listener. One that throws neither stops the others nor undoes
   * the commit, and its error is not swallowed: it is rethrown on its own
   * task, where a page's `onerror` (the app's error sink, task Q3) or Node's
   * `uncaughtException` sees it.
   */
  emit(commit: Commit): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(structuredClone(commit));
      } catch (err) {
        setTimeout(() => {
          throw err;
        }, 0);
      }
    }
  }
}
