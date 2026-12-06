import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/**
 * ESLint 10 no longer ships formatting rules, so Prettier owns layout and this
 * configuration only encodes correctness and boundary rules. It lives under
 * `config/` and is selected with `--config`; `basePath` points back at the
 * repository root so the patterns below stay repository-relative.
 */
export default defineConfig([
  { basePath: ".." },
  globalIgnores([
    "**/dist/**",
    "**/.turbo/**",
    "**/.next/**",
    "**/.next-*/**",
    "**/coverage/**",
    // Ignored by Git: local logs and evidence a session left behind.
    "artifacts/**",
  ]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error",
      "no-implicit-coercion": "error",
      "no-param-reassign": "error",
      "require-atomic-updates": "error",
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"],
    rules: {
      // verbatimModuleSyntax keeps every import in the emitted output, so a
      // type-only import must say so or it becomes a runtime dependency.
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-import-type-side-effects": "error",
    },
  },
  {
    // Packages are libraries: diagnostics belong behind an injected port, not
    // on the process console.
    files: ["packages/**/*.ts", "apps/**/*.ts", "apps/**/*.tsx"],
    ignores: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "no-console": "error",
    },
  },
  {
    // Repository tooling runs on Node with no bundler and no DOM.
    files: [
      "scripts/**/*.mjs",
      "tests/**/*.mjs",
      "config/**/*.mjs",
      "prototypes/**/*.mjs",
    ],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
      },
    },
  },
]);
