import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores(["dist", "public"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  { files: ["src/**"], languageOptions: { globals: globals.browser } },
  { files: ["scripts/**", "tests/**", "*.config.{js,ts}"], languageOptions: { globals: globals.node } },
);
