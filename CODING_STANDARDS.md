# Coding Standards and Practices

This document combines established conventions for the Mandela General Stores
application with broader recommended practices. Recommendations should be
applied in ways that fit the current vanilla JavaScript, browser-only
architecture; they do not automatically require new frameworks or tooling.

## 1. Project and architecture

- Keep the application a static, offline-first PWA. The browser runs the app;
  there is no server-side application or root build step.
- Use the existing stack: vanilla JavaScript (ES2020), HTML, CSS, IndexedDB,
  Firebase Firestore, and the Service Worker Cache API.
- JavaScript files are classic scripts that share browser globals. Preserve
  their load order and check both the feature script and `app.js` before moving
  or redefining shared behavior.
- Keep code in its established area:
  - `app.js`: shared state, storage, business workflows, and atomic local sync
    persistence adapters.
  - `plugins/sync-core/`: always-on Firebase sync orchestration, loaded before
    `app.js`.
  - `Inventory/`: inventory markup, navigation, item forms, planning, and styles.
  - `Sales/`: sales markup, sale flows, history, and styles.
  - `sw.js`: offline caching and background sync.
- Preserve existing public function names and `window` exports used by inline
  HTML event handlers.
- Follow surrounding naming and formatting conventions. The repository has no
  root ESLint, Prettier, or EditorConfig configuration; do not introduce a
  second style system without a project decision.

## 2. JavaScript and UI conventions

- Prefer existing helpers and patterns over duplicate utilities.
- Use `UI.el()` for null-safe element lookup.
- Use `toast(message, type)` for user feedback and `_overlay` for blocking,
  longer-running operations.
- Use `fmt()` for currency/integer formatting and `fmtN()` for plain integer
  formatting.
- Escape user-controlled strings with `escapeHtml()` before inserting them into
  `innerHTML`. Prefer text APIs such as `textContent` when markup is unnecessary.
- Validate inputs at boundaries and preserve explicit error messages. Do not
  present failed or incomplete work as successful.
- Keep comments limited to non-obvious behavior and important invariants.
- Avoid logging credentials or sensitive business/customer data.

## 3. IndexedDB and local data

- IndexedDB is the offline source of truth. Use the shared helpers for ordinary
  CRUD:

  ```js
  dbAll("items");
  dbGet("items", id);
  dbAdd("items", record);
  dbPut("items", record);
  dbDelete("items", id);
  ```

- Do not use raw IndexedDB for routine CRUD when the shared helpers are
  appropriate. Use explicit transactions when multiple related writes must be
  atomic.
- A schema change requires incrementing `DB_VER` and adding a migration in
  `initDB()`'s `onupgradeneeded` handler. Preserve existing user data and test
  migration behavior.
- Keep application data, sync metadata, and the durable outbox consistent. For
  syncable local changes, persist the record and its outbox mutation atomically
  where the write path supports it.
- Use `sync_dead_letters` for failures that cannot be retried indefinitely.
  Never remove the original queued mutation unless its archival/recovery path
  succeeded.

## 4. Business data invariants

- **Track Stock:** `isRecord = false`; stock is tracked and reduced by sales.
- **Record Only:** `isRecord = true`; stock remains zero and sales do not deduct
  inventory.
- **Footwear:** `isShoe = true`; stock belongs to `shoe_sizes`, not the parent
  item. Each shoe needs size records. Different sizes may share a product code;
  size identity must be retained when finding duplicates.
- **Variants:** non-shoe variants remain distinct when their variant/size
  differs.
- **Sales:** `date` is the transaction timestamp; `businessDate` identifies the
  trading day. Distinct transaction timestamps represent distinct sales.
- **Business days:** preserve the `OPEN` → `CLOSED` → `LOCKED` lifecycle and its
  restrictions.
- Preserve audit and accounting history. Do not remove stock movements,
  financial history, or sales as a shortcut to changing current stock.

## 5. Firebase sync

- Local mutations enter the durable `sync_queue`; ordinary pushes drain this
  outbox rather than re-uploading every unchanged local record.
- Use deterministic Firestore document IDs so retries are idempotent.
- Represent deletes as tombstones; do not physically remove cloud records when
  doing so would lose deletion history or allow resurrection during pulls.
