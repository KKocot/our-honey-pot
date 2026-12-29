// @ts-check
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import astro from "eslint-plugin-astro";
import solid from "eslint-plugin-solid/configs/typescript";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "dist/",
    ".vercel/",
    ".astro/",
    "public/",
    ".vitest/",
    "playwright-report/",
    "test-results/",
    ".playwright-cli/",
  ]),
  js.configs.recommended,
  tseslint.configs.recommended,
  astro.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      "@typescript-eslint/no-namespace": ["error", { allowDeclarations: true }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
      // Existing hits; the control-character checks are deliberate URL filters
      "no-control-regex": "warn",
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [solid],
    rules: {
      // Existing hits; replacing innerHTML would change rendering
      "solid/no-innerhtml": "warn",
    },
  },
]);
