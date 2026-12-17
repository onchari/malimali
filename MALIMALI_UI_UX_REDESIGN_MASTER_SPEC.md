# MaliMali POS — Whole-App UI/UX Redesign Master Specification

**Product:** Mandela General Stores offline-first POS PWA
**Status:** Design target for the existing application
**Scope:** Visual and interaction redesign of current screens; no new business modules

This specification turns the supplied redesign brief into an implementation guide for the existing application. It complements [DESIGN.md](./DESIGN.md), which documents product behavior, and [ARCHITECTURE.md](./ARCHITECTURE.md), which documents implementation and data flows.

## 1. Product and design goals

Make the application feel like one professional, modern retail platform across phones, tablets, and desktops while retaining its familiar green brand and fast shop-floor workflows.

The redesign must:

- Keep all current screens and workflows available to the roles that can currently access them.
- Preserve offline-first operation, IndexedDB data, Firebase sync, business-day rules, and financial calculations.
- Make common actions easy to find and touch, especially selling, searching stock, recording a day, and checking sync status.
- Use responsive layouts designed for each device class rather than shrinking a desktop layout.
- Improve hierarchy and readability without turning every section into a separate card.
- Avoid fake or sample business data in production UI.

## 2. Scope

### Included existing screens and states

- Login and access/session states.
- Dashboard and its date filters, summaries, and purchase-budget view.
- Inventory browsing, filters, stock controls, item details, Add/Edit, restocking, footwear sizes, wishlist/planning, and photo import.
- Sales item search, sale entry, quick sale, cart, receipt options, and sales history/detail/edit/export flows.
- Customer directory, customer details, and existing customer account/transaction flows.
- Operations, including business-day open/close/lock and reconciliation, plus Finance.
- Settings, including existing units, shop configuration, AI configuration, Firebase environment, update, recovery, and diagnostics controls.
- Header sync indicator, expandable sync status panel, and Sync Management.
- Shared dialogs, sheets, toasts, loading, empty, offline, error, and confirmation states.

### Explicitly out of scope

This is not approval to add new business features or data models. Do not introduce supplier directories, purchase orders, goods-received workflows, returns, quotations, new report families, user/role administration, audit-log screens, remote device management, or a new notification center as part of this redesign. Existing wishlist supplier fields and existing reports remain in scope only where they already exist.

Do not change authentication, permissions, sale/stock calculations, finance semantics, IndexedDB schema, Firestore collections, or sync/recovery behavior to achieve a visual result.

## 3. Experience principles

1. **Operational clarity:** show the next useful action and the current state without unnecessary copy.
2. **Local-first confidence:** clearly distinguish saved locally, waiting to sync, syncing, synced, and failed.
3. **Consistent components:** reuse the same headings, buttons, fields, badges, cards, tables, tabs, and dialogs.
4. **Responsive by intent:** preserve the information hierarchy while changing layout at phone, tablet, and desktop sizes.
5. **Calm visual language:** green identifies primary actions and healthy states; warning, error, and information colors are reserved for their semantic meanings.
6. **Progressive detail:** summaries first; detailed records and diagnostics remain available without crowding the default view.
7. **Accessible and forgiving:** controls are keyboard-operable, touch-friendly, labeled, and clear about destructive actions.

## 4. Design system

### 4.1 Color tokens

Use semantic CSS custom properties as the single source of truth. Suggested canonical values:

| Token | Value | Use |
|---|---|---|
| `--color-primary` | `#008F55` | Brand surfaces, selected navigation, healthy status |
| `--color-primary-action` | `#007A49` | Filled actions and small green text on light surfaces (contrast-safe) |
| `--color-primary-container` | `#E6F5ED` | Selected/soft green surfaces |
| `--color-background` | `#F5F7F6` | App canvas |
| `--color-surface` | `#FFFFFF` | Cards, fields, menus, dialogs |
| `--color-text` | `#172B24` | Main text |
| `--color-text-muted` | `#64756D` | Supporting text |
| `--color-divider` | `#E8ECEA` | Dividers and subtle outlines |
| `--color-warning` | `#D99A00` | Pending or attention-needed state |
| `--color-error` | `#D32F2F` | Failed, destructive, or blocking state |
| `--color-info` | `#1976D2` | In-progress and informational state |
| `--color-neutral` | `#6B7771` | Offline or unavailable state |

Use color with text, icons, or shape to communicate status; never rely on color alone. Red is not a decorative or alternating row color.

### 4.2 Typography

Use Inter with locally bundled font files and an appropriate license if the font is added. Do not make a remote font/CDN request a runtime requirement. Until local font assets are available, use the existing system sans-serif stack.

| Element | Target |
|---|---|
| Page title | 22 px / 700 |
| Section heading | 18 px / 600 |
| Card heading | 16 px / 600 |
| Body | 14 px / 400 |
| Inputs and selects | 15 px / 400 |
| Buttons | 14 px / 600 |
| Table content | 13 px / 400 |
| Helper text | 12 px / 400 |
| KPI value | 26 px / 700 |

