import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  plugins: [react()],
  define: {
    // Recorded in every issued record (semver): the build that issued it.
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  worker: { format: "es" },
});