- Preserve sync metadata such as `_syncVersion`, `_syncClient`,
  `_syncUpdatedAt`, `_syncMutationId`, and `_hlc`. Compare mutations using the
  established conflict-resolution rules.
- Keep queue replacement crash-safe: persist a newer mutation before pruning an
  older queued mutation.
- Keep acknowledgement of an uploaded queue entry atomic with its progress
  checkpoint.
- Coordinate foreground work with `navigator.locks`, the IndexedDB lease, and
  the existing BroadcastChannel notifications. A busy or lost lease must not
  be reported as a successful full sync.
- Keep pull checkpoints and collection cursors monotonic and environment
  specific. A cursor must not advance before the records it covers are safely
  applied.
- Treat browser background sync as best-effort. Foreground sync, realtime
  listeners, and retry/recovery paths are still required.
- Preserve clear separation between Production and Staging collections and
  local databases. Development is local-only and must not connect to Firestore.
- `types` and `photos` are local-only; do not add them to cloud sync without an
  explicit data-model decision.
- Test interrupted operations at important boundaries: before upload, after
  cloud success but before local acknowledgement, during a retry, and during a
  lease handoff.

## 6. PWA and release management

- Keep `APP_VERSION` in `app.js` aligned with `version.json`.
- Version Development seed data independently. Update `DEV_SEED_DATA_VERSION`
  and `version.json` when seed fixtures change.
- Bump the service-worker cache version on every deploy. Keep this value
  separate from the user-facing app version.
- Preserve the service-worker strategy:
  - App files: network first, with cache fallback.
  - Firebase SDK files: separate cache.
  - Live Firestore/Firebase APIs: network only; do not cache live data.
- Keep Production and Staging service-worker behavior in sync.
- There is no root build step. Validate the checked-in files directly before
  deployment.

## 7. Testing and verification

- Add focused regression tests for behavior changed or bugs fixed; avoid tests
  that merely restate constants or language behavior.
- Use the existing Node test files and built-in test runner. For example:

  ```powershell
  node --test tests/background-sync.test.js tests/sync-progress.test.js
  node --check app.js
  node --check sw.js
  ```

- Test both Production and Staging for mirrored behavior.
- For sync changes, verify data correctness as well as status/progress:
  retryability, idempotency, queue retention, tombstones, cursor advancement,
  and no false success on partial or busy work.
- For UI changes, validate the actual interaction and responsive behavior in
  the browser when practical.
- Run `git diff --check` and inspect the final diff before delivery.

## 8. Environment and deployment

- Production uses the `InventoryApp` database and unprefixed Firestore
  collections.
- Staging uses a separate database and the `stage_` Firestore prefix.
- Development uses `InventoryApp_dev` and does not sync to Firestore.
- Deployment is through the existing GitHub Pages workflow. Confirm release
  versions, cache version, mirrored Staging files, and migration requirements
  before publishing.

## 9. Current version references

At the time this document was written, the source reports:

- `DB_VER = 19`
- `APP_VERSION = "1.3"`
- Service-worker cache version `2026.12.17.13`

These are current values, not permanent standards. Update the source and
documentation together when they change. Older numeric examples in
`CLAUDE.md` and `ARCHITECTURE.md` are inconsistent and should not be used as
authoritative version values until those documents are reconciled.

## 10. Core design principles

Apply these principles pragmatically; they are guides for decisions, not a
reason to add unnecessary abstractions:

- **SOLID:** keep responsibilities focused; extend behavior without breaking
  existing contracts; keep interfaces small; and avoid coupling business rules
  to concrete storage or UI details.
- **DRY:** maintain one authoritative implementation for each business rule or
  piece of knowledge.
- **KISS and YAGNI:** choose the simplest reliable solution and avoid building
  speculative features.
- **Separation of concerns:** keep UI, business rules, persistence, and sync
  responsibilities distinct even when they share classic-script globals.
- **Composition over inheritance:** prefer small helpers and explicit
  collaboration over deep inheritance structures.
- **High cohesion, low coupling:** keep related behavior together and limit
  dependencies between features.
- **Least surprise:** names, return values, and side effects should match what a
  caller would reasonably expect.
- **Fail fast:** validate assumptions and inputs early; do not continue with
  invalid or incomplete state.
- **Single source of truth:** define ownership for values such as stock,
  footwear sizes, prices, and sync identity. Reconcile derived values instead
  of letting multiple copies drift.