Use tabular numerals for currency, quantities, and dates where the current font stack supports them. Avoid tiny uppercase labels for important data.

### 4.3 Spacing, shape, and elevation

- Use a 4 px base spacing unit; common gaps are 8, 12, 16, 20, and 24 px.
- Page gutters: 16 px on phones, 20–24 px on tablets, 24–32 px on desktop.
- Standard card radius: 12–16 px. Reserve larger sheet/dialog radii for mobile bottom sheets.
- Buttons and fields: 12 px radius, 48 px minimum height, and at least 48 × 48 px for icon-only touch controls.
- Use subtle borders and low-elevation shadows; avoid nested cards and excessive gradients.
- Keep icon style, stroke/weight, and size consistent; standard icons are 20–24 px.

### 4.4 Tables and lists

- Do not use alternating/striped row backgrounds.
- Use one quiet surface, clear column headings, restrained dividers, and a distinct selected/pressed state.
- On narrow screens, prioritize essential fields and use compact cards or a deliberate stacked layout instead of forcing horizontal scrolling.
- Keep row actions discoverable and touch-sized; preserve sorting, filtering, and selection behavior that already exists.

## 5. Responsive application shell

### 5.1 Breakpoints

Use these target ranges unless a screen requires a measured exception:

| Range | Layout intent |
|---|---|
| Below 600 px | Phone: one main content column, compact header, bottom navigation |
| 600–899 px | Tablet: navigation rail or compact bottom navigation, 1–2 content columns |
| 900–1199 px | Small desktop: collapsible sidebar, flexible content grid |
| 1200 px and above | Large desktop: sidebar and wider multi-column work areas |

Test intermediate widths as well as breakpoint boundaries; do not assume one device width represents a whole range.

### 5.2 Navigation and header

- Keep navigation limited to modules that exist in the application: Dashboard, Inventory, Sales, Customers, Operations, and Settings, subject to the user's existing access.
- Phone navigation shows four or five primary destinations and places remaining accessible destinations in a clearly labeled “More” menu/sheet. Reuse existing routes and role checks; do not expose hidden destinations through the new menu.
- Tablet navigation uses a compact rail or bottom bar appropriate to available width.
- Desktop uses a grouped, collapsible sidebar without adding new modules.
- Keep the business identity, current user/profile action, and compact sync indicator in the shared header.
- The sync indicator opens the sync panel only when explicitly activated. A background status update must not open it.
- The header/profile action is icon-led to preserve space; provide an accessible name and tooltip.
- Do not add a decorative AI icon to the shell or navigation. Existing AI configuration remains within Settings.

### 5.3 Page frame

- Every primary screen has a consistent page title and supporting context where useful.
- Place the primary action beside the title on wide screens and keep it reachable on phones.
- Align page content, search, filters, and cards to one shared gutter.
- Reserve space for fixed navigation and device safe areas; content must remain scrollable to its final action.
- Never solve overflow by clipping important content or hiding horizontal overflow without fixing the layout.

## 6. Screen-by-screen requirements

### 6.1 Login and session states

- Keep the existing PIN-based flow and user access behavior.
- Present a focused sign-in surface with a clear title, PIN input, submit action, validation feedback, and keyboard support.
- Provide understandable states for invalid PIN, expired session, and loading without exposing credential details.

### 6.2 Dashboard

- Start with a clear Dashboard title and the existing period controls.
- Present the existing business summary and purchase-budget information in a responsive hierarchy: key metrics first, then supporting trends/sections.
- Preserve the current meaning and calculation of every metric; label cash, revenue, profit, and stock values distinctly.
- Ensure cards wrap into fewer columns on smaller screens and do not become narrow, unreadable tiles.
- Empty data must produce a useful empty state, not invented totals or sample transactions.

### 6.3 Inventory and product details

- Keep the stock list as the primary inventory workspace, with search, category controls, and existing stock filters easy to reach.
- Keep category filters collapsed by default; preserve the working Scan action and the existing Import and Add workflows.
- Use a structured table/list on desktop and a compact, readable list/card presentation on phones.
- Prioritize item name/code, category or variant, stock quantity/status, and price information. Avoid horizontal page scrolling.
- Keep status indicators semantic and text-readable. Do not use striped rows.
- Product details should organize existing product identity, category, prices, quantity, variants/footwear sizes, and available actions into clear sections.
- Preserve separate footwear-size stock semantics; do not imply that parent-item quantity is the source of footwear stock.
- Add/Edit and restock forms should group related fields, keep validation beside the relevant field, and maintain current save/cancel behavior.
- Preserve wishlist, saved purchase planning, stock monitoring, and photo-import review flows. Import candidates remain reviewable before commit.

### 6.4 Sales and checkout

