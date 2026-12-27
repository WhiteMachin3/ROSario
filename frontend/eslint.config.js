// Flat config (ESLint 9) — minimal, focused rules rather than noise. Style rules
// (quotes, semicolons...) are intentionally omitted: they do not catch real bugs and
// would generate a large, low-value diff. `exhaustive-deps` is a warning, not an
// error: the code already has several effects with intentionally
// partial dependencies (with comments explaining why) — making it an error would force us to
// silence them all with eslint-disable instead of providing a useful signal.
import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "node_modules"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": "off", // several files intentionally export constants and a component (ModuleSelector, physRisk...)
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
);
