import { useSyncExternalStore } from "react";

export type Route =
  | { name: "home" }
  | { name: "editor"; invoiceId: string }
  | { name: "settings" };

function parse(hash: string): Route {
  const path = hash.replace(/^#/, "");
  const editor = /^\/invoice\/(.+)$/.exec(path);
  if (editor) return { name: "editor", invoiceId: decodeURIComponent(editor[1]!) };
  if (path === "/settings") return { name: "settings" };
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