- Make product search and the existing sale entry path the default Sales experience.
- Keep Sell and History as clear related tabs; show the current cart count/action without displacing item search.
- Preserve existing quick sale, tracked-stock, record-only, footwear-size, payment-method, split-tender, and business-day rules.
- The cart must clearly show selected items, quantities, line totals, overall total, and the next checkout action.
- On desktop, use available width for a product-selection/cart split only where it improves the current workflow; on phones, use a single-column flow with a persistent or clearly repeated total/action.
- Receipt choice and completion feedback must remain clear and must not imply a sale succeeded before persistence succeeds.
- Sales history should make date range, payment filter, totals, details, and existing export/edit actions discoverable. Keep narrow layouts readable without page-level horizontal scrolling.

### 6.5 Customers

- Present a consistent page title, Add Customer action, search field, and readable customer list.
- Customer rows/cards should show the name, available contact detail, and balance state without making color the only balance indicator.
- Customer detail should summarize existing account information and expose current transaction/payment actions in a clear order.
- Preserve all current customer record, credit, ledger, and transaction rules; do not add credit limits or statements unless they already exist.
- Provide useful empty and no-search-results states.

### 6.6 Operations and business day

- Give the Operations page a consistent heading and clear Day/Finance navigation.
- Make the current business date and lifecycle state (OPEN, CLOSED, LOCKED) prominent.
- Explain the next available action and disable or hide actions that existing business rules prohibit.
- Present open/close/reconciliation steps in a logical sequence with counts and review details before finalization.
- Make irreversible close/lock actions explicit and confirm before execution.
- Preserve automatic handling of past open/closed days and all existing edit restrictions.

### 6.7 Finance

- Distinguish money movement categories and their effect on the business-day view.
- Show existing summaries, filters, and transaction entry/review in a clear hierarchy.
- Keep revenue, profit, cash movement, investments, expenses, and withdrawals semantically distinct; do not make capital movement appear to be sales revenue.
- Preserve current calculations, reconciliation data, and date filtering.
- Forms should explain required amount/type/description fields and report save failures explicitly.

### 6.8 Settings and Sync Management

- Organize existing settings into labeled sections with consistent spacing and a restrained use of cards.
- Make environment selection unmistakable, especially when using development data.
- Separate ordinary preferences from sync, recovery, and destructive actions.
- Clearly warn before local restore or any action that replaces data; explain the actual scope of the operation.
- Keep Sync Management available through Settings and preserve its current local-only diagnostics and recovery capabilities.
- The sync panel should remain concise, hidden until opened, wrap at all supported widths, and never require horizontal scrolling.
- Use these sync semantics: **Synced—green; syncing—blue; pending/attention—amber; failed—red; offline—neutral gray**. Use explicit wording as well as color.
- Show actual available stage/progress details and errors; never invent completion percentages, remote-device health, or sync history.

## 7. Shared interaction patterns

### Forms and actions

- Use one visual treatment for text fields, selects, date controls, checkboxes, and validation.
- Label every input; placeholders are examples, not substitutes for labels.
- Keep primary and secondary actions visually distinct and consistently ordered.
- Disable duplicate submission while an action is pending and provide clear success/failure feedback.
- Icon-only actions require an accessible name, a tooltip where practical, and a touch target of at least 48 × 48 px.

### Sheets, dialogs, confirmations, and feedback

- Use bottom sheets for phone-sized contextual forms and dialogs/panels on larger screens, without changing their underlying workflow.
- Keep dialog width readable; preserve keyboard focus and return focus to the initiating control on close.
- Confirm destructive or irreversible actions with specific wording and a clear cancel path.
- Use toasts/snackbars for brief results; keep detailed errors and recovery actions in the relevant screen.

### Empty, loading, offline, and error states

- Empty states explain what is absent and offer a relevant existing next action.
- Loading states communicate progress for real work; use lightweight placeholders only where they improve perceived loading.
- Offline states explain that work is local and pending synchronization when applicable.
- Error states state what failed and provide a safe retry or recovery path where one exists.
- Never display a success-shaped fallback for failed persistence or sync.

## 8. Accessibility and quality requirements

- Meet WCAG AA contrast for normal text and essential controls.
- Support keyboard navigation and a clearly visible `:focus-visible` state.
- Use semantic headings, buttons, labels, tables, and live status announcements where appropriate.
- Respect `prefers-reduced-motion`.
- Ensure touch targets are at least 48 × 48 px where practical, with adequate spacing between destructive and safe actions.
- Do not communicate status only through color, animation, or icon shape.
- Verify that fixed headers, sheets, and bottom navigation do not obscure focused controls or form errors.

## 9. Offline, performance, and implementation constraints

