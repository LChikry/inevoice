import type {
  Command,
  CommandResult,
  EngineClient,
  Query,
  QueryResult,
} from "@inevoice/engine";
import { reportError } from "./errors";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";

/**
 * The views' one way to the engine. A view reads with `useQuery` — a
 * subscription, so it re-renders when, and only when, the engine says the
 * result changed — and changes things with `useCommand`. It never keeps a
 * copy of a record as the truth.
 */

const EngineContext = createContext<EngineClient | null>(null);

export function EngineProvider({ client, children }: { client: EngineClient; children: ReactNode }) {
  return <EngineContext.Provider value={client}>{children}</EngineContext.Provider>;
}

export function useEngine(): EngineClient {
  const client = useContext(EngineContext);
  if (!client) throw new Error("useEngine outside an EngineProvider");
  return client;
}

/**
 * Store per (client, query): one subscription shared by every component
 * asking the same question, dropped when the last one unmounts.
 */
const stores = new WeakMap<EngineClient, Map<string, QueryStore>>();

interface QueryStore {
  value: unknown;
  loaded: boolean;
  listeners: Set<() => void>;
  stop?: () => void;
}

function storeFor(client: EngineClient, query: Query): QueryStore {
  let byKey = stores.get(client);
  if (!byKey) {
    byKey = new Map();
    stores.set(client, byKey);
  }
  const key = JSON.stringify(query);
  let store = byKey.get(key);
  if (!store) {
    store = { value: undefined, loaded: false, listeners: new Set() };
    byKey.set(key, store);
  }
  return store;
}

/** The query's latest result, or `undefined` until the engine has answered. */
export function useQuery<Q extends Query>(query: Q): QueryResult<Q> | undefined {
  const client = useEngine();
  const key = JSON.stringify(query);
  const store = useMemo(() => storeFor(client, query), [client, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const subscribe = useCallback(
    (onChange: () => void) => {
      store.listeners.add(onChange);
      if (!store.stop) {
        store.stop = client.subscribe(query, (value) => {
          store.value = value;
          store.loaded = true;
          for (const l of store.listeners) l();
        });
      }
      return () => {
        store.listeners.delete(onChange);
        if (store.listeners.size === 0) {
          // Kept a moment: a view remounting (a route change) reuses it.
          setTimeout(() => {
            if (store.listeners.size === 0 && store.stop) {
              store.stop();
              delete store.stop;
              store.loaded = false;
              store.value = undefined;
            }
          }, 2000);
        }
      };
    },
    [client, store], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return useSyncExternalStore(subscribe, () => store.value as QueryResult<Q> | undefined);
}

/**
 * The function that sends a command. A command the engine refuses is
 * reported to the app's error sink, which shows it — never swallowed —
 * unless the caller says it tells the user itself (`{ ownsErrors: true }`:
 * a dialog or a panel with a message of its own in place).
 */
export function useCommand(options: { ownsErrors?: boolean } = {}): (command: Command) => Promise<CommandResult> {
  const client = useEngine();
  const report = useContext(ErrorReportContext);
  const quiet = options.ownsErrors === true;
  return useCallback(
    async (command: Command) => {
      const result = await client.execute(command);
      if (!quiet && !result.ok && result.error.code !== "nothingToUndo" && result.error.code !== "issueBlocked") {
        report(result.error.message, command.type);
      }
      return result;
    },
    [client, report, quiet],
  );
}

/** Where a refused command is told to the user: the error sink, unless a test provides another. */
export const ErrorReportContext = createContext<(message: string, context: string) => void>((message, context) =>
  void reportError(new Error(message), `command ${context}`),
);

/**
 * Which history shortcut a key press is, if any. On a non-Latin layout
 * (Arabic, Russian, Greek…) `key` is the layout's letter, so the physical
 * key (`code`) decides — or Cmd+Z would fall through to the field's own
 * undo, which undoes text the engine already holds (found with an Arabic
 * keyboard, 2026-11-15).
 */
export function historyKey(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">): "undo" | "redo" | undefined {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return undefined;
  const key = e.key.toLowerCase();
  const latin = /^[a-z]$/.test(key);
  const is = (letter: "z" | "y") => key === letter || (!latin && e.code === `Key${letter.toUpperCase()}`);
  if (is("z")) return e.shiftKey ? "redo" : "undo";
  if (is("y") && e.ctrlKey && !e.metaKey) return "redo";
  return undefined;
}

/**
 * Ctrl/Cmd+Z undoes and Shift+Ctrl/Cmd+Z (or Ctrl+Y) redoes, in any view,
 * text fields included: every edit is the engine's, so its history is the
 * only one — a field's own undo would undo text the engine already holds.
 */
export function useUndoShortcuts(): void {
  const run = useCommand();
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const which = historyKey(e);
      if (!which) return;
      e.preventDefault();
      void latest.current({ type: which });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
