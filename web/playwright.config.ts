// Browser tests run against the built app, in the Chrome already on this machine.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  outputDir: "../outputs/web-browser-tests",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5181",
    channel: process.env.HT_BROWSER || "chrome",
    launchOptions: { args: ["--enable-unsafe-swiftshader"] },
  },
  webServer: {
    command: "npm run build && npm run preview",
    url: "http://127.0.0.1:5181",
    timeout: 300_000,
    reuseExistingServer: false,
  },
});