- Keep the existing vanilla JavaScript, static PWA, IndexedDB, Service Worker, and Firebase architecture.
- Treat IndexedDB as the operational local store; visual work must not delay, reorder, or bypass existing atomic persistence and sync-queue writes.
- Do not introduce new runtime APIs, remote font dependencies, or large UI frameworks for styling.
- Keep images and fonts local if introduced; preserve image compression and local-only photo behavior.
- Preserve script order, inline handler exports, and role-based visibility.
- Keep JavaScript business logic unchanged unless a directly required interaction cannot be expressed through existing handlers; any such exception requires a separate scoped change and regression tests.
- When deployed UI assets change, update the existing service-worker cache/version mechanism as required by the repository.

## 10. Implementation steps

Implement in small, reviewable phases. Finish the verification gate for each step before starting the next. Treat the current working tree and the latest approved Inventory/Sync decisions as source of truth; preserve unrelated local edits.

### Step 0 — Baseline and screen inventory

1. Record the current branch/worktree state and do not overwrite or revert unrelated changes.
2. Map each currently reachable screen, sub-tab, role restriction, and primary workflow against the running application.
3. Capture reference states at phone, tablet, and desktop widths, including empty, populated, offline, and active-sync views where safely available.
4. Record existing test commands and run the relevant baseline suite before changing shared styles.

**Gate:** the screen list, role visibility, existing handlers, and baseline test result are known. Do not design new navigation destinations.

### Step 1 — Resolve design tokens and shared primitives

1. Map existing CSS variables and duplicate/overriding theme rules to the semantic tokens in Section 4.
2. Choose one canonical definition for each token; migrate related styles in small groups rather than adding another blanket override layer.
3. Standardize typography, spacing, buttons, inputs, cards, badges, tables, focus, and disabled/loading states.
4. Add a local font only if the licensed font assets are available; retain the system stack until then.

**Primary files:** [`app.css`](./app.css) and existing component stylesheets.
**Gate:** shared controls render consistently, keyboard focus is visible, and Inventory/Sales workflows still pass regression checks.

### Step 2 — Redesign the application shell

1. Align the shared header, brand, user/profile action, and sync indicator.
2. Implement the responsive navigation layout using only current, role-allowed destinations.
3. Standardize page titles, gutters, safe-area spacing, and fixed-navigation clearance.
4. Keep the sync panel explicitly user-opened; confirm background status updates never open it.
5. Keep production and staging shells consistent.

**Primary files:** [`index.html`](./index.html), [`staging/index.html`](./staging/index.html), and [`app.css`](./app.css).
**Gate:** direct navigation and role visibility are unchanged; no page or panel has horizontal overflow at the target widths.

### Step 3 — Apply the design to core work screens

Work one screen at a time; do not combine unrelated markup and business-logic changes.

1. **Dashboard:** arrange only verified current metrics and actions; document the meaning and time basis of each headline number.
2. **Inventory:** preserve collapsed category filters and current Scan/Add/Import behavior; refine stock list, details, forms, and responsive presentation.
3. **Sales:** refine item search, sale entry, cart, receipt options, and history without changing sale persistence, calculations, tender allocation, or business-day validation.

**Primary files:** shared shell and styles, [`Inventory/`](./Inventory/), and [`Sales/`](./Sales/).
**Gate after each screen:** run focused tests, verify key interactions, and compare phone/tablet/desktop layouts before proceeding.

### Step 4 — Apply the design to business-management screens

1. **Customers:** refine directory, customer detail, balances, and existing account actions.
2. **Operations:** clarify business date, OPEN/CLOSED/LOCKED state, and the next allowed action.
3. **Finance:** improve visual separation of existing finance categories and reconciliation data without changing formulas.
4. **Wishlist/planning:** refine current lists, stock monitoring, saved lists, and import review.
5. **Settings:** organize existing controls; visually separate routine preferences, environment, diagnostics, recovery, and destructive actions.

**Primary files:** [`index.html`](./index.html), [`app.js`](./app.js), [`app.css`](./app.css), and the existing feature stylesheets.
**Gate:** all existing add/edit/review/close/recovery workflows remain functional and role-gated.

### Step 5 — Complete the interaction and state catalog

1. Apply shared empty, no-results, loading, offline, error, disabled, and confirmation patterns.
2. Add the role/action, metric-definition, locale, and destructive-action requirements from Sections 13–15 to the relevant screen acceptance checks.
3. Show only states/actions supported by the current application; keep future recommendations visibly out of scope.
4. Verify that locally saved, queued, syncing, synced, and failed states are not conflated.

**Gate:** every included state has clear copy, a safe next action where one exists, and no success-shaped fallback for failure.

### Step 6 — Responsive, accessibility, and performance verification

1. Check widths 320, 360, 390, 600, 768, 900, 1024, 1280, and 1440 px, including breakpoint edges and long content.
2. Test keyboard-only use, focus restoration, screen-reader announcements, 200% zoom, 320 px reflow, touch targets, and reduced motion.
3. Validate representative large inventory and sales-history datasets; check that filtering and navigation remain responsive.
4. Verify supported browsers, install/offline/update flows, safe areas, scanner fallback, and virtual keyboard behavior.
5. Run the relevant existing tests, JavaScript syntax checks where code changed, whitespace/diff checks, and browser workflow checks.

