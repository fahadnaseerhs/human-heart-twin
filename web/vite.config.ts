import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { bundlesFolder } from "./scripts/bundle-files.mjs";
import { reportFiles } from "./scripts/report-files.mjs";
import { serveBundles } from "./scripts/serve-bundles.mjs";

const web = fileURLToPath(new URL(".", import.meta.url));
const bundles = bundlesFolder().replaceAll("\\", "/");

export default defineConfig({
  plugins: [react(), serveBundles(), reportFiles()],
  server: {
    host: "127.0.0.1",
    port: 5180,
    strictPort: true,
    // Only the app's own folder: without this the whole repository is readable through /@fs.
    fs: { strict: true, allow: [web] },
    watch: { ignored: [`${bundles}/**`, "**/viewer/**", "**/dist/**"] },
  },
  preview: { host: "127.0.0.1", port: 5181, strictPort: true },
  test: { include: ["tests/unit/**/*.test.{ts,tsx}"], maxWorkers: 2, testTimeout: 20_000 },
});