- **Command-query separation:** where practical, distinguish operations that
  change state from functions that only read or calculate values.
- **Immutability by default:** avoid mutating shared objects unexpectedly;
  mutation is appropriate where the existing IndexedDB and sync helpers require
  it, but should be explicit.
- **Idempotency:** retrying an operation should not create duplicate sales,
  stock movements, or cloud documents. This is essential for offline sync.

## 11. Style and readability

- Choose descriptive names such as `calculateDailyProfit`; use boolean names
  that read as questions, such as `isDeleted` or `hasStock`.
- Follow existing casing: camelCase for JavaScript functions and variables,
  UPPER_SNAKE_CASE for established constants, and the surrounding CSS naming
  style. Use PascalCase for classes if classes are introduced.
- Prefer named constants to unexplained numeric or string literals.
- Keep functions focused and at a consistent level of abstraction. Prefer early
  returns over deeply nested branches.
- Keep parameter lists manageable; group related optional arguments into an
  options object when that improves clarity.
- Comments should explain why a non-obvious choice exists, not narrate the code.
  Remove obsolete commented-out code and dead code.
- Avoid abbreviations unless they are widely understood.
- A formatter and linter can improve consistency, but none is configured at the
  repository root today. Introducing tools such as Prettier or ESLint should be
  a separate, deliberate project decision.

## 12. Error handling

- Do not silently swallow errors. Handle an error where the code can recover,
  notify the user, or add useful context; otherwise propagate it.
- Include actionable context in errors, such as the operation and affected
  record, without exposing secrets or unnecessary personal/business data.
- Validate user input, imported files, API responses, and sync payloads at their
  boundaries.
- Distinguish expected conditions (for example, offline or validation errors)
  from programming faults.
- Show users a clear next action rather than a raw stack trace.
- Release locks, timers, transactions, and other resources in `finally` blocks
  where applicable.
- Retry only idempotent operations. Use bounded backoff and retain the durable
  mutation when a retry or recovery write fails.

## 13. Data integrity and security

- Use stable, globally unique cloud identities for records. Local
  auto-increment IDs may be useful inside one IndexedDB database, but must not
  be treated as cross-device identities. Cross-device relationships need a
  stable key and a migration plan.
- Enforce uniqueness using the actual business identity. For products this may
  be a compound key: code plus variant, and footwear size where applicable.
  Do not merge distinct sizes merely because code, name, or price matches.
- Validate required fields, types, and ranges before writes. Business
  exceptions—such as record-only sales, unknown costs, or permitted discounts—
  must be explicit rather than accidentally rejected.
- Normalize codes consistently before comparing them. Keep normalization
  aligned across local validation, duplicate detection, and Firestore identity.
- Avoid binary floating-point errors in money calculations. Prefer integer
  minor units where compatible with the existing data model; otherwise
  centralize decimal parsing and rounding.
- Store timestamps consistently in UTC/ISO 8601 and convert to local time only
  for display.
- Treat totals, cached quantities, and other derived data as recomputable.
  Update or reconcile them whenever their source records change.
- Use IndexedDB transactions for related changes. Preserve referential
  integrity among items, sizes, sales, and stock movements.
- Use tombstones for syncable deletion and retain an audit trail of important
  business changes. Purge only through a deliberate, tested retention policy.
- Test schema migrations and restore paths against a copy of data before
  applying them to live data.
- Never trust client-side UI checks as authorization. Enforce access through
  Firebase Security Rules or another trusted boundary. A Firebase API key in
  browser code identifies the project; it is not an authorization secret.
- Apply least privilege, use HTTPS, avoid committing actual secrets, and never
  log PINs, tokens, or full personal data. Escape untrusted output and consider
  a Content Security Policy compatible with the app's current inline handlers.
- Keep dependencies updated and audit them if dependencies are added. The
  application currently has no root package/dependency workflow.

## 14. Test practices

- Follow a test pyramid: many focused unit tests, fewer integration tests, and
  a small number of end-to-end tests for critical flows.
- Test observable behavior rather than private implementation details whenever
  practical.
- Keep tests independent, repeatable, and deterministic. Control clocks,
  randomness, network calls, and ordering when they affect a test.