**Gate:** all acceptance criteria in Section 11 pass; any unsupported browser is explicitly recorded rather than claimed as verified.

### Step 7 — Staging and release readiness

1. Review the final change set for accidental business-logic, role, data-schema, and sync changes.
2. Update the service-worker cache/version mechanism when deployed assets change.
3. Validate the built-in staging experience and its isolation from production data.
4. Prepare a concise change summary and known limitations.
5. Deploy or push only when separately requested; this specification alone does not authorize publishing.

**Gate:** staging passes visual and workflow checks, production data is untouched during QA, and release/version assets remain consistent.

## 11. Acceptance criteria

The redesign is complete only when all of the following are true:

### Visual and responsive

- Every included screen uses the same semantic palette, typography, spacing, control, and surface system.
- Layouts are deliberately usable at widths of 320, 360, 390, 600, 768, 900, 1024, 1280, and 1440 px.
- No primary screen, dialog, banner, table, or form creates page-level horizontal scrolling at supported widths.
- Inventory rows and other data lists are not zebra-striped.
- Primary actions, page titles, and page gutters align consistently within each breakpoint.
- Fixed navigation, sync UI, and overlays do not obscure essential content or actions.

### Behavior and data integrity

- Existing navigation and permissions remain intact.
- Existing Inventory Add, Import, Scan, filtering, details, restock, wishlist, and photo-import workflows still work.
- Existing sale, split payment, record-only, footwear, cart, history, and receipt behavior is unchanged.
- Business-day open/close/lock and reconciliation behavior is unchanged.
- Finance/customer calculations and transaction behavior are unchanged.
- Offline writes remain locally durable and queued exactly as before; no visual state falsely reports cloud completion.
- No production screen contains fabricated business records or totals.

### Accessibility and reliability

- Keyboard focus is visible and usable on every primary workflow.
- Controls have labels or accessible names; status information has text in addition to color.
- Reduced-motion preferences are respected.
- Destructive actions have clear warnings and a safe cancellation path.
- Targeted existing tests pass; new behavior receives focused regression coverage.
- `git diff --check` passes, and browser validation includes phone, tablet, and desktop layouts.

## 12. Reference and decision notes

The supplied visual links are inspiration only; do not reproduce third-party screenshots or assets. The latest approved Inventory and Sync-panel decisions in the running product remain authoritative where they are more specific than this general brief: collapsed category filters, working Scan, existing Import/Add flows, concise sync text, no sync-panel horizontal scrolling, and no striped data rows.

This specification describes the intended whole-app experience. It does not claim that every target state or layout is already implemented.

## 13. Screen-content and recommendation disposition

Use this section to distinguish visual redesign from feature development:

- **Keep/refine:** an existing workflow or data point; improve how it is arranged and explained without changing its meaning.
- **Verify first:** show it only after confirming the current app has reliable data and a working action for it.
- **Future feature:** not part of this redesign. Requires separate product approval, requirements, and implementation planning.

### 13.1 Screen content priorities

| Screen | Keep/refine | Verify first | Future feature unless already implemented |
|---|---|---|---|
| Dashboard | Existing period filters, business summary, purchase-budget view, and current sales/stock/finance indicators. Put the most useful current-day information first. | Transaction count, expense/cash-position summaries, low/out-of-stock counts, pending-sync count, recent transactions, charts, top-selling products, activity feed, and quick actions. Include only if the current data and calculations support them. | New targets, alert rules, analytics, or activity feeds that require new calculations or event storage. |
| Inventory list | Existing name/code search, category/filter controls, stock status, item/variant identity, quantities, prices, Scan, Add, Import, and existing detail/restock paths. Preserve collapsed category filters and avoid horizontal page scrolling. | Sortable columns, profit margin/stock valuation, product images, stock-movement history, bulk selection/actions, and inventory export. Confirm each value/action exists and respects current permissions. | New bulk-edit/export capabilities, saved views, or stocktaking workflows if no current handler exists. |
| Product detail | Existing identity, category, prices, stock quantity, variant/footwear-size details, and available edit/restock/sell actions. | Minimum/maximum sell price, valuation, margin, recent activity, and movement ledger; show only if the corresponding fields or records already exist. | New price-policy fields, reorder calculations, or a new movement-history service. |
| Sales and checkout | Existing product search, quick sale, cart, quantity and totals, current payment methods, split tender, business-day validation, receipt choice, and history/export flows. Keep the final total and next action prominent. | Barcode/category shortcuts, customer selection, discounts, change calculation, receipt preview, print/share, and detailed failure states. Expose only where the current workflow supports them. | New discount, payment, customer-credit, or receipt-delivery capabilities not currently implemented. |
| Customers | Existing directory/search, contact details, balance display, customer detail, and existing account/transaction actions. | Purchase/payment history and customer activity, provided those records are already available and correctly linked. | Credit limits, customer statements, new payment plans, or new account analytics. |
| Operations and Finance | Existing business-day date/status, open/close/reconciliation actions, finance entries, summaries, and current filters. Clearly distinguish sales/profit from investments, expenses, withdrawals, and cash movement. | Separate cash and M-PESA balances, opening/closing balances, cashbook views, income/expenditure reports, and profit-and-loss summaries. Use only if current records support the distinction. | New tender tracking, accounting categories, cashbook/reporting models, or financial calculations. |
| Settings and Sync Management | Existing environment, update, recovery, diagnostics, sync status, stages, queue/failure information, and local history. State clearly that device health/history is local where that is the current limit. | Processed/total counts, upload/download progress, last-success time, connection status, and retry actions; display only when the current sync state exposes reliable values and actions. | Remote device registry, cross-device health, manual conflict resolution, new retry workflows, or expanded cloud diagnostics. |

