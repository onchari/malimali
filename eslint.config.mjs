// npm run lint. Finds mistakes, and stops new functions from growing past the
// size of the older ones. Lower the limits when a large function is split.
import js from "@eslint/js";
import globals from "globals";

const rules = {
  ...js.configs.recommended.rules,
  "no-unused-vars": ["error", { args: "after-used", argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }],
  "no-var": "error",
  "prefer-const": "error",
  eqeqeq: ["error", "always", { null: "ignore" }],
  "no-eval": "error",
  "no-implied-eval": "error",
};

export default [
  { ignores: ["node_modules/", "Sync_UI_plugin/", "tests/sync-bench/"] },
  {
    files: ["js/**/*.js"],
    ignores: ["js/dev/**"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: globals.browser },
    rules: { ...rules, "max-lines-per-function": ["error", 150], complexity: ["error", 61] },
  },
  // Older functions that are longer. Take a file off this list once it is split; add none.
  {
    files: ["js/day/day-view.js", "js/db/{commit,migrations,schema}.js", "js/finance/ledger-entries.js", "js/inventory/save-item.js", "js/sales/transactions.js", "js/settings/sync-status.js", "js/sync/{deduplicate,pull,push,status}.js", "js/ui/photo-viewer.js", "js/wishlist/{photo-import,saved-lists-panel}.js"],
    rules: { "max-lines-per-function": ["error", 480], complexity: ["error", 118] },
  },
  // New areas keep to small functions. Add a file here once it is tidy.
  {
    files: ["js/sales/{approval,cart-lines,return-sheet,sale-amounts,scan,void-sale}.js", "js/ui/{sheets,back-button,form-sheet}.js", "js/settings/safety-check.js", "js/day/close-checks.js", "js/auth/*.js", "js/app/error-log.js", "js/db/{connection,store}.js"],
    rules: { "max-lines-per-function": ["error", 160], complexity: ["error", 35] },
  },
  { files: ["js/dev/**/*.js"], languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: globals.browser }, rules },
  { files: ["scripts/**/*.{js,mjs}", "tests/**/*.mjs", "eslint.config.mjs"], ignores: ["tests/browser/**"], languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node, ...globals.browser } }, rules },
  // Its code runs partly in the page, where the app's own functions exist.
  { files: ["tests/browser/**/*.mjs"], languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node, ...globals.browser } }, rules: { ...rules, "no-undef": "off" } },
];