- Structure tests as Arrange, Act, Assert.
- Cover meaningful boundaries: empty data, zero, invalid values, large inputs,
  duplicates, offline recovery, concurrent edits, and interrupted operations.
- Add a regression test for each confirmed defect. For changes to money, stock,
  migrations, and sync, prioritize correctness and data retention over raw
  coverage percentages.
- Test imports, migrations, and restores with isolated copies of data. Keep
  test records and test environments separate from Production.

## 15. Architecture and maintainability

- Keep business rules in one authoritative place rather than duplicating them
  across UI handlers.
- Preserve the current boundaries between UI, shared services, IndexedDB, and
  sync. Dependency injection or schema-validation libraries may help in future
  work, but should not be added without a clear need and migration plan.
- Document important architectural decisions and data-model changes close to
  the code.
- Pin and review dependencies if the project adopts them; remove dependencies
  that are no longer used.
- TypeScript strict mode or runtime schemas could be considered in a future
  modernization, but the current app is vanilla JavaScript with no build step.

## 16. Performance, documentation, and operations

- Measure before optimizing. Index fields used by IndexedDB queries and avoid
  unnecessary full-store scans or N+1 reads in hot paths.
- Paginate or bound large histories and reports; avoid loading an unbounded
  number of sales into memory.
- Cache deliberately and define how cached data is refreshed or invalidated.
- Debounce high-frequency search or UI actions, but do not debounce durable
  business writes in a way that risks data loss.
- Document setup, test, deploy, data-model, backup, restore, and incident
  procedures. Update documentation with the code when behavior changes.
- Keep logs useful for diagnosis, with levels and enough environment/device
  context, while excluding secrets and unnecessary personal data.
- Maintain Production, Staging, and Development isolation. Test backups by
  restoring them periodically rather than assuming that a successful export
  guarantees a successful restore.
- Small focused commits, clear commit messages, code review, a deployable main
  branch, release tags, and automated checks are recommended workflow practices.
  They are not currently enforced by a root CI configuration.

## 17. Backup-audit safeguards

The supplied notes described possible duplicate, identity, and reconciliation
problems in a production backup. Exact product names, amounts, and record counts
are intentionally omitted from this repository document. Verify any
backup-specific finding against a protected copy before taking action.

- Use one stable cloud identity per logical record. Do not derive a new cloud
  identity when a user edits a record's code or name. Ensure related sales and
  stock movements refer to stable cross-device identities, not only local
  auto-increment IDs.
- Create a sale ID once at sale creation and reuse it for edits, retries, and
  migrations. A retry or restore must not clone a sale under a new ID.
- Check for duplicates using normalized business identity and all required
  variant dimensions. For footwear, include size; for other items, include
  applicable variants. Do not use name/code/price alone when that would merge
  valid variants.
- Keep `fbId`, tombstone state, HLC/version metadata, and mutation IDs
  consistent across every write path and syncable collection.
- Recompute derived parent quantities and totals from authoritative size or
  transaction records, or surface a clear integrity warning when values
  disagree.
- Give bulk migrations a dry-run mode, before/after counts, a recoverable
  backup, and stop conditions for unexpected changes.
- Exercise synchronization on multiple isolated devices: edit while offline,
  make competing changes, reconnect, and confirm deterministic conflict
  resolution and intact relationships.
- Require meaningful item descriptions and explicit variants. Any hard
  uniqueness rule must respect footwear sizes and valid product variants.
- Warn on unusual sale quantities or totals using a reviewed threshold; do not
  silently reject legitimate transactions based on an arbitrary constant.
- Keep test data out of Production. Migrate legacy fields to one canonical
  field through a tested compatibility path rather than allowing two sources
  of truth indefinitely.
- Deduplicate repeated restock reminders or wishlist entries using a stable
  item identity and an explicit merge policy.
- Review stale open business days and reconcile them with the operator before
  locking or changing historical records; do not bulk-close records solely
  because a count appears unusual in a backup.

## 18. TypeScript standards (if the project adopts TypeScript)

TypeScript is not currently used by the root application. Treat these as target
standards for a planned migration or a separately approved TypeScript component,
not as a reason to introduce a build step casually.

- Enable `strict: true`. Consider additional checks:

  ```json
  {
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noImplicitOverride": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "useUnknownInCatchVariables": true,
    "forceConsistentCasingInFileNames": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true
  }
  ```