### 13.2 Workflow and state catalog

For each applicable state, explain what happened, whether the user's work was saved locally, and the next safe action. Render only states that the current workflow can actually reach.

| State | Required presentation | Disposition |
|---|---|---|
| Empty list or no search matches | Distinguish “nothing added yet” from “no results”; offer a relevant existing action or clear-search action. | Keep/refine |
| Offline with local changes | Say that the change is saved locally and awaiting sync only after local persistence succeeds. | Keep/refine |
| First Sync or normal sync running | Show the real stage and available progress; keep text concise and allow the panel to wrap without horizontal scrolling. | Keep/refine |
| Sync failure or retained operation | State that sync failed, show available diagnostic detail, and expose only a supported retry/recovery action. Never claim cloud success. | Keep/refine |
| Insufficient stock or closed/locked business day | Explain the blocking condition before confirmation and preserve the existing validation rule. | Keep/refine |
| Access restricted | Explain that the action is unavailable to this role without exposing hidden destinations or sensitive data. | Keep/refine |
| Import review/validation | Show candidate rows and validation problems before commit; do not silently create inventory. | Keep/refine |
| Save or persistence failure | Keep entered data when safe, identify the failed action, and avoid success styling or copy. | Keep/refine |
| Receipt/printing failure, payment failure, duplicate detection, or update available | Design a dedicated recovery state only if the corresponding current workflow/state exists. | Verify first; otherwise future feature |
| Undo, session/device/login history, or new approval flow | Requires new state, data, or behavior beyond presentation. | Future feature |

### 13.3 Cross-app utility recommendations

The following items from the source brief are product enhancements, not automatic requirements for a visual redesign. Keep them out of scope unless separately approved and verified:

- Global search across products, customers, and transactions.
- Central quick-action launcher or a new notification center.
- Undo for completed operations, context menus, or new approval workflows.
- Keyboard shortcut system.
- New pagination, column customization, saved filters, or bulk actions.
- New activity timeline or audit trail.
- Supplier/purchase-order management, returns, quotations, and new report families.

The redesign may improve existing search, filters, confirmation dialogs, tooltips, empty/loading/error states, and toast feedback without adding new data models or destinations.

## 14. Locale, data semantics, and expanded QA

### 14.1 Locale and business dates

- Format displayed currency as Kenyan shillings (KES) and use the application's existing number/currency helpers for consistent separators.
- Present business dates in the store's local context (Africa/Nairobi) and label date ranges clearly.
- Do not change stored timestamps, `businessDate`, date-index semantics, or reconciliation calculations as part of presentation work.
- Use explicit labels for transaction date versus business date where both appear.

### 14.2 QA additions

In addition to the general acceptance criteria, validate:

- The Dashboard does not display metrics that are unavailable or calculated with a different financial meaning.
- Inventory columns/cards preserve the same essential identity, quantity, and price information at each breakpoint; optional columns do not force page-level horizontal scrolling.
- Sales totals, payment breakdowns, customer links (where present), and receipt states match the persisted sale.
- Customer balances and finance totals match their existing records and calculation paths.
- OPEN, CLOSED, and LOCKED day states expose only the actions currently allowed by business rules.
- Sync wording accurately distinguishes local persistence from Firestore synchronization and does not imply remote device visibility.
- Each role sees only the navigation destinations and actions already permitted to that role.
- Test no-data, no-results, offline, queued, in-progress, failure, and recovery states with real application state or controlled test fixtures—never production fake data.

## 15. Permission, metric, scale, and platform contracts

### 15.1 Role and action matrix

Before implementation, record access from the current `USERS` configuration and verify both navigation visibility and the underlying action handlers. Do not copy a role list from an old document if it differs from the running configuration.

