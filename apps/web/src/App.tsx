import { EditorPage } from "./editor/EditorPage";
import { HomePage } from "./home/HomePage";
import { useRoute } from "./router";
import { SettingsPage } from "./settings/SettingsPage";

export function App() {
  const route = useRoute();
  switch (route.name) {
    case "editor":
      return <EditorPage key={route.invoiceId} invoiceId={route.invoiceId} />;
    case "settings":
      return <SettingsPage />;
    case "home":
      return <HomePage />;
  }
}
