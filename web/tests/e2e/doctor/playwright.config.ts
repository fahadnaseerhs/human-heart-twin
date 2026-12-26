// Runs only the drawer tests: they start their own dev server, so no build is needed.
import { defineConfig } from "@playwright/test";
import shared from "../../../playwright.config";

export default defineConfig({ ...shared, testDir: "..", testMatch: "doctor.spec.ts", outputDir: "../../../../outputs/web-browser-tests", webServer: undefined });
