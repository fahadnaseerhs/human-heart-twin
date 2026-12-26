// Browser tests run against the built app, in the Chrome already on this machine.
import { defineConfig } from "@playwright/test";

// Another port lets two checkouts run their browser tests at once.
const port = process.env.HT_PORT || "5181";
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  outputDir: "../outputs/web-browser-tests",
  workers: 1,
  use: {
    baseURL: url,
    channel: process.env.HT_BROWSER || "chrome",
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  },
  webServer: {
    command: `npm run build && npm run preview -- --port ${port}${process.env.HT_PORT ? " --bypass-lock" : ""}`,
    url,
    timeout: 300_000,
    reuseExistingServer: false,
  },
});
