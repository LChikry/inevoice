import { lazy, Suspense, useSyncExternalStore } from "react";
import { useUndoShortcuts } from "../engine";
import { DocumentScreen } from "../page/DocumentScreen";
import { ClientsScreen } from "./ClientsScreen";
import { Home } from "./Home";
import { SettingsScreen } from "./SettingsScreen";
import { useComputer } from "./computer";
import { useQuery } from "../engine";
import { Setup } from "./Setup";
import { ErrorBoundary, ErrorNotices } from "../errors";

// Desktop only, and only after a restore: never in the web's first screen.
const RestoredNotice = lazy(() => import("./ThisComputer").then((m) => ({ default: m.RestoredNotice })));

/**
 * The v3 app: Home (every document), a document in the Page view, clients,
 * and the business's settings. Routes live in the URL's hash under `base`
 * (`#`).
 */
export type Route = { name: "home" } | { name: "doc"; id: string } | { name: "clients" } | { name: "settings" };

export function parseRoute(hash: string, base: string): Route {
  const rest = hash.startsWith(base) ? hash.slice(base.length) : "";
  const doc = /^\/doc\/([A-Za-z0-9_-]+)/.exec(rest);
  if (doc) return { name: "doc", id: doc[1]! };
  if (rest.startsWith("/clients")) return { name: "clients" };
  if (rest.startsWith("/settings")) return { name: "settings" };
  return { name: "home" };
}

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

export function AppShell({ base }: { base: string }) {
  useUndoShortcuts();
  const computer = useComputer();
  const hash = useSyncExternalStore(subscribe, () => location.hash, () => "");
  const route = parseRoute(hash, base);
  const library = useQuery({ type: "directory" });
  const navigate = (to: string) => {
    location.hash = to === "home" ? `${base}/` : `${base}/${to}`;
  };

  if (!library) return <p className="screen-note">Opening your library…</p>;
  if (library.businesses.length === 0) {
    return (
      <ErrorBoundary region="the first-run screen" id="setup">
        <ErrorNotices />
        <Setup />
      </ErrorBoundary>
    );
  }

  return (
    <div className="app">
      {route.name !== "doc" ? (
        <nav className="app-nav" aria-label="Main">
          <span className="app-brand">Inevoice</span>
          <a href={`${base}/`} aria-current={route.name === "home" ? "page" : undefined}>
            Documents
          </a>
          <a href={`${base}/clients`} aria-current={route.name === "clients" ? "page" : undefined}>
            Clients
          </a>
          <a href={`${base}/settings`} aria-current={route.name === "settings" ? "page" : undefined}>
            Business
          </a>
        </nav>
      ) : null}
      <ErrorNotices />
      <main className="app-main">
        {/* Desktop: after a snapshot was restored, what happened and the way back. */}
        {computer && route.name !== "doc" ? (
          <Suspense fallback={null}>
            <RestoredNotice />
          </Suspense>
        ) : null}
        {/* Keyed by route: leaving a region that failed starts it afresh. */}
        {route.name === "doc" ? (
          <ErrorBoundary key={route.id} region="this document" id="document" wayOut={{ label: "Back to documents", go: () => navigate("home") }}>
            <DocumentScreen documentId={route.id} onNavigate={navigate} />
          </ErrorBoundary>
        ) : route.name === "clients" ? (
          <ErrorBoundary key="clients" region="the clients" id="clients">
            <ClientsScreen />
          </ErrorBoundary>
        ) : route.name === "settings" ? (
          <ErrorBoundary key="settings" region="your business's settings" id="settings">
            <SettingsScreen />
          </ErrorBoundary>
        ) : (
          <ErrorBoundary key="home" region="the documents list" id="documents">
            <Home onOpen={(id) => navigate(`doc/${id}`)} />
          </ErrorBoundary>
        )}
      </main>
    </div>
  );
}