| Screen/action | Role or permission source | Visible when unavailable? | Required behavior |
|---|---|---|---|
| Top-level screen | Existing allowed-tab configuration | Follow current application behavior | Redesign must not grant access by exposing a hidden route in navigation, search, or a shortcut. |
| Add/edit/delete record | Existing role checks and workflow rules | Follow current application behavior | UI affordances and action handlers must enforce the same permission. |
| Price override or sale adjustment | Existing sale permissions, if supported | Do not imply the action is available without permission | Preserve current validation and approval behavior. |
| Day close/lock, restore, or other destructive action | Existing role checks and business-day state | Do not show as an enabled action when prohibited | Confirm the exact affected scope before execution. |
| Sync recovery/settings action | Existing Settings access and current recovery workflow | Do not expose hidden Settings actions through the Sync panel | Explain whether the operation is local-only, non-destructive, or data-replacing. |

Use the current application behavior as the source of truth for whether an unavailable action is hidden or shown disabled. Keep that choice consistent within a workflow, and test that direct invocation is also rejected where required.

### 15.2 Metric definition contract

For every dashboard or finance metric that is redesigned, maintain an implementation-facing definition before changing its presentation:

| Definition field | Required detail |
|---|---|
| Label and meaning | Plain-language explanation; distinguish sales, gross profit, expenses, cash, and stock value. |
| Source | Existing local records/fields and calculation path; do not substitute a different collection or summary. |
| Time basis | Business date, transaction timestamp, selected period, or current balance; state which is used. |
| Inclusion rules | Treatment of voided/deleted records, record-only sales, split payments, investments, expenses, and withdrawals, as applicable. |
| Empty/unknown behavior | Show zero only when the calculated value is truly zero; otherwise show a clear unavailable/unknown state. |
| Formatting | KES display, number separators, sign, rounding, and any comparison period. |

Presentation changes must not change formulas. If an existing value cannot be confidently defined, do not promote it to a headline KPI until its calculation is verified.

#### Current Dashboard definitions

These definitions describe the existing calculations that the Dashboard redesign must preserve:

| Display | Source, time basis, and inclusion |
|---|---|
| Items sold | Sum of `qty` across locally stored `sales` rows in the selected Dashboard range. Date matching uses `_historySaleDate`: `businessDate`/`business_date` first, then the sale timestamp in `Africa/Nairobi`. The Dashboard applies no additional status, item-mode, or payment-method filter. |
| Revenue, profit, and margin | Sum the existing `revenue` and `profit` fields for those same rows; margin is `profit / revenue * 100`, or zero when revenue is zero. The comparison note uses the existing previous-period range; All Time has no comparison. These are stored sale-line values, not recomputed from split tenders. |
| Sale lines and average | Count the matching `sales` rows; each row is a transaction line, not a distinct receipt. Average is revenue divided by that row count, or omitted when there are no rows. |
| Current business day | Uses the current `activeDay` status, independent of the selected sales period. When Today is selected and there are sales matching `businessDate` or the raw `date` prefix for today, its note counts those rows and sums their stored `profit`; otherwise the note describes the day state. |
| Wishlist and stock alerts | Wishlist counts local entries whose status is not `stocked`. Stock alerts count current catalogue items excluding record-only items: `displayStockQty <= 0` is out of stock; `0 < displayStockQty <= LOW_STOCK_LEVEL` is low stock. These are current-state counts, not period totals. |
| Business pool | All-time value from `_computeFinanceMovement`: cash injections/investments + stock purchases − sales cost out + sales profit − business expenses/other − personal withdrawals. Sales cost out uses `buyPrice * qty` when available, otherwise `revenue - profit`, clamped at zero. This modeled business balance is not labelled as cash on hand. |
| Purchase budget | Uses the selected active local budget. Planned spend sums eligible, unstocked wishlist estimates multiplied by quantity; purchased spend sums purchase-history totals within the budget dates; remaining is budget amount minus purchased spend. |

Currency values retain the existing `fmt` integer formatting; counts retain `fmtN`. Do not add a currency symbol or derive transaction counts from payment records as part of this visual redesign.

### 15.3 Large-data and responsiveness contract

- Validate inventory search and sales history against representative large local datasets, including the 10,000-sale scale already used by the test suite.
- Keep input and navigation responsive during filtering, sorting, and rendering; provide a real loading state when work is perceptible.
- Avoid duplicate full-list reads or unnecessary rerenders when a filter changes.
- Preserve existing date indexes, ordering, pagination, and history limits; do not add pagination or virtualization as a visual-only shortcut.
- Verify that long names, codes, prices, and error messages wrap or truncate accessibly without hiding essential values or creating page-level horizontal scrolling.
- Measure before adding caching, virtualization, or new indexing; those are performance changes and require regression validation.

### 15.4 Accessibility verification

In addition to the general accessibility requirements:

- Test reflow at 320 CSS px and browser zoom at 200%; essential actions and values must remain available.
- Announce async completion, sync state changes, and form errors through appropriate live regions without repeatedly interrupting the user.
- Associate field errors with their inputs, focus the first invalid field or an error summary after failed submission, and preserve entered values when safe.
- When a dialog or sheet opens, move focus into it; contain focus while modal; restore focus to the invoking control on close.
- Ensure controls remain usable with keyboard only and that tooltips are not the sole source of instructions.
- Verify contrast and status labels in normal, selected, disabled, warning, error, and offline states.