- Run `tsc --noEmit` in CI and fail CI on type errors.
- Do not use `any`. Use `unknown` at untrusted boundaries, then validate and
  narrow it.
- Avoid type assertions and non-null assertions. Prefer guards and validated
  types. If suppression is unavoidable, use `@ts-expect-error` with a reason,
  never an unexplained `@ts-ignore`.
- Let TypeScript infer local values. Annotate public APIs and exported function
  parameters/returns where that clarifies the contract.
- Use `interface` for extendable object shapes and `type` for unions,
  intersections, and mapped types; keep one convention across the team.
- Use discriminated unions for operation states and make state switches
  exhaustive with a `never` check.
- Prefer literal unions or `as const` objects over runtime `enum` where they
  better fit the API.
- Use `readonly` and `ReadonlyArray` for values that should not be mutated.
- Consider branded types for distinct identifiers and money units so an item
  ID cannot be confused with a sale ID.
- Prefer standard utility types (`Pick`, `Omit`, `Partial`, `Record`, and
  `Required`) over duplicate declarations.
- Use `satisfies` to validate configuration while retaining literal types.
- Keep generics constrained and understandable; do not use `Function`,
  `Object`, or `{}` as substitute types.
- Validate Firestore documents, backups, and other external data at the
  boundary. A schema library such as Zod or Valibot is optional and should be
  introduced only with an approved dependency/build plan.

## 19. Modern JavaScript

These are conventions for new or substantially revised code; do not perform
unrelated mass rewrites of existing code.

- Use `const` by default, `let` when reassignment is needed, and do not add
  `var`.
- Prefer `===` and `!==`. Use loose equality only for a deliberate nullish
  check if the team accepts that convention.
- Use optional chaining and nullish coalescing where supported. Do not use `||`
  for defaults when `0`, `false`, or an empty string is a valid value.
- Prefer destructuring, spread/rest, template literals, and `Map`/`Set` when
  they make code clearer.
- Use arrow functions for callbacks and named functions for top-level
  operations that benefit from recognizable stack traces.
- Use `for...of` or array methods when clearer than index loops. Avoid
  `await` inside a loop only when work is truly independent; keep ordered or
  transaction-dependent work sequential.
- Do not mutate function arguments unless the API explicitly documents that
  behavior.
- Prefer `structuredClone()` for supported deep-copy use cases; do not use
  JSON serialization as a general deep-copy mechanism when dates, `undefined`,
  or non-JSON values matter.
- Use `Object.hasOwn(obj, key)` instead of calling an object's
  `hasOwnProperty` method.
- Do not extend built-in prototypes. Never use `eval` or `new Function`.
- Preserve this app's classic-script/global contract unless a separately
  planned migration moves it to ES modules. In new module-based code, prefer
  ES modules and named exports over CommonJS or default exports.

## 20. Asynchronous JavaScript

- Prefer `async`/`await` when it improves control flow and error handling.
- Await or return promises. Intentionally detached work must have an explicit
  error handler; do not leave accidental floating promises.
- Use `Promise.all()` for independent required work and `Promise.allSettled()`
  only when partial failure is acceptable and handled.
- Do not pass an `async` callback to `forEach`; use sequential `for...of` or
  `Promise.all(items.map(...))`, depending on ordering and transaction needs.
- Use `AbortController` for cancellable network requests and timeouts where
  supported.
- Guard against race conditions with the existing lock/lease helpers, a
  request identity, or a disabled/in-progress UI state. Sale confirmation must
  not create duplicate sales on double submission.
- A global `unhandledrejection` handler and error tracking may supplement
  local handling, but must not replace handling errors at the operation that
  can recover or notify the user.

## 21. Error and result types

- Throw `Error` instances or subclasses, not strings or plain objects.
- In TypeScript, treat caught values as `unknown` and narrow before reading
  error fields. In JavaScript, check values before assuming they have
  `.message`.
- Preserve the original cause when wrapping an error, where supported.
- A `Result` union can make expected failures explicit in pure domain logic;
  it is optional and should not be layered onto existing APIs without a clear
  benefit.
- Keep expected validation/offline outcomes distinct from unexpected
  programming or storage failures.

## 22. Numbers, money, and dates

- Validate numeric inputs with `Number.isFinite()` and, when needed,
  `Number.isInteger()`. Avoid global `isNaN()`.
