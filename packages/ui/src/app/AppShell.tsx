import { useSyncExternalStore } from "react";
import { useUndoShortcuts } from "../engine";
import { DocumentScreen } from "../page/DocumentScreen";
import { ClientsScreen } from "./ClientsScreen";
import { Home } from "./Home";
import { SettingsScreen } from "./SettingsScreen";
import { useQuery } from "../engine";
import { Setup } from "./Setup";

/**
 * The v3 app: Home (every document), a document in the Page view, clients,
 * and the business's settings. Routes live in the URL's hash under `base`
 * (`#/next` while the v3 app grows beside v2; `#` once it is the app).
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
  const hash = useSyncExternalStore(subscribe, () => location.hash, () => "");
  const route = parseRoute(hash, base);
  const library = useQuery({ type: "library" });
  const navigate = (to: string) => {
    location.hash = to === "home" ? `${base}/` : `${base}/${to}`;
  };

  if (!library) return <p className="screen-note">Opening your library…</p>;
  if (library.businesses.length === 0) return <Setup />;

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
      <main className="app-main">
        {route.name === "doc" ? (
          <DocumentScreen documentId={route.id} onNavigate={navigate} />
        ) : route.name === "clients" ? (
          <ClientsScreen />
        ) : route.name === "settings" ? (
          <SettingsScreen />
        ) : (
          <Home onOpen={(id) => navigate(`doc/${id}`)} />
        )}
      </main>
    </div>
  );
}