### 15.5 Browser and PWA validation matrix

Confirm the supported-browser policy with the product owner, then validate at least the agreed current versions of:

| Platform | Validation focus |
|---|---|
| Android phone browser | Touch navigation, scanner fallback, safe areas, offline launch, and virtual keyboard behavior |
| iOS Safari / installed PWA | Safe areas, IndexedDB persistence, camera permission/fallback, offline launch, and service-worker update behavior |
| Desktop Chrome or Edge | Sidebar, keyboard navigation, large lists, dialogs, printing where supported, and update flow |
| Desktop Firefox, if supported | Layout, form controls, IndexedDB behavior, and offline fallback |

Test a fresh install, a returning offline launch, reconnection with pending local changes, and an application update that replaces cached assets without losing local business data. A browser not included in the agreed support policy must not be presented as verified.

### 15.6 Destructive-action confirmation

Do not use a generic “Are you sure?” prompt. Before an irreversible action, state:

1. What action will occur.
2. Which local records or workflow state are affected.
3. Whether unsynced local data can be lost.
4. Whether the action can be undone.
5. The environment being affected (development or production), where applicable.

For local restore, explain that current local syncable data will be replaced by the available cloud data and that unsynced local changes may be lost. Make Cancel the safe/default choice. For non-destructive recovery such as rebuilding an outbox, explain that it rebuilds queue entries and does not replace business records. Do not describe a local restore as a full Firestore backup restore.

## 16. Visual hierarchy and interaction details

### 16.1 Action hierarchy

- Give each screen or focused workflow one visually dominant primary action.
- Style supporting actions as secondary; keep destructive actions visually distinct and separated from routine actions.
- Keep the primary action in a predictable location: beside the page title on wide screens and within easy reach on phones.
- Do not create a second competing primary action solely to fill available space.

### 16.2 Mobile action bars

- For checkout and long forms, keep the current total and/or primary Save/Continue action reachable near the bottom of the phone viewport when it improves the workflow.
- Respect safe-area insets and leave enough scroll padding so the last field, validation message, or list row can be seen above the action bar.
- Ensure sticky actions never cover bottom navigation, sheet controls, focused inputs, or content; use one coordinated fixed/sticky region rather than stacking overlapping bars.
- On desktop, place form actions in a consistent footer or near the form title instead of retaining a phone-style fixed bar.
- Use only for existing actions; do not add new checkout or form behavior through the visual redesign.

### 16.3 Status chips and badges

- Use concise text labels with a small icon and semantic color for stock, business-day, connectivity, and sync states.
- Stock wording may use “In stock,” “Low stock,” and “Out of stock” only when those states match the existing stock thresholds and rules.
- Keep badges compact and consistent in size, padding, radius, and text weight; avoid using red/green as decorative emphasis.
- Preserve a visible text label at all sizes; do not hide the only explanation behind a color or icon.

### 16.4 Search and filter feedback

- Keep filters collapsed initially where already specified, especially Inventory category filters.
- When filters are active, show a compact indication of the active selection and a clear/reset action if the existing filter behavior supports it.
- Make the current search query and no-results state apparent; clearing search must not silently clear unrelated filters.
- On phones, use a compact sheet for dense filter controls only when it preserves the existing filter choices and apply/reset behavior.
- Do not add saved filters, new filter dimensions, or filter persistence as part of this visual work.

### 16.5 Scroll and overflow behavior

- Prefer one primary vertical page scroll area. Avoid nested scroll regions unless a contained table/list or modal genuinely requires one.
- If an inner region must scroll, make its boundary and purpose clear, keep its heading/actions available, and verify touch and keyboard scrolling.
- Do not allow page-level horizontal scrolling. Reflow, wrap, or reprioritize content instead of clipping it.
- Verify long lists, open keyboards, expanded validation messages, dialogs, and bottom sheets with fixed navigation visible.

### 16.6 Component interaction states

Define and reuse visual treatments for:

| State | Requirement |
|---|---|
| Default | Clear text/action hierarchy with adequate contrast. |
| Hover | Subtle pointer feedback on hover-capable devices; do not rely on hover for essential information. |
| Focus | Visible `:focus-visible` outline that is not clipped by cards or sheets. |
| Pressed/selected | Immediate, restrained feedback that remains distinguishable from disabled state. |
| Disabled | Clearly unavailable, still readable, and accompanied by a reason when the user needs to understand the restriction. |
| Loading | Prevent duplicate submission and indicate the real action in progress without implying success. |
| Error | Use the shared error treatment and provide a safe next step where one exists. |

Respect reduced-motion preferences and avoid motion that delays routine shop-floor actions.
