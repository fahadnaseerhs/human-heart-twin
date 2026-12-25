import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir:"./tests", timeout:120000, expect:{timeout:25000},
  outputDir:"../outputs/browser-tests", workers:1,
  use:{baseURL:"http://127.0.0.1:5193", channel:process.env.HT_BROWSER||"chrome",
    launchOptions:{args:["--enable-unsafe-swiftshader"]}},
  webServer:{command:"node serve.mjs",env:{PORT:"5193"},url:"http://127.0.0.1:5193"}
});