- Pass a radix to `parseInt()` or use `Number()` when appropriate.
- Represent money in integer shillings or minor units where the business model
  allows it. If the current schema requires decimal values, centralize
  conversion and rounding and test split payments for cent/minor-unit drift.
- Store timestamps in UTC/ISO 8601. Use `Intl.DateTimeFormat` for display.
- Calculate `businessDate` in one shared helper using the explicit
  `Africa/Nairobi` business timezone; do not derive it implicitly from UTC or
  the device's timezone.
- Use `Intl.NumberFormat` with the Kenyan locale/currency for money display
  where it matches existing UI conventions.
- Large or unusual quantity/amount warnings need an approved, documented
  threshold. Do not hard-code arbitrary limits from an example.

## 23. Tooling and CI (future adoption)

There is no root TypeScript, lint, formatting, or package-lock workflow today.
If the project adopts one, introduce it coherently and keep it consistent with
the no-build PWA deployment model.

- Consider ESLint with `typescript-eslint` strict/type-aware rules for a
  TypeScript migration, including `no-floating-promises`,
  `no-misused-promises`, `no-explicit-any`, `no-unsafe-*`,
  `prefer-nullish-coalescing`, `prefer-optional-chain`,
  `switch-exhaustiveness-check`, `consistent-type-imports`, `eqeqeq`, and
  `import/no-cycle`. Configure `no-console` as a warning if it fits the
  repository's logging practices.
- Use Prettier for formatting, separate from lint rules.
- Consider Husky and lint-staged only if their local workflow is reliable and
  CI runs the same checks.
- Use the existing Node test runner unless a new test framework provides a
  clear benefit. Vitest/Jest and Playwright are options for a future
  modernization, not current requirements.
- If packages are added, commit the lockfile, use reproducible installs such
  as `npm ci` in CI, pin a supported Node version, and review dependency
  updates.
- Validate environment configuration if server-side or build-time secrets are
  introduced. Never commit `.env` files or real credentials.

## 24. Project structure and frontend/browser practices

- Organize code around the existing features and shared services. A future
  module migration may use `features/`, `sync/`, and `shared/` boundaries,
  feature public APIs, and path aliases; do not introduce these on top of the
  current classic-script structure without a migration plan.
- Keep each file focused, and keep tests near the code or in the existing
  `tests/` directory according to the current project convention.
- Keep business logic out of DOM event handlers; handlers should validate
  presentation-level input and call the existing business/data operations.
- Use stable record identities for rendered lists, not array positions.
- Avoid `innerHTML` for ordinary text rendering; when HTML is necessary, escape
  untrusted values.
- Guard browser storage access against quota, private-mode, and unavailable API
  failures. Use explicit IndexedDB schema migrations; do not add Dexie solely
  to follow a generic recommendation.
- Keep the UI accessible: semantic HTML, labels, keyboard operation, visible
  focus, and sufficient contrast.
- Keep the service worker cache versioned, inform users when an app update is
  ready, and never cache live API responses that must be fresh.
- Monitor bundle size if dependencies or bundling are introduced; do not add
  heavy libraries for small tasks.

## 25. Server-side practices (only if a backend is added)

The current application has no application server. If one is introduced:

- Avoid blocking the event loop with large synchronous operations; stream large
  files and never use synchronous filesystem calls in request handlers.
- Validate every request body against a schema.
- Apply least privilege, rate limits, secure headers, and explicit CORS
  allow-lists.
- Shut down gracefully and close database/network resources on termination.

## 26. Applying examples to the current data model

Examples in general guides are illustrative, not the current production schema.
Before adding a validator or TypeScript model:

- Model the existing sale fields and semantics accurately, including
  `priceUsed`, `buyPrice`, `date`, and `businessDate`; do not introduce
  alternate field names without a migration.
- Use a stable Firestore document identity for cross-device relationships;
  local auto-increment IDs are not globally unique.
- Permit legitimate business cases such as record-only sales or unknown costs
  when the product rules allow them. Add quantity/price limits only after the
  business approves the rule and any exceptions.
- Treat legacy missing sync metadata as a migration/compatibility case before
  making fields mandatory in validation.
- Use schemas to validate and report imported or remote data, not to silently
  discard records that fail validation.
