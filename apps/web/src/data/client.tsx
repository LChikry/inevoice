import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/**
 * The one QueryClient. Module-level rather than created in a component because
 * the commands in `commands.ts` are plain async functions, not mutation hooks —
 * they write through the adapter and then invalidate, so they need the cache
 * without being inside a React tree.
 *
 * All reads are IndexedDB-local, so refetching is cheap and there is no network
 * to be polite to. The defaults are tuned for that: no window-focus refetch (it
 * would fire on every alt-tab for data only this tab can change), and no retry
 * (a Dexie failure will not fix itself on a second read, and hiding it behind
 * retries would only delay the error the user needs to see).
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: false,
    },
  },
});

export { queryClient };

/** Wraps the app. The only reason `main.tsx` knows the data module exists. */
export function DataProvider({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
