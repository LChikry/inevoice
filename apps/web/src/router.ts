import { useSyncExternalStore } from "react";

export type Route =
  | { name: "home" }
  | { name: "editor"; invoiceId: string }
  | { name: "settings" }
  /** The v3 app, development builds only (PLAN decision 19). */
  | { name: "next" };

function parse(hash: string): Route {
  const path = hash.replace(/^#/, "");
  const editor = /^\/invoice\/(.+)$/.exec(path);
  if (editor) return { name: "editor", invoiceId: decodeURIComponent(editor[1]!) };
  if (path === "/settings") return { name: "settings" };
  if (path === "/next" || path.startsWith("/next/")) return { name: "next" };
  return { name: "home" };
}

export function hrefFor(route: Route): string {
  switch (route.name) {
    case "home":
      return "#/";
    case "editor":
      return `#/invoice/${encodeURIComponent(route.invoiceId)}`;
    case "settings":
      return "#/settings";
    case "next":
      return "#/next";
  }
}

export function navigate(route: Route): void {
  location.hash = hrefFor(route);
}

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(
    subscribe,
    () => location.hash,
    () => "#/",
  );
  return parse(hash);
}
