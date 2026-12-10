import landminesRecommended from "@interfere/landmines/configs/recommended.json" with { type: "json" };
import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    printWidth: 100,
    semi: true,
    singleQuote: false,
    trailingComma: "all",
    arrowParens: "always",
    endOfLine: "lf",
    sortPackageJson: false,
    sortImports: {
      groups: ["builtin", "external", "internal", "parent", "sibling", "index", "type", "unknown"],
    },
    ignorePatterns: [
      "dist/**",
      "coverage/**",
      "eval/fixtures/out/**",
      "pnpm-lock.yaml",
      ".scratch/**",
      "docs/research/**",
    ],
  },
  lint: {
    extends: [landminesRecommended],
    jsPlugins: ["./lint.config.ts"],
    plugins: ["typescript", "unicorn", "import"],
    categories: { correctness: "error" },
    options: {
      typeAware: true,
      typeCheck: true,
      reportUnusedDisableDirectives: "error",
    },
    ignorePatterns: ["dist/**", "coverage/**", "eval/fixtures/out/**"],
    rules: {
      "ultra-planning/restricted-typescript-syntax": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-non-null-assertion": "error",
      "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "typescript/ban-ts-comment": [
        "error",
        { "ts-expect-error": "allow-with-description", "ts-ignore": true, "ts-nocheck": true },
      ],
      "typescript/explicit-module-boundary-types": "error",
      "typescript/explicit-function-return-type": ["error", { allowExpressions: true }],
      "typescript/switch-exhaustiveness-check": [
        "error",
        { requireDefaultForNonUnion: true, considerDefaultExhaustiveForUnions: false },
      ],
      "typescript/strict-boolean-expressions": [
        "error",
        { allowString: false, allowNumber: false, allowNullableObject: false },
      ],
      "typescript/prefer-readonly": "error",
      "typescript/promise-function-async": "error",
      "typescript/require-array-sort-compare": "error",
      "typescript/no-floating-promises": "error",
      "typescript/no-unnecessary-condition": "error",
      "typescript/no-unnecessary-type-parameters": "error",
      "typescript/no-unsafe-argument": "error",
      "typescript/no-unsafe-assignment": "error",
      "typescript/no-unsafe-call": "error",
      "typescript/no-unsafe-member-access": "error",
      "typescript/no-unsafe-return": "error",
      "typescript/return-await": ["error", "always"],
      "typescript/no-import-type-side-effects": "error",
      "typescript/consistent-type-imports": ["error", { fixStyle: "separate-type-imports" }],
      "typescript/consistent-type-exports": "error",
      "no-shadow": "error",
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "all" },
      ],
      eqeqeq: ["error", "always"],
      "no-console": ["error", { allow: ["error", "warn"] }], // stdout is the MCP stdio channel
      "no-param-reassign": "error",
      "prefer-const": "error",
      "object-shorthand": "error",
      "no-implicit-coercion": "error",
      "import/no-default-export": "error",
      "import/no-cycle": "error",
      "unicorn/filename-case": ["error", { case: "kebabCase" }],
      "unicorn/max-nested-calls": "error",
    },
    overrides: [
      {
        files: ["*.config.ts"],
        rules: { "import/no-default-export": "off" },
      },
    ],
  },
  staged: {
    "*": "vp fmt --write --no-error-on-unmatched-pattern",
  },
});
