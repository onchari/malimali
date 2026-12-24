# POS Application Modernisation

## Integrated Modular Architecture, Refactoring Strategy and Implementation Specification

**Document type:** Technical implementation guide\
**Target:** Existing offline-first browser POS application\
**Primary objective:** Refactor the large `app.js` into maintainable
modules while preserving existing behaviour, data, offline support and
synchronisation.

------------------------------------------------------------------------

# 1. Executive direction

The application must become a **modular monolith**: one integrated
application with clear internal boundaries.

It must not become a collection of independent mini-applications.
Inventory, sales, finance, customers, purchases, business days, reports
and synchronisation must share a consistent set of business records and
rules.

The target is:

-   One application entry point.
-   One shared local database.
-   One database migration strategy.
-   One set of authoritative business services.
-   One coordinated transaction workflow for operations that affect
    multiple areas.
-   One durable audit trail.
-   One durable synchronisation queue.
-   Clearly defined module interfaces.
-   A user interface that calls services rather than implementing
    business rules itself.

**Core principle: one business operation, one coordinated commit, one
consistent result across the application.**

This is an architectural and implementation specification. It is not
permission to rewrite the existing data model blindly. Existing database
stores, fields, indexes, IDs, migration behaviour, HTML IDs, CSS
classes, Firebase contracts and offline behaviour must be inspected and
preserved unless a separately approved migration changes them.

------------------------------------------------------------------------

# 2. Scope and expected outcome

## 2.1 What the refactor must achieve

1.  Reduce the size and complexity of `app.js`.
2.  Separate presentation, business logic, persistence and integrations.
3.  Make every module communicate through documented interfaces.
4.  Ensure sales, stock, money, customer balances and business-day
    figures cannot drift apart.
5.  Make transaction retries safe.
6.  Preserve offline-first operation.
7.  Make synchronisation recoverable and observable.
8.  Make the application easier to test, debug and extend.
9.  Preserve existing users' data.
10. Allow new features to be added without adding more unrelated code to
    the entry point.

## 2.2 What the refactor must not do

-   Do not redesign every screen at the same time as moving code.
-   Do not replace IndexedDB or Firebase without an approved migration
    plan.
-   Do not create a separate database for each module.
-   Do not duplicate business calculations in different screens.
-   Do not silently change accounting definitions.
-   Do not delete historical transactions to make totals appear correct.
-   Do not remove old functions until all their callers have migrated.
-   Do not claim a feature is complete merely because its screen
    renders.

------------------------------------------------------------------------

# 3. Review of the current application

The reviewed `app.js` is approximately 994 KB. The existing file
contains a mixture of database setup, application navigation, inventory,
footwear, sales, finance, business-ledger calculations, customer
transactions, business-day handling, reports, sync and supporting tools.

Examples of current data stores referenced in the reviewed code include:

-   `finances`
-   `sales`
-   `customer_txns`
-   `items`
-   `shoe_sizes`
-   `business_days`
-   `stock_moves`

The business-ledger code already reads several stores together to
calculate a snapshot. That is an important existing dependency to
preserve and formalise.

Before moving any function, create a verified inventory of:

-   All IndexedDB object stores.
-   All indexes and key paths.
-   Database name and version.
-   All record fields used by the application.
-   Every function that reads or writes each store.
-   Every global function exposed through `window`.
-   Every HTML inline event handler.
-   Every event listener registered by the application.
-   All Firebase collections/documents and sync identifiers.
-   Service-worker and cache behaviour.
-   All existing migrations and compatibility logic.

**Do not infer the full schema from a few code examples.** The actual
database initialisation and every write path must be inspected before
implementation.

------------------------------------------------------------------------

# 4. Target architecture

## 4.1 Architectural layers

Use five layers. Dependencies should normally point inward: screens
depend on application services; application services depend on domain
services; domain services depend on shared infrastructure contracts.

``` text
USER INTERFACE
  Pages, forms, dialogs, tables, navigation, notifications
        |
        v
APPLICATION SERVICES
  Complete sale, receive purchase, record payment,
  reverse transaction, close business day
        |
        v
DOMAIN MODULES
  Sales, inventory, footwear, stock, finance,
  customers, suppliers, business days
        |
        v
SHARED INFRASTRUCTURE
  Database, transaction manager, event bus,
  audit, outbox, validation, clock, ID generation
        |
        v
PERSISTENCE AND EXTERNAL INTEGRATIONS
  IndexedDB, Firebase, image/file storage, browser APIs
```

Reports and dashboards are read-side consumers. They must not write
business transactions.

## 4.2 Suggested folder structure

This is a proposed starting structure. The number of files can increase
as responsibilities become clearer; do not force code into a file merely
to match this tree.

``` text
src/
├── app.js
│
├── core/
│   ├── constants.js
│   ├── config.js
│   ├── state.js
│   ├── database.js
│   ├── db-migrations.js
│   ├── db-transaction.js
│   ├── validation.js
│   ├── errors.js
│   ├── ids.js
│   ├── clock.js
│   ├── money.js
│   ├── utilities.js
│   └── application-init.js
│
├── application/
│   ├── sale-workflow.js
│   ├── purchase-workflow.js
│   ├── payment-workflow.js
│   ├── stock-adjustment-workflow.js
│   ├── reversal-workflow.js
│   └── business-day-workflow.js
│
├── transactions/
│   ├── transaction-service.js
│   ├── transaction-types.js
│   ├── idempotency-service.js
│   ├── business-events.js
│   ├── outbox-service.js
│   └── audit-service.js
│
├── inventory/
│   ├── inventory-service.js
│   ├── inventory-repository.js
│   ├── footwear-service.js
│   ├── stock-ledger-service.js
│   ├── stock-valuation-service.js
│   ├── stock-monitor-service.js
│   ├── category-service.js
│   └── product-photo-service.js
│
├── sales/
│   ├── sales-service.js
│   ├── sales-repository.js
│   ├── sales-cart.js
│   ├── sales-history.js
│   └── sales-validation.js
│
├── purchasing/
│   ├── purchase-service.js
│   ├── supplier-service.js
│   └── supplier-transactions.js
│
├── finance/
│   ├── finance-service.js
│   ├── account-service.js
│   ├── business-ledger-service.js
│   ├── balance-sheet-service.js
│   ├── business-day-service.js
│   └── reconciliation-service.js
│
├── customers/
│   ├── customer-service.js
│   └── customer-transactions.js
│
├── reporting/
│   ├── dashboard-service.js
│   ├── sales-report-service.js
│   ├── stock-report-service.js
│   ├── profit-loss-service.js
│   └── report-query-service.js
│
├── management/
│   ├── wishlist-service.js
│   ├── purchase-budget-service.js
│   └── duplicate-manager.js
│
├── integrations/
│   ├── firebase-sync.js
│   ├── sync-queue.js
│   └── photo-import.js
│
└── ui/
    ├── navigation.js
    ├── notifications.js
    ├── inventory-ui.js
    ├── sales-ui.js
    ├── finance-ui.js
    ├── customer-ui.js
    ├── dashboard-ui.js
    └── modal-manager.js
```

The structure is a target, not a demand to create empty files
immediately. Create a file when there is code and a clear responsibility
for it.

## 4.3 Module ownership rules

  -----------------------------------------------------------------------
  Module                  Owns                    Does not own
  ----------------------- ----------------------- -----------------------
  Inventory               Product identity,       Payment balances
                          categories, product     
                          details                 

  Footwear                Shoe group and          General finance
                          size-level rules        

  Stock ledger            Stock movements and     Screen rendering
                          stock quantity          
                          derivation              

  Sales                   Sale rules, line items, Direct Firebase writes
                          discounts and sale      
                          status                  

  Purchasing              Purchase receipt and    Dashboard totals
                          supplier purchase rules 

  Finance                 Accounts, payments,     Product quantity
                          expenses, transfers and 
                          financial postings      

  Customers               Customer profile and    Cash account
                          customer account rules  implementation

  Business days           Opening/closing and     Independent sale totals
                          reconciliation workflow 

  Reporting               Read-only calculations  Business record
                          and summaries           mutation

  Sync                    Transport, retry,       Reinterpreting business
                          acknowledgement and     rules
                          conflict handling       

  UI                      User input, display and Authoritative
                          navigation              accounting logic
  -----------------------------------------------------------------------

A module must expose a small public API. Its internal helper functions
should not be imported by unrelated modules.

------------------------------------------------------------------------

# 5. Communication contract between modules

All modules must communicate. Use the right mechanism for the job.

## 5.1 Direct service calls

Use a direct service call when one operation needs another module to
perform a required action.

Example:

``` js
// sales/sales-service.js
import { completeSaleWorkflow } from "../application/sale-workflow.js";

export async function completeSale(input) {
  return completeSaleWorkflow(input);
}
```

The sale screen calls `completeSale()`. It must not directly write to
`items`, `shoe_sizes`, `finances`, and `sales` independently.

## 5.2 Business events

Use events to notify interested modules after a committed operation.

Suggested events:

``` text
sale.created
sale.reversed
sale.refunded
purchase.received
purchase.reversed
stock.adjusted
stock.transferred
customer.created
customer.payment.recorded
customer.refund.recorded
supplier.payment.recorded
expense.recorded
account.transfer.completed
business-day.opened
business-day.closed
sync.operation.acknowledged
```

Example event contract:

``` js
{
  eventId: "stable-event-id",
  eventName: "sale.created",
  occurredAt: "ISO-8601 timestamp",
  businessOperationId: "stable-operation-id",
  entityId: "sale-id",
  businessDayId: "business-day-id",
  schemaVersion: 1
}
```

Events should contain identifiers and useful metadata, not large copies
of the entire database record unless there is a specific reason.

## 5.3 Durable event handling

An in-memory event bus is useful for refreshing the current page, but it
is not durable. A browser tab can close before an asynchronous listener
completes.

For important work:

1.  Commit the business records and an outbox event in the same
    IndexedDB transaction.
2.  After commit, a worker/process reads pending outbox events.
3.  It performs the required post-commit work.
4.  It marks successful events as processed.
5.  Failed events remain retryable.
6.  Each consumer must be safe if it receives the same event more than
    once.

Use this for sync queue creation and other important asynchronous
processing. UI refresh events may use an in-memory event bus.

## 5.4 Dependency rules

-   UI imports application services.
-   Application workflows coordinate domain services.
-   Domain services use repositories and shared infrastructure.
-   Repositories use the shared database layer.
-   Reporting reads through query services or repositories.
-   Sync reads committed changes/outbox records and applies defined sync
    contracts.
-   Core infrastructure must not import UI modules.
-   Domain modules must not import page-rendering functions.
-   Avoid circular imports. If two modules need each other, move the
    shared contract to a lower-level service or application workflow.

------------------------------------------------------------------------

# 6. Database and persistence strategy

## 6.1 One database

Keep one application database unless a separately approved architecture
decision says otherwise.

All modules must use the same database connection and transaction
helpers. Do not open independent databases with different names or
schemas.

## 6.2 Repository pattern

Repositories own persistence operations for their area.

Example:

``` js
// inventory/inventory-repository.js
export async function findItemById(id) {
  // Read one item from the existing items store.
}

export async function saveItem(item) {
  // Persist using the shared database layer.
}
```

Repository functions should not decide whether a sale is allowed or
calculate business profit. Those are business rules owned by services.

## 6.3 Database transaction boundary

A multi-store business operation must use a single IndexedDB read-write
transaction covering every store that must change together.

Illustrative pattern:

``` js
async function commitSale(db, input) {
  const tx = db.transaction(
    ["sales", "items", "shoe_sizes", "stock_moves", "finances", "outbox"],
    "readwrite",
  );

  try {
    // Read and validate the records needed for this operation.
    // Perform writes using this transaction's object stores.
    // Write the sale, stock movements, payment postings and outbox event.

    await transactionComplete(tx);
    return { success: true };
  } catch (error) {
    tx.abort();
    throw error;
  }
}
```

This is illustrative, not drop-in code. The real implementation must use
the existing database schema and IndexedDB transaction lifecycle
correctly. Do not perform network requests or unrelated long-running
asynchronous work while an IndexedDB transaction is open; transactions
can become inactive. Prepare required data, perform the database work,
commit, then process external work.

If a required record is stored outside the same IndexedDB database, true
atomicity across both systems is not available. Use a durable local
outbox, idempotent processing and reconciliation.

## 6.4 Schema migration rules

-   Never change the database version casually.
-   Every schema change must have a numbered migration.
-   Migrations must be safe to resume or fail visibly without corrupting
    data.
-   Preserve old records and identifiers.
-   Test migration using a copy of a real previous-version database.
-   Test fresh installation separately from upgrade.
-   Record migration version and result.
-   Never silently reset a user's database to fix a migration problem.

------------------------------------------------------------------------

# 7. Shared transaction engine

The transaction engine coordinates business operations. It is not merely
a generic database wrapper.

## 7.1 Responsibilities

-   Validate transaction type and payload.
-   Check permissions and business-day state.
-   Check relevant stock and account constraints.
-   Prevent duplicate submission.
-   Coordinate domain rules.
-   Persist all required records atomically within the local database.
-   Write audit and outbox records.
-   Return a structured result.
-   Support controlled reversal and reconciliation.

## 7.2 Transaction envelope

Use a consistent envelope for business operations:

``` js
{
  operationId: "unique-stable-id",
  operationType: "SALE_CREATE",
  schemaVersion: 1,
  createdAt: "ISO-8601 timestamp",
  actorId: "user-or-device-id",
  deviceId: "device-id",
  businessDayId: "business-day-id",
  idempotencyKey: "stable-retry-key",
  payload: {}
}
```

Use the actual authentication/user model already present in the
application. Do not invent identities or assume the application has
multi-user permissions if it does not.

## 7.3 Operation lifecycle

``` text
REQUESTED
   |
   v
VALIDATING
   |
   +---- invalid ----> REJECTED
   |
   v
PREPARING
   |
   +---- rule failure -> REJECTED
   |
   v
COMMITTING
   |
   +---- write failure -> ABORTED
   |
   v
COMMITTED
   |
   v
OUTBOX PROCESSING
   |
   +---- temporary failure -> RETRY PENDING
   |
   v
COMPLETED / SYNC PENDING
```

Do not show success before the local database commit succeeds.

## 7.4 Idempotency

A repeated request with the same idempotency key must not create a
second business operation.

Examples:

-   User double-clicks Complete Sale.
-   Browser retries after a temporary error.
-   Sync sends the same operation again.
-   Device reconnects after an uncertain response.

The service should return the result of the already committed operation
when the same key is received again, rather than applying the effects
twice.

## 7.5 Transaction result

Return structured results:

``` js
{
  success: true,
  operationId: "operation-id",
  entityId: "sale-id",
  status: "committed",
  warnings: []
}
```

For failure:

``` js
{
  success: false,
  operationId: "operation-id",
  status: "rejected",
  error: {
    code: "INSUFFICIENT_STOCK",
    message: "There is not enough available stock."
  }
}
```

Do not expose raw database internals to the user. Log technical details
separately and show useful messages.

------------------------------------------------------------------------

# 8. Business workflows and their cross-module effects

The following matrices define the expected coordination. Confirm
detailed accounting treatment against the application's existing rules
before implementation.

## 8.1 Sale

  Area                Expected effect
  ------------------- --------------------------------------------------
  Sales               Create sale and line items
  Inventory           Reduce tracked item quantity
  Footwear            Reduce the selected size, not unrelated sizes
  Stock ledger        Record stock-out movement and cost basis
  Finance             Record actual amount received by payment channel
  Customer account    Record amount owed if credit is used
  Business ledger     Include revenue and cost of goods sold
  Business day        Associate operation with correct business day
  Outbox/sync         Queue committed operation
  Dashboard/reports   Read the new committed state

Important: revenue, cash received and customer credit are not
interchangeable. A partly paid sale must distinguish the amount received
from the amount still owed.

## 8.2 Purchase / stock received

  Area               Expected effect
  ------------------ ----------------------------------------------
  Purchasing         Record supplier, items, quantities and costs
  Inventory          Increase the correct tracked quantities
  Footwear           Increase only the received sizes
  Stock ledger       Record stock-in movements and cost basis
  Finance            Record payment if paid
  Supplier account   Record liability if purchased on credit
  Business ledger    Reflect asset, cash and liability effects
  Business day       Associate with the relevant business day
  Reports            Refresh purchases, stock and liabilities
  Outbox/sync        Queue committed operation

Do not reduce cash for the full purchase if only a deposit was paid.
Record the paid amount and outstanding supplier liability separately.

## 8.3 Expense

-   Record expense category, amount, date, description and payment
    channel.
-   Reduce the selected financial account by the amount paid.
-   Include the expense in the correct profit calculation.
-   Include it in the correct business day.
-   Keep expense refunds or corrections linked to the original expense.

## 8.4 Customer payment

-   Reduce the customer's outstanding balance.
-   Increase the selected payment account.
-   Link the payment to the relevant customer and invoice/sale where
    applicable.
-   Prevent over-allocation unless the application explicitly supports
    customer credit balances.
-   Include the payment in reconciliation and reports.
-   Do not count the receipt as new sales revenue if the revenue was
    already recognised on the original sale.

## 8.5 Supplier payment

-   Reduce the supplier's outstanding liability.
-   Reduce the selected payment account.
-   Link the payment to the supplier and purchase(s) it settles.
-   Do not record the same purchase expense or stock cost a second time.

## 8.6 Transfer between payment channels

Example: move KSh 5,000 from Cash at Hand to Bank.

-   Cash at Hand decreases by KSh 5,000.
-   Bank increases by KSh 5,000.
-   Total available funds do not change.
-   It is not sales revenue.
-   It is not an operating expense.
-   Both sides must share one transfer ID.

## 8.7 Owner contribution and withdrawal

Keep owner capital movements distinct from trading income and operating
expenses. Record the correct equity/capital treatment. Do not allow them
to distort sales performance.

## 8.8 Stock adjustment

Every adjustment must have:

-   Item ID and, where applicable, footwear size ID.
-   Quantity change.
-   Reason.
-   Date/time.
-   Actor/device reference where available.
-   Cost impact where applicable.
-   Link to an audit record.
-   Link to a stock movement.

Examples of reasons include physical count correction, damaged stock,
missing stock, opening balance correction and data correction. Do not
silently overwrite quantity without a movement record.

## 8.9 Customer return and refund

A return is not automatically the same as a refund.

The workflow must determine:

-   Which original sale line is being returned.
-   Whether the item is physically returned to sellable stock.
-   Whether it is damaged or not restockable.
-   Which payment channel is refunded, or whether customer credit is
    issued.
-   Whether revenue and cost of goods sold need reversal.
-   Whether the customer balance changes.
-   Whether the original sale was already partially refunded.

## 8.10 Supplier return

-   Reduce stock for the returned item/size.
-   Record the stock-out reason and original purchase link.
-   Record supplier credit or refund.
-   Update supplier liability or payment account.
-   Avoid counting the return as a new purchase or ordinary expense.

------------------------------------------------------------------------

# 9. Financial model and definitions

The same definitions must be used by the dashboard, business ledger,
reports and reconciliation screens.

## 9.1 Available funds

``` text
Available Funds =
    Cash at Hand
  + Till
  + Pochi
  + M-Pesa
  + Bank
```

Each channel needs its own transaction history and balance calculation.
Confirm whether Till and M-Pesa are separate accounts in the existing
application and keep the configured account list consistent.

Available funds are not the same as profit.

## 9.2 Stock quantity

For tracked products:

``` text
Closing Quantity =
    Opening Quantity
  + Stock Received
  + Sellable Customer Returns
  + Positive Adjustments
  + Transfers In
  - Sales
  - Supplier Returns
  - Negative Adjustments
  - Transfers Out
```

Footwear must be calculated by size. A parent shoe group should not be
labelled out of stock if one or more relevant tracked sizes still have
stock. The parent group is out of stock only when all relevant tracked
sizes have no available quantity, according to the application's stock
policy.

Record-only products are not tracked stock. Do not include them in
tracked quantity or stock valuation.

## 9.3 Stock valuation

``` text
Stock Value = Sum of (Available Quantity × Applicable Unit Cost)
```

Choose and document one costing method for each supported inventory
type, such as weighted average or FIFO. Verify how the current
application stores purchase costs and historical costs before changing
calculations.

Do not use today's buy price to rewrite historical stock value if the
business requires historical valuation.

## 9.4 Profit and cash flow

``` text
Net Sales = Gross Sales - Discounts - Sales Returns

Gross Profit = Net Sales - Cost of Goods Sold

Net Profit = Gross Profit - Operating Expenses
```

Keep these distinct:

-   Sales revenue.
-   Amount collected.
-   Customer receivables.
-   Supplier payables.
-   Stock value.
-   Cost of goods sold.
-   Operating expenses.
-   Owner capital.
-   Loans.
-   Transfers between accounts.

A customer paying an old debt increases available funds and reduces
receivables; it does not create new sales revenue at the time of
payment.

A supplier payment reduces funds and payables; it must not record the
same purchase cost a second time.

## 9.5 Balance sheet categories

If the application presents a balance sheet, define and reconcile:

**Assets** - Cash and payment-channel balances. - Inventory at the
selected valuation basis. - Customer receivables. - Other supported
assets.

**Liabilities** - Supplier payables. - Loans payable. - Customer
deposits or other amounts owed. - Other supported liabilities.

**Equity** - Owner capital/contributions. - Retained earnings or
accumulated profit. - Owner withdrawals/drawings, with the appropriate
sign.

The balance sheet must follow the application's adopted accounting
basis. Do not label a cash movement as income or expense merely because
cash changed.

------------------------------------------------------------------------

# 10. Reversals, voids, edits and deletion

## 10.1 Draft records

Unposted drafts can normally be edited or deleted according to
permissions and application rules.

## 10.2 Posted business records

For posted financial or stock operations, preserve history. Use a
reversal or void workflow.

A reversal must:

1.  Identify the original operation.
2.  Check that it has not already been reversed.
3.  Require a reason where appropriate.
4.  Create compensating stock and financial movements.
5.  Link every compensating entry to the original.
6.  Mark the original as reversed/voided.
7.  Update customer/supplier balances where applicable.
8.  Update business-day and report calculations.
9.  Write an audit record.
10. Queue the reversal for sync.
11. Be safe to retry.

The original record remains available to authorised users, but it must
not be counted as an active transaction in current totals.

## 10.3 Editing posted transactions

Use a controlled correction workflow: reverse the original and post the
corrected operation, or implement an equivalent audited correction
model. Never silently overwrite a posted amount or quantity and lose its
prior value.

## 10.4 Deleting a sales-history row

The screen action must make the business meaning clear:

-   If it is a draft, delete the draft.
-   If it is a completed sale, offer the authorised reversal/void
    workflow.
-   Do not leave an apparently active sale with blank prices or
    placeholder dashes.
-   Do not physically erase associated posted records to make the row
    disappear.
-   After reversal, refresh all affected views from authoritative data.

------------------------------------------------------------------------

# 11. Business days and reconciliation

Business-day rules must be centralised. Do not let sales, finance and
dashboard screens independently decide which day a transaction belongs
to.

Define:

-   How a business day is opened.
-   Whether only one active business day is permitted.
-   What happens when the calendar date changes while a business day
    remains open.
-   How late entries are handled.
-   Whether a closed day can be reopened and by whom.
-   How corrections to a closed day are represented.
-   Which payment accounts are counted at opening and closing.
-   How cash counted physically is compared with expected cash.
-   How Till, Pochi, M-Pesa and bank balances are reconciled.

Reconciliation should show:

``` text
Expected Closing Balance
Physical / Provider Confirmed Balance
Difference (Over / Short)
Explanation
Recorded By
Recorded At
```

A discrepancy must be recorded, not silently used to rewrite historical
transactions.

------------------------------------------------------------------------

# 12. Offline-first and Firebase synchronisation

## 12.1 Local-first rule

The local database is the immediate operational source while offline. A
successful local commit may be shown as saved locally and pending sync.
Do not claim that the remote server has acknowledged it until
acknowledgement is received.

## 12.2 Durable outbox

Every operation that must synchronise should create a durable
queue/outbox record as part of the same local database transaction as
the business change.

Suggested queue metadata:

``` js
{
  outboxId: "stable-id",
  operationId: "business-operation-id",
  eventName: "sale.created",
  schemaVersion: 1,
  createdAt: "ISO-8601 timestamp",
  attemptCount: 0,
  nextAttemptAt: "ISO-8601 timestamp",
  status: "pending"
}
```

Adapt fields to the existing Firebase and sync design. Do not create a
parallel queue if the current application already has a reliable
equivalent; improve and formalise the existing mechanism.

## 12.3 Retry and duplicate protection

-   Use stable operation IDs.
-   Use idempotent remote writes where possible.
-   Retry temporary failures with backoff.
-   Keep permanent validation/conflict failures visible for resolution.
-   Do not delete a queue item until acknowledgement is safely recorded.
-   Ensure replaying an event cannot apply a stock movement twice.

## 12.4 Conflict policy

Define conflict rules by entity and operation. Last-write-wins is not
automatically safe for stock, money, reversals or customer balances.

For financial and stock operations, prefer immutable operation records
with unique IDs and deterministic application. If two devices sell the
same last item while offline, the application must have a defined
conflict outcome and reconciliation process. Do not silently make stock
negative or discard a sale.

## 12.5 Sync observability

Provide an admin/diagnostic view showing:

-   Pending operations.
-   Successfully synchronised operations.
-   Failed operations.
-   Retry count and last error.
-   Last successful sync time.
-   Device identity.
-   Conflict items requiring review.

Do not expose sensitive technical details to ordinary users.

------------------------------------------------------------------------

# 13. UI and application-state rules

## 13.1 UI is not the business engine

A screen should:

1.  Collect input.
2.  Perform basic immediate feedback validation.
3.  Call an application service.
4.  Display the result.
5.  Refresh or subscribe to updated query data.

A screen must not manually adjust stock, finance totals, profit cards or
customer balances.

## 13.2 Shared state

Keep only genuinely shared UI state in a central state service, such as:

-   Current user/session.
-   Current business day.
-   Current route/page.
-   Current selected customer.
-   Current selected inventory item.
-   Current application settings.

Do not put every form field or every database record into one global
state object.

## 13.3 Rendering

Rendering functions should be repeatable and safe to call more than
once. Avoid registering duplicate event handlers each time a screen
renders. Separate event binding from rendering or use explicit one-time
binding.

## 13.4 Legacy globals

The existing application may expose functions on `window` or use inline
HTML event handlers. Do not remove these in the first extraction.

Create temporary compatibility wrappers in one controlled
entry/compatibility file. Migrate HTML and callers gradually, then
remove wrappers only after a search proves there are no remaining
callers.

------------------------------------------------------------------------

# 14. Security, permissions and audit

If the application supports multiple users or roles, enforce permissions
in the service layer, not only by hiding buttons.

Examples of permission-sensitive operations:

-   Reverse a sale.
-   Delete or correct a posted transaction.
-   Adjust stock.
-   Change recorded buy cost.
-   Record owner withdrawal.
-   Reopen a business day.
-   Resolve a sync conflict.
-   Change account opening balances.

Audit records should capture, where supported:

-   Operation ID.
-   Entity type and ID.
-   Action.
-   Actor/user ID.
-   Device ID.
-   Timestamp.
-   Reason.
-   Original and corrected values or a safe change summary.
-   Related reversal/correction ID.

Do not store passwords, tokens or unnecessary sensitive data in audit
logs.

------------------------------------------------------------------------

# 15. Error handling and diagnostics

Use consistent error codes and messages.

Suggested codes:

``` text
VALIDATION_FAILED
INSUFFICIENT_STOCK
ITEM_NOT_FOUND
SIZE_NOT_FOUND
ACCOUNT_NOT_FOUND
BUSINESS_DAY_CLOSED
DUPLICATE_OPERATION
ALREADY_REVERSED
PAYMENT_ALLOCATION_INVALID
DATABASE_COMMIT_FAILED
SYNC_PENDING
SYNC_CONFLICT
MIGRATION_FAILED
PERMISSION_DENIED
```

Rules:

-   Show a helpful message to the user.
-   Log technical context for diagnosis.
-   Include the operation ID in diagnostic logs.
-   Never report success before commit.
-   Never swallow a failed database write.
-   Distinguish a committed local operation awaiting sync from an
    operation that did not save.
-   Make retry actions safe.

------------------------------------------------------------------------

# 16. Testing strategy

Testing must cover units, integration, workflows, migration, offline
operation and regression.

## 16.1 Unit tests

Test calculations and business rules in isolation:

-   Money rounding and formatting.
-   Stock quantity derivation.
-   Footwear size tracking.
-   Stock valuation.
-   Payment allocation.
-   Customer balance calculation.
-   Supplier balance calculation.
-   Revenue and profit calculation.
-   Business-day assignment.
-   Reversal eligibility.
-   Idempotency key handling.

## 16.2 Integration tests

Test a service with the real IndexedDB test database:

-   A sale writes all required stores.
-   A failed sale aborts all writes.
-   A purchase updates stock and supplier liability correctly.
-   A customer payment updates receivable and funds correctly.
-   A transfer changes two accounts but not total funds.
-   A reversal creates linked compensating records.
-   An outbox item is created in the same local commit.

## 16.3 End-to-end scenarios

  -----------------------------------------------------------------------
  Scenario                            Expected result
  ----------------------------------- -----------------------------------
  Cash sale                           Sale, stock, cash, profit and
                                      reports agree

  Till sale                           Till receives the correct amount

  Pochi sale                          Pochi receives the correct amount

  M-Pesa sale                         M-Pesa receives the correct amount

  Bank sale                           Bank receives the correct amount

  Split payment                       Each channel gets its allocated
                                      amount

  Credit sale                         Stock reduces and customer
                                      receivable increases

  Customer pays debt                  Funds increase and receivable
                                      decreases; no duplicate revenue

  Purchase paid in full               Stock increases and correct account
                                      decreases

  Purchase on credit                  Stock increases and supplier
                                      liability increases

  Part-paid purchase                  Paid amount and outstanding
                                      liability are separated

  Expense                             Funds decrease and expense is
                                      recorded once

  Account transfer                    Source and destination change;
                                      total funds remain unchanged

  Shoe sale                           Only the selected size quantity
                                      decreases

  One shoe size is out                Other in-stock sizes remain
                                      available

  All shoe sizes are out              Parent group displays out-of-stock
                                      state

  Record-only item                    No tracked stock quantity is
                                      changed

  Customer return                     Stock/refund/credit treatment
                                      follows return condition

  Supplier return                     Stock and supplier/payment records
                                      are corrected

  Stock adjustment                    Movement, reason and quantity agree

  Sale reversal                       Every relevant original effect is
                                      reversed once

  Double-click                        No duplicate sale or payment

  Failed write                        No partial business update remains

  Offline sale                        Local commit and durable outbox are
                                      saved

  Sync retry                          No duplicate remote operation

  Multi-device conflict               Defined conflict handling is
                                      followed

  Business-day close                  Closing figures reconcile to source
                                      records
  -----------------------------------------------------------------------

## 16.4 Regression testing

Before each release, test existing screens and flows, including:

-   Navigation and remembered last view.
-   Inventory list, filters and search.
-   Add/edit product.
-   Footwear sizes and tracking toggles.
-   Product photos and import.
-   Sales cart and history.
-   Finance ledger and business days.
-   Customer transactions.
-   Wishlist and purchase budgets.
-   Duplicate manager.
-   Dashboard and reports.
-   Offline installation and service worker.
-   Firebase sync and recovery.

## 16.5 Migration testing

Use copies of existing databases:

1.  Fresh install.
2.  Upgrade from the current production schema.
3.  Upgrade from each supported historical schema.
4.  Interrupted migration.
5.  Restart after migration failure.
6.  Verify record counts and important totals before/after.
7.  Verify all existing IDs and relationships.
8.  Verify rollback/restore procedure.

------------------------------------------------------------------------

# 17. Safe refactoring roadmap

Each phase must end with a runnable application and a passing test set.

## Phase 0 -- Baseline and inventory

-   Create a dedicated Git branch.
-   Back up the current code and a copy of the database.
-   Document database schema and migrations.
-   Inventory every read/write function by object store.
-   Search for global functions and inline HTML handlers.
-   Document Firebase contracts and sync behaviour.
-   Record existing test and manual regression results.

**Exit gate:** baseline is reproducible and data structures are
documented.

## Phase 1 -- Module foundation

-   Confirm current script-loading method.
-   Introduce the module structure.
-   Establish one database service.
-   Establish shared errors, IDs, clock, money and validation helpers.
-   Add a compatibility layer for legacy global functions.
-   Do not change business behaviour.

**Exit gate:** application starts and existing screens continue working.

## Phase 2 -- Extract low-risk helpers

-   Move constants and pure utilities.
-   Move validation functions.
-   Move money formatting/calculation helpers.
-   Add unit tests.
-   Remove duplicate helper implementations only after all imports are
    migrated.

**Exit gate:** no business behaviour changes and tests pass.

## Phase 3 -- Database and repository boundaries

-   Move database connection and access helpers.
-   Introduce repositories for existing stores.
-   Preserve database version and store names.
-   Add tests for reads/writes and migration compatibility.
-   Keep old callers working through temporary wrappers.

**Exit gate:** all modules use the same persistence layer.

## Phase 4 -- Inventory and footwear

-   Extract product service.
-   Extract footwear group and size logic.
-   Extract stock movement logic.
-   Centralise stock quantity and stock status calculations.
-   Test tracked versus record-only products.
-   Test parent and size-level out-of-stock rules.

**Exit gate:** stock results match the baseline for unchanged workflows.

## Phase 5 -- Transaction infrastructure

-   Define transaction envelope and operation types.
-   Implement idempotency.
-   Implement IndexedDB transaction helper.
-   Implement audit and durable outbox.
-   Implement post-commit event publishing.
-   Test atomic failure and duplicate submission.

**Exit gate:** multi-store operations are all-or-nothing locally.

## Phase 6 -- Sales workflows

-   Move sale validation and completion.
-   Connect sale to stock ledger and finance.
-   Connect credit sales to customer transactions.
-   Connect sales to business days.
-   Implement controlled reversal.
-   Test split payments, returns and retries.

**Exit gate:** all sale effects reconcile.

## Phase 7 -- Purchases and supplier workflows

-   Extract purchase receipt.
-   Connect stock-in movements.
-   Connect supplier balances.
-   Connect payment-channel changes.
-   Implement supplier returns and corrections.

**Exit gate:** stock, supplier liability and funds reconcile.

## Phase 8 -- Finance and business-day workflows

-   Extract payment accounts and finance services.
-   Centralise business-ledger calculations.
-   Centralise opening and closing.
-   Implement transfers and reconciliation.
-   Validate balance sheet and profit/loss definitions.

**Exit gate:** finance figures reconcile to their source records.

## Phase 9 -- Customers, reports and management

-   Extract customer profiles and transactions.
-   Move dashboards and reports to read-only query services.
-   Move wishlist, budgets and duplicate management.
-   Ensure each view reads consistent data.

**Exit gate:** reports agree with transaction records.

## Phase 10 -- Sync and integrations

-   Formalise existing sync queue.
-   Add durable outbox processing if not already present.
-   Add idempotent retries and conflict handling.
-   Move photo import and related integrations.
-   Test offline and multi-device scenarios.

**Exit gate:** sync is recoverable and duplicate-safe.

## Phase 11 -- UI migration and legacy removal

-   Move screen rendering and event handlers into UI modules.
-   Migrate callers away from global functions.
-   Remove compatibility wrappers only when unused.
-   Remove duplicate logic and dead code.
-   Run full regression and migration tests.

**Exit gate:** the application operates through the new module
interfaces.

------------------------------------------------------------------------

# 18. Practical working method for the coding assistant

Do not ask an AI coding assistant to "refactor the whole app" in one
prompt.

Use this controlled workflow:

1.  Ask it to inspect the repository and report the actual entry points,
    database schema, script loading and global dependencies.
2.  Ask it to propose a dependency map before editing.
3.  Approve one phase at a time.
4.  Require a list of files it intends to change before each phase.
5.  Require tests before and after each change.
6.  Require a summary of behaviour preserved and behaviour changed.
7.  Review the diff.
8.  Commit the completed phase.
9.  Proceed only after the exit gate passes.

### Required response from the coding assistant before it edits

It must report:

-   Which files it inspected.
-   Which database stores and fields are involved.
-   Which functions read and write those stores.
-   Which global functions and HTML handlers depend on the code.
-   Which modules depend on the proposed extraction.
-   Which tests will protect the behaviour.
-   Which files it proposes to create or modify.
-   What risks remain unknown.

If it cannot verify something from the repository, it must say so rather
than inventing an answer.

------------------------------------------------------------------------

# 19. Definition of done

The refactor is complete only when all the following are true:

-   [ ] Application is split into clearly owned modules.
-   [ ] One shared database is used.
-   [ ] Existing data and IDs are preserved.
-   [ ] Database migrations are tested.
-   [ ] No circular module dependencies remain.
-   [ ] UI screens do not directly implement stock or accounting
    mutations.
-   [ ] Sale, purchase, expense, payment, transfer and reversal
    workflows are coordinated.
-   [ ] Failed multi-store operations do not leave partial local
    changes.
-   [ ] Retries cannot create duplicate operations.
-   [ ] Stock is correct at item and footwear-size level.
-   [ ] Payment-channel balances reconcile.
-   [ ] Customer and supplier balances reconcile.
-   [ ] Business-day totals reconcile.
-   [ ] Profit and stock valuation use documented definitions.
-   [ ] Reversals preserve audit history.
-   [ ] Reports are read-only and agree with source records.
-   [ ] Offline operation continues to work.
-   [ ] Firebase sync is retryable and duplicate-safe.
-   [ ] Full regression tests pass.
-   [ ] Legacy globals and duplicate code are removed only after their
    callers migrate.
-   [ ] Backup and restore have been tested.

------------------------------------------------------------------------

# 20. First implementation assignment

The first task is **not** to split the entire file.

Ask the coding assistant to perform a read-only architecture audit of
the actual repository and produce:

1.  A complete list of IndexedDB stores, key paths and indexes.
2.  A table showing every store and the functions that read/write it.
3.  A list of all sale, purchase, payment, expense, stock adjustment,
    transfer, reversal and deletion paths.
4.  A list of all `window` exports and inline HTML event handlers.
5.  A map of Firebase collections, sync queue and conflict handling.
6.  A proposed dependency graph for the modules.
7.  A list of risks to existing data and offline operation.
8.  A staged implementation plan based on the actual code, not
    assumptions.

Only after that audit is reviewed should implementation begin.

**Final architectural rule:** no business operation is complete until
every required effect has been committed locally, linked to its
operation ID, and made visible consistently to all relevant modules.
Remote synchronisation may still be pending, but that status must be
explicit.


## V3 navigation and decision rule

Use the V2 architecture above as background, and use this addendum for repository-specific execution. V2 is preserved verbatim; where its hypothetical structure differs from this repository, the crosswalk in section H.5 controls. No method is approved to move based only on its proposed destination: first complete the trace fields in H.4 for that phase.

- [Executive direction and scope](#1-executive-direction) and [current application review](#3-review-of-the-current-application).
- [Architecture and module contracts](#4-target-architecture) and [database/persistence rules](#6-database-and-persistence-strategy).
- [Safety, testing, and original roadmap](#14-security-permissions-and-audit), [testing strategy](#16-testing-strategy), and [safe refactoring roadmap](#17-safe-refactoring-roadmap).
- [Current source snapshot](#a-snapshot-and-scope), [existing repository constraints](#b-verified-repository-constraints-and-existing-extractions), and [method inventory](#d-method-by-method-source-map).
- [Required call/dependency trace](#h4-required-per-function-trace-before-moving-code), [V2 crosswalk](#h5-v2-to-repository-crosswalk-and-scope-corrections), and [phase gates](#h6-phased-file-map-test-gates-and-rollback).
- [Rollback controls](#h7-rollback-and-release-controls) and [completion checklist](#h8-completion-checklist-for-this-refactor).


---

# V3 implementation addendum - audited source map

This addendum preserves the V2 guide above and adds a source-grounded implementation map. It is an implementation plan, not a claim that the full proposed architecture has already been extracted.

## A. Snapshot and scope

- Audited source: repository-root `app.js` as present when this addendum was generated.
- Size: 26,388 lines; 929,023 UTF-8 bytes after the photo-viewer, database-reader, stock-ledger, local-write, category, and footwear extractions; shared shoe-size and tracking APIs now live in the footwear module.
- Named `function` declarations found by a line-anchored lexical scan: 625 (622 unindented and 3 indented/nested).
- Arrow-function variable declarations found by a signature scan: 62. The arrow scan is heuristic and can miss unusual signatures or count nested declarations; do not treat it as an AST-based metric.
- Class declarations: 4. Class methods are listed separately below and are not counted as `function` declarations.
- V2's earlier reported count of 699 is not the current snapshot count. The current count is different after staged extractions; it is not evidence that the planned refactor is complete.
- The inventory covers declarations in `app.js`; existing scripts/plugins are mapped in the destination rules but are not duplicated in the per-function table.

## B. Verified repository constraints and existing extractions

| Area | Current state | Extraction guidance |
|---|---|---|
| Runtime/loading | Vanilla JavaScript, classic scripts loaded sequentially from `index.html`; no module bundler/build step. | Keep script order explicit. Do not convert to ES modules without a separate migration plan for inline handlers and global bindings. |
| Database | `core/database.js` owns DB setup/schema and the `dbAll`/`dbGet` read helpers. The database reads remain in `core/database.js`; `_writeLocal` and `dbAdd`/`dbPut`/`dbDelete` now live in `src/transactions/transaction-service.js`. Stock movement ID creation, derived quantity updates, movement appends, and audit logging live in `Inventory/stock-ledger.js`. | Preserve names, version, stores, migrations, and transaction boundaries; mutation helpers remain coupled to the outbox writer. |
| Shared utilities | Formatting/escaping/code normalization are in `core/utilities.js`. | Avoid recreating shared helpers in feature modules. |
| Inventory ledger | Quantity/footwear tracking helpers and ledger/migration logic are in `Inventory/stock-ledger.js`, including stock movement ID creation, append, derived quantity updates, and audit logging. | Keep stock movement and derived quantities centralized; writes route through the shared transaction service. |
| Categories and footwear | Category hierarchy/filter helpers plus footwear classification, shared shoe-size record APIs, and size/group tracking mutation are in `Inventory/categories.js` and `Inventory/footwear.js`. | Preserve their classic-script globals and load categories before footwear and feature scripts. |
| Inventory UI | Inventory HTML/navigation/items/planning already have their own files. | Extend these files or add narrowly scoped modules; do not create a second inventory implementation. |
| Sales UI | Sales flows are in `Sales/sales.js`. | Put transaction rules in a service layer, presentation/history in sales UI modules. |
| Sync | The sync engine is already in `plugins/sync-core/`; the app retains schema/outbox write integration. | Keep one sync owner. Extract adapters/outbox persistence without copying sync orchestration or conflict logic. |
| Duplicate manager | Existing plugin in `plugins/duplicate-management/`. | Reuse it; do not create the proposed duplicate-manager service a second time. |
| Shared photo viewer | `core/photo-viewer.js` is now in the working tree; it was extracted from `app.js`. | Keep its global API and script order; the focused regression test covers load order and registry behavior. |
| Service worker | `sw.js` precaches application assets. | Every new script must be added to the precache list and cache version bumped on deploy. |

## C. Target modules and shared dependencies

Destinations below use existing repository paths plus selective additions under `src/`; this does not claim the entire no-build app has moved under `src/`. The method table's assignment is a first-pass ownership decision based on function name and location; confirm it against the surrounding section and callers before moving code.

### Staged 17-folder target

The long-term direction is one `src/` tree with shared `core/`, `application/`, and `transactions/` areas plus the 12 business areas: `inventory/`, `sales/`, `purchasing/`, `finance/`, `customers/`, `suppliers/`, `reporting/`, `management/`, `integrations/`, `ui/`, `security/`, and `notifications/`. The recommendation says 17 total folders and five shared/core folders, but names only 15 folders (three shared plus 12 business); do not invent the two unnamed shared folders. Add folders only when a tested extraction needs them; do not scaffold empty folders or add unrequested business features.

This repository still runs classic scripts without a build step. Keep the existing root entry point and paths working while adding new ownership boundaries under `src/`; do not move the whole application into `src/` as part of a helper extraction. All business areas share the same environment-specific IndexedDB database and one transaction boundary. `src/transactions/transaction-service.js` is the first shared write/outbox service; specialized multi-store workflows still need gradual migration through that boundary without changing business rules. Sales should coordinate with inventory and finance through shared services; purchasing should coordinate suppliers, inventory, and finance; finance remains authoritative for dashboard balances; reports stay read-only over operational records.

| Target module | Primary responsibility | Shared dependencies / boundaries |
|---|---|---|
| `app.js` (temporary entry/orchestrator) | Startup sequencing and a temporary compatibility bridge for legacy globals. | Calls feature initializers; no database, sales, inventory, or finance business rules should remain here after migration. Keep `window` exports until inline handlers/callers are migrated. |
| `core/database.js` (existing) | IndexedDB schema constants, `initDB()`, open/upgrade logic, and `dbAll`/`dbGet` read helpers. | The shared outbox mutation boundary lives in `src/transactions/transaction-service.js`; keep its local record, sync metadata, and outbox writes atomic. |
| `src/transactions/transaction-service.js` (working-tree addition) | Shared local `dbAdd`/`dbPut`/`dbDelete` writes and durable outbox coordination through `_writeLocal`. | Uses database/read helpers, app-owned sync metadata/preparation contracts, and sync-core change notification; keep classic-script load order and atomic transaction semantics. |
| `core/db-migrations.js` | Versioned migrations and repair/backfill operations. | Database transaction APIs; preserve idempotency and startup ordering. |
| `core/utilities.js` / `core/validation.js` | Pure formatting, escaping, normalization, validation. | Browser built-ins only where possible; no feature-store mutation. |
| `core/photo-viewer.js` (working-tree addition) | Shared pan/zoom and lightbox behavior for item, wishlist, and detail photos. | DOM APIs, `window`, and the existing photo-state callbacks from `app.js`; keep `openPhotoLightbox`, `closePhotoLightbox`, and `_resetPhotoPan` compatibility. |
| `Inventory/inventory-service.js` | Item CRUD and inventory business rules. | Database helpers, validation/utilities, stock-ledger service, durable outbox writer. |
| `Inventory/footwear.js` | Shoe parent/size behavior and footwear-specific rendering/actions. | `shoe_sizes` + parent item operations; stock-ledger APIs; preserve parent/child atomicity. |
| `Inventory/stock-ledger.js` (existing) | Stock movement, quantity derivation, footwear tracking policy, migration and integrity checks. | Calls `dbAll`/`dbGet` from `core/database.js`, writes through `src/transactions/transaction-service.js`, and uses app/sync-core globals for sync metadata and change notifications; `recordStockAudit` lives here. |
| `Inventory/categories.js` | Product type/category CRUD and hierarchy. | `types` store; item rendering refresh callback rather than importing UI. |
| `Inventory/product-photos.js` | Item photo storage/retrieval/display. | `photos` store and browser URL/object-URL lifecycle. |
| `Sales/sales-service.js` | Sale creation, edit/void rules and transaction effects. | Database transactions, stock ledger, active business day, current user, sync outbox; preserve one atomic write boundary. |
| `Sales/sales-history.js` | History list, filters, exports and user actions. | Sales service for mutations; shared date/format functions; no duplicate stock reversal logic. |
| `Finance/business-days.js` | OPEN/CLOSED/LOCKED lifecycle, reconciliation and past-day handling. | `business_days`, sales and finance reads; date helpers; sales/day mutation services. |
| `Finance/business-ledger.js` / `Finance/financial-reports.js` | Money flows, available funds, summaries and reports. | `finances`, sales and business-day stores; shared money/date functions. |
| `core/auth.js` | PIN verification, role/access policy, session TTL. | `USERS`, Web Crypto/localStorage; keep secrets out of logs and preserve existing role gates. |
| `management/wishlist.js` / `management/purchase-budgets.js` | Wishlist and purchase planning. | Wishlist store, utilities and photo services; sync only where already supported. |
| `management/dashboard.js` | Dashboard composition and summary rendering. | Read-only calls to feature services; no duplicated calculations or writes. |
| `services/photo-import.js` | Photo-based stock import workflow and parsing review. | Browser image/clipboard APIs, item validation and inventory service; never write around inventory transaction rules. |
| `services/sync-adapter.js` | Local outbox writes and app-facing sync integration. | Existing `plugins/sync-core/`; IndexedDB sync metadata; no second retry/conflict engine. |
| `plugins/duplicate-management/` | Duplicate review/resolution. | Reuse current plugin APIs and audit trail. |

## D. Method-by-method source map

Line numbers below refer to the current audited `app.js` snapshot, not permanent identifiers. Re-run the inventory after every extraction because line numbers will shift. Destinations are hypotheses from lexical names and location, not verified call graphs. Indentation is only a nesting heuristic: confirm lexical scope before treating any row as a nested helper or moving it with a presumed owner.

| Method | Current line | Kind | Proposed destination (heuristic) | Assignment review |
| `_syncOutboxEnabled` | 21 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_syncUuid` | 32 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_syncClient` | 39 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_readHlcState` | 54 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_writeHlcState` | 69 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `ensureSyncMetaClientId` | 77 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_nextHlc` | 99 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_hlcCompare` | 109 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_observeHlc` | 123 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `persistSaleAtomically` | 163 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `persistQuickSaleWithoutInventory` | 467 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `persistQuickSellAtomically` | 567 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `persistShoeMutationAtomically` | 934 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `persistNewItemStockAtomically` | 989 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `persistSaleEditAtomically` | 1051 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `persistSaleVoidAtomically` | 1170 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `_syncIdentity` | 1329 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_prepareSyncRecord` | 1352 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_syncNaturalKey` | 1360 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_queueRecord` | 1382 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `backfillWishlistSyncOutbox` | 1413 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `cascadeDeleteRecord` | 1432 | named function | Inventory/inventory-service.js or the relevant domain service; use the shared transaction service | Needs caller, export, store, side-effect and test trace |
| `getAddCascadePathRecords` | 1616 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_getAddCascadePathIds` | 1622 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `categoryRecordIsFootwear` | 1627 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `_pathIdsIndicateFootwear` | 1636 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `_addTypeBreadcrumbIndicatesFootwear` | 1644 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `syncAddCascadeFootwearDataset` | 1652 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `isAddFormFootwearContext` | 1667 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `_isFootwearAddFormActive` | 1683 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `showShoePricingPanel` | 1690 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `prepareShoeSizePickerUI` | 1700 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `revealShoeSizePickerUI` | 1705 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `applyAddFormFootwearUI` | 1709 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `itemMatchesTrackingFilter` | 1744 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `repairShoeSizeRecords` | 1761 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `enrichShoeItems` | 1849 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `_businessLedgerTotalsForDay` | 2118 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerCashMovementsForDay` | 2170 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerCashMovementTotals` | 2208 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `_businessLedgerCashFlowsForDay` | 2223 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `refreshUI` | 2335 | named function | app.js - temporary startup / application orchestration | Needs caller, export, store, side-effect and test trace |
| `_saleNumericFigureSnapshot` | 2356 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_assertSaleFiguresPreserved` | 2375 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `migrateData` | 2387 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `toast` | 2671 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `getTypeObj` | 2681 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `saveLastView` | 2700 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `restoreLastView` | 2716 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `mountInventoryPage` | 2740 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `showInventoryTab` | 2774 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `showStockControlTab` | 2833 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `mountOperationsPage` | 2837 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `showFinanceTab` | 2857 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `showOperationsTab` | 2896 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `resolvePageRoute` | 2901 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `showPage` | 2917 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `dismissTransientWindows` | 2962 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `navigateToInventory` | 3016 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `navigateToStock` | 3042 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `normalizeTypeRecords` | 3123 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `loadTypes` | 3156 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `_categoryHasActiveChildren` | 3176 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `_activeChildTypes` | 3180 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `_typePathToRoot` | 3188 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `_typePathFromId` | 3194 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `_getCascadePathFromWrap` | 3200 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_setCascadePathOnWrap` | 3211 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_syncCascadeValueEl` | 3215 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `getCascadeCommittedValue` | 3237 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_resolveCascadePathIds` | 3253 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_updateCascadeBreadcrumb` | 3272 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `_catPickBtnHtml` | 3292 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_appendCascadePickButton` | 3311 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `renderCategoryCascade` | 3438 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `_makeCascadeConfig` | 3484 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `mountCategoryCascadeField` | 3505 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `mountWishTypeCascade` | 3524 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `mountOffTypeCascade` | 3536 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `mountNewSubParentCascade` | 3548 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `renderAddTypeCascade` | 3560 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `closeCategoryPicker` | 3585 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `openCategoryPicker` | 3591 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `setAddFormSubtitle` | 3708 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `setSaveBtnLabel` | 3716 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `setRestockBanner` | 3732 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `_mountRestockPricingSection` | 3742 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `_unmountRestockPricingSection` | 3752 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `showRestockView` | 3765 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `updateRestockPreview` | 3863 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `adjustRestockQty` | 3879 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `hideRestockView` | 3898 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `resetShoeUiPanels` | 3930 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `setAddFormType` | 3945 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `setAddTypeLocked` | 3954 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `renderAllTypeDropdowns` | 3961 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `renderTypeSelect` | 3969 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `updateCategoryScrollButtons` | 3973 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `handleCategoryScrollClick` | 3994 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `renderTypeChips` | 4010 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `setTrackingFilter` | 4095 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `setTypeFilter` | 4101 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `renderCategorySettings` | 4133 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `toggleCategoryActive` | 4223 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `toggleCategoryFootwear` | 4232 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `pickEmoji` | 4249 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `addCategoryOrSub` | 4258 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `deleteType` | 4305 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `updateProfitPreview` | 4345 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `_photoKey` | 4431 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `dataUrlByteLength` | 4435 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_canvasSupportsMime` | 4440 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `compressImageDataUrl` | 4452 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `compressImageForStorage` | 4471 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `compressImageFile` | 4499 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `initPhotoStore` | 4511 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `_migrateLegacyLocalStoragePhotos` | 4524 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `_persistPhoto` | 4559 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `getItemPhoto` | 4574 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `setItemPhoto` | 4580 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `removeItemPhoto` | 4597 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `getWishPhoto` | 4610 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `setWishPhoto` | 4616 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `removeWishPhoto` | 4633 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `clearAllPhotoCache` | 4646 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `_closeImagePickerSheet` | 4650 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `_imageBlobToStorage` | 4658 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `_readImageFromClipboardItems` | 4669 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `_isWishlistVisible` | 4689 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `cancelClipboardScreenshotWait` | 4701 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `_updateClipboardWaitOverlay` | 4721 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `_showClipboardWaitOverlay` | 4739 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `pasteImageFromClipboard` | 4802 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `_completeScreenshotImport` | 4837 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `startClipboardScreenshotImport` | 4846 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `tryImport` | 4856 | nested helper | Keep nested with `startClipboardScreenshotImport` in services/photo-import.js | Owner inferred from indentation; verify scope and callers |
| `tryImportFromPasteEvent` | 4880 | nested helper | Keep nested with `startClipboardScreenshotImport` in services/photo-import.js | Owner inferred from indentation; verify scope and callers |
| `startWishlistScreenshotImport` | 4953 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `initWishlistScreenshotWatch` | 4964 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `showImagePickerSheet` | 4993 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `triggerPhotoUpload` | 5060 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `triggerAddPhotoUpload` | 5076 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `parseWishPhotoFileName` | 5102 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `applyWishPhotoFileName` | 5139 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `handleWishPhotoPicked` | 5147 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `updateWishPhotoPreview` | 5154 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `triggerWishPhotoUpload` | 5177 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `removeWishFormPhoto` | 5186 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `clearWishPhotoForm` | 5192 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `removeAddPhoto` | 5198 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `applyAddFormPhotoPreview` | 5212 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `clearAddFormPhoto` | 5231 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `getSavedWishlistListForAdd` | 5255 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `createSavedWishlistList` | 5261 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `editSavedWishlistList` | 5287 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `duplicateSavedWishlistList` | 5314 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `deleteSavedWishlistList` | 5338 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `setWishlistView` | 5401 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `chooseWishlistSavedList` | 5411 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `openSavedWishlistList` | 5416 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `toggleSavedWishlistListSelection` | 5429 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `toggleSavedWishlistMoveButton` | 5452 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `moveAllItemsFromSavedWishlistList` | 5460 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `addActiveWishlistItemsToSavedList` | 5497 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `getWishlistListMetrics` | 5532 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `removeWishlistItemFromSavedList` | 5556 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `clearStockedItemsFromSavedList` | 5569 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `moveWishlistItemToList` | 5597 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `beginWishlistItemDrag` | 5606 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `dropWishlistItem` | 5611 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `chooseWishlistShareOptions` | 5631 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `shareSavedWishlistListViaWhatsApp` | 5666 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `exportSavedWishlistList` | 5761 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderSavedWishlistListsPanel` | 5814 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `addVisibleWishlistItemsToSavedList` | 5984 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `toggleWishlistAddMenu` | 6020 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `beginWishlistAddFromSource` | 6026 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `addSelectedItemsToPendingWishlistList` | 6056 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `getSelectedWishlistIds` | 6080 | named function | Keep nested with `addSelectedItemsToPendingWishlistList` in management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `updateWishlistSelection` | 6089 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `toggleAllWishlistSelection` | 6156 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `markSelectedWishlistItemsStocked` | 6163 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `moveSelectedWishlistItemsToGeneral` | 6190 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `moveSelectedSavedWishlistItemsToList` | 6230 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `moveSelectedStockedItemsToList` | 6263 | named function | Keep nested with `moveSelectedSavedWishlistItemsToList` in management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `discardSelectedWishlistItems` | 6322 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `deleteSelectedWishlistItems` | 6364 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `editSelectedWishlistItem` | 6389 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `openWishlistBulkEdit` | 6397 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `closeWishlistBulkEdit` | 6444 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `saveWishlistBulkEdit` | 6450 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `addSelectedWishlistItemsToSavedList` | 6511 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `normalizeWishlistStatus` | 6538 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `labelWishlistStatus` | 6556 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `wishStatus` | 6573 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `isWishlistSaleMonitorEntry` | 6577 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `wishDateLabel` | 6581 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `markWishlistStockedById` | 6593 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `normalizeWishVendorQuotes` | 6643 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `sortWishVendorQuotes` | 6657 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `getCheapestWishVendorQuote` | 6663 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `parseWishShoeSizeRange` | 6669 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `buildWishShoeOverlayHtml` | 6687 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `renderWishShoeOverlay` | 6695 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `buildWishVendorDetailHtml` | 6708 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderWishDetailItemInfo` | 6734 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `buildWishTableHtml` | 6788 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `clearWishDetailVendorForm` | 6897 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderWishVendorSection` | 6904 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `openWishlistDetail` | 6910 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `saveWishlistDetail` | 6960 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `closeWishlistDetail` | 7018 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `wishlistDetailStock` | 7025 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `wishlistDetailRevert` | 7032 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `wishlistDetailEdit` | 7050 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `wishlistDetailDelete` | 7058 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `parsePriceInput` | 7091 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `resetInventoryListForNewItem` | 7099 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `readProductNotes` | 7112 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_validateItemCodeOwnership` | 7126 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `saveItem` | 7190 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `clearForm` | 7863 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `findCodeMatchesForSave` | 7944 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `onCodeInput` | 7974 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `preloadShoeSizesForAdd` | 8033 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `preloadShoeSizesForRestock` | 8059 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `openShoeCollectionRestock` | 8076 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `showCodeDropdown` | 8114 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `hideCodeDropdown` | 8156 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `clearCodeMatchSelect` | 8161 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `selectExistingItemFromDropdown` | 8171 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `selectExistingItem` | 8177 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `exitRestockMode` | 8199 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `recordStockInvestment` | 8204 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `cancelEdit` | 8227 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `findInventoryDuplicateGroups` | 8233 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `updateInventoryDuplicateIndicators` | 8345 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateReviewId` | 8363 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateGroupFingerprint` | 8367 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateItemFingerprint` | 8385 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicatePairReviewKey` | 8398 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicatePairsFromItems` | 8404 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateGroupHasPendingPairs` | 8422 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_saveDuplicateReview` | 8440 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateRejectedPairsAfterUndo` | 8536 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `filterDuplicateReviewGroups` | 8546 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_loadDuplicateGroup` | 8577 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `renderInventoryOperationRecovery` | 8591 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `retryPendingInventoryJournals` | 8654 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `renderDuplicateReviewPage` | 8682 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_selectedDuplicatePrimary` | 9305 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `ensureDuplicateReviewGroup` | 9311 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `setDuplicateReviewMother` | 9326 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `removeDuplicateAlias` | 9333 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `updateDuplicateGroupDecisionButtons` | 9360 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `toggleDuplicateGroupSelection` | 9386 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateEditFieldsMarkup` | 9400 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_openDuplicateDecision` | 9416 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `openDuplicateDecision` | 9564 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `toggleDuplicateEditTaskOptions` | 9571 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `closeDuplicateDecisionDialog` | 9606 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_archiveDuplicateItems` | 9613 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_createDuplicateEditTask` | 9637 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_confirmDuplicateDecision` | 9673 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `confirmDuplicateDecision` | 9898 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateTaskIsOpen` | 9905 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `refreshDuplicateTaskNotifications` | 9909 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `openDuplicateTaskCenter` | 9949 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `closeDuplicateTaskCenter` | 9962 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_updateDuplicateReviewTask` | 9967 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `openDuplicateReviewTask` | 10012 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `completeDuplicateReviewTask` | 10059 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_completeActiveDuplicateEditTask` | 10079 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `assignDuplicateReviewTask` | 10093 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `undoDuplicateReviewDecision` | 10123 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `exportDuplicateReviewReport` | 10167 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `toggleDuplicateComparison` | 10209 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `editDuplicateInventoryItem` | 10225 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `archiveDuplicateInventoryItem` | 10234 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `restoreArchivedInventoryItem` | 10271 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `deleteDuplicateInventoryItem` | 10293 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateDeleteBlockers` | 10336 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `mergeDuplicateInventoryGroup` | 10400 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `closeInventoryItemMenu` | 10407 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `setInventoryItemTracking` | 10412 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `openInventoryItemMenu` | 10437 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `bindInventoryItemLongPress` | 10548 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `getVisibleInventoryItems` | 10629 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `renderList` | 10657 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `showMoreInventoryItems` | 11231 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `getStockMonitorRows` | 11236 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `filterStockRows` | 11311 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `renderStockMonitorSummary` | 11315 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `renderOffstockTypeOptions` | 11322 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `openStockMonitor` | 11326 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `closeStockMonitor` | 11332 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `renderStockMonitor` | 11337 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `showWishlistSection` | 11436 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `setWishCurrentStep` | 11477 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `updateWishFormProgress` | 11500 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `focusWishStep` | 11527 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `toggleWishAddMore` | 11537 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderWishlistPage` | 11553 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `toggleWishlistStockedState` | 11695 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `saveWishlistItem` | 11750 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `openEditWishlistItem` | 11850 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `cancelWishlistEdit` | 11891 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `deleteWishlistItem` | 11925 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `markWishlistStockedForItem` | 11943 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `restockFromMonitor` | 11969 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `startWishlistRestock` | 11984 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `openShoeSizeCard` | 12048 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `renderShoeDetailGrid` | 12071 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `toggleDetailShoeSize` | 12140 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `_updateDetailShoeSelectionBar` | 12158 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `openSellFromSheet` | 12179 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `triggerSheetPhotoUpload` | 12205 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `openSheet` | 12233 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `closeSheet` | 12559 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `deleteShoeSizeDetail` | 12572 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `deleteItem` | 12609 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `editItem` | 12671 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `dashSetPeriod` | 12774 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `_dashDateRange` | 12784 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `_dashPeriodLabel` | 12793 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `_dashPrevDateRange` | 12801 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `_filterSalesByRange` | 12814 | named function | Sales/sales-history.js | Needs caller, export, store, side-effect and test trace |
| `_dashSumCard` | 12822 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `goDashNav` | 12851 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `_renderDashSummary` | 12872 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `renderDashboard` | 13119 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `renderSummary` | 13242 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `updateHeader` | 13247 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `updateCurrencyUI` | 13252 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `getMotivationMessages` | 13294 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `saveMotivationMessages` | 13319 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `addMotivationMessage` | 13323 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `removeMotivationMessage` | 13342 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `renderMotivationSettings` | 13352 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `showSplash` | 13388 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `closeSuccessSplash` | 13457 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `addSyncLog` | 13472 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `toggleNotifPanel` | 13474 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `clearNotifs` | 13482 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `addNotif` | 13488 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_readInstalledPluginIds` | 13548 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_migrateLegacyDuplicateRecords` | 13572 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `openDuplicateManagerFromChip` | 13614 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateManagerDefaultSettings` | 13623 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `loadDuplicateManagerSettings` | 13640 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateManagerParseAbbreviations` | 13691 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_duplicateManagerParseSynonyms` | 13703 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_saveDuplicateManagerSettings` | 13720 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `saveDuplicateManagerSettings` | 13729 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `restoreDuplicateManagerDefaults` | 13775 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `runDuplicateManagerScan` | 13787 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `initializeDuplicateManager` | 13851 | named function | plugins/duplicate-management/ (reuse existing plugin) | Needs caller, export, store, side-effect and test trace |
| `_relativeSyncTime` | 13976 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_renderGlobalSyncStatus` | 13985 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_publishSyncPluginState` | 14189 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `renderBundledPluginManager` | 14268 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `initializeBundledPlugins` | 14343 | named function | app.js - temporary startup / application orchestration | Needs caller, export, store, side-effect and test trace |
| `toggleBundledPlugin` | 14444 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `openPluginManager` | 14489 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `_formatSyncHistoryTime` | 14502 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `_formatSyncHistoryDuration` | 14507 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `renderSyncHistory` | 14517 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `clearSyncHistory` | 14623 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `showSettingsTab` | 14650 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `handleSettingsTabKey` | 14669 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `closePastSessionSheet` | 14696 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `resetAndRebuildDB` | 14707 | named function | core/database.js or core/db-migrations.js | Needs caller, export, store, side-effect and test trace |
| `_seedLocalDateStr` | 15137 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `seedDevDatabase` | 15144 | named function | core/database.js or core/db-migrations.js | Needs caller, export, store, side-effect and test trace |
| `_ensureDevSeedDataCurrent` | 16114 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `rebuildDevDatabaseWithSeed` | 16188 | named function | core/database.js or core/db-migrations.js | Needs caller, export, store, side-effect and test trace |
| `resetAllData` | 16304 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_clearAllDayReconKeys` | 16405 | named function | Keep nested with `resetAllData` in core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_preserveUserPrefs` | 16418 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `_restoreUserPrefs` | 16426 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `_clearIndexedDbStores` | 16433 | named function | core/database.js or core/db-migrations.js | Needs caller, export, store, side-effect and test trace |
| `_refreshAppAfterDataChange` | 16447 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_deleteFirebaseCollections` | 16466 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `clearLocalData` | 16517 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `clearCloudData` | 16537 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `clearBothLocalAndCloud` | 16559 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `clearAppCacheAndReload` | 16569 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `clearDayTabLocks` | 16600 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `todayDateStr` | 16617 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `fmtTime` | 16629 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `fmtFullDate` | 16635 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `isDayOpen` | 16644 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `requireCurrentOpenDay` | 16647 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `_businessDaySalesTotals` | 16664 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `_saleHasPaymentMethod` | 16722 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `_businessDayPaymentTotals` | 16730 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `_unknownSalesLabel` | 16752 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `loadActiveDay` | 16759 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `refreshDayTab` | 16774 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `createDayRecord` | 16789 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `getBusinessDay` | 16808 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `openDay` | 16816 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `closeDay` | 16876 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `confirmCloseDay` | 17045 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `startBannerClock` | 17113 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_deleteLocalRevenueForSale` | 17123 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `canMutateSale` | 17132 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `deleteSaleMonitorRows` | 17141 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `voidSale` | 17152 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `buildMissingSaleItemRecovery` | 17190 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `_voidSaleUnlocked` | 17255 | named function | Sales/sales-service.js | Needs caller, export, store, side-effect and test trace |
| `startDayTimer` | 17451 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `lockBusinessDay` | 17454 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `updateDayBanner` | 17461 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `updateDayLiveStats` | 17550 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `renderDaySessionsList` | 17849 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `viewPastSession` | 17944 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `_pastSessionCashMovementsForDate` | 18063 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `exportPastSessionTransactions` | 18077 | named function | Sales/sales-history.js | Needs caller, export, store, side-effect and test trace |
| `toggleRestock` | 18139 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `updateDetailRestockBtnLabel` | 18170 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `confirmRestock` | 18179 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `updateLowStockBadge` | 18252 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `onNewWorker` | 18339 | nested helper | Keep nested with `updateLowStockBadge` in Inventory/stock-ledger.js | Owner inferred from indentation; verify scope and callers |
| `detectBrowser` | 18419 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `getInstallSteps` | 18429 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `showInstallBanner` | 18480 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `hideInstallBanner` | 18501 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `triggerInstall` | 18506 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `dismissInstall` | 18523 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `toggleUserMenu` | 18541 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `closeUserMenu` | 18547 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `showUserProfile` | 18560 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `closeProfileSheet` | 18599 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `tidySettingsPage` | 18603 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `initCleanNumericInputs` | 18616 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `initializeAppDom` | 18645 | named function | app.js - temporary startup / application orchestration | Needs caller, export, store, side-effect and test trace |
| `hashPin` | 18698 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `verifyManagerPin` | 18713 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `navAccessKey` | 18727 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `userCanAccessNav` | 18739 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `resolveLandingPage` | 18745 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `waitForAppDb` | 18775 | named function | core/database.js or core/db-migrations.js | Needs caller, export, store, side-effect and test trace |
| `bootstrapAppData` | 18784 | named function | app.js - temporary startup / application orchestration | Needs caller, export, store, side-effect and test trace |
| `setLoginReady` | 18800 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `shakeLogin` | 18814 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `finishAuthUI` | 18822 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `applyRoleRestrictions` | 18836 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `confirmLogout` | 18882 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `logout` | 18888 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `attemptLogin` | 18942 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `checkSession` | 18988 | named function | core/auth.js | Needs caller, export, store, side-effect and test trace |
| `_showUpdateState` | 19035 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `updateUpgradeStepUI` | 19043 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `_setUpdateLastCheck` | 19072 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `checkPublishedAppVersion` | 19096 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `checkForAppUpdate` | 19127 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `_showUpdateBanner` | 19143 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `dismissAppUpdate` | 19168 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `applyAppUpdate` | 19178 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `installAppUpdate` | 19230 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `_cleanupFinanceCoherence` | 19235 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `_computeFinanceMovement` | 19263 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `getActivePurchaseBudget` | 19290 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderPurchaseListOptions` | 19307 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `selectPurchaseBudget` | 19329 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderPurchaseListItems` | 19335 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `togglePurchaseWishlistChooser` | 19422 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderPurchaseWishlistChooser` | 19430 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `assignSelectedWishlistItems` | 19459 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `updatePurchaseListItem` | 19485 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `beginPurchaseListPurchase` | 19494 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `markPurchaseListItemStocked` | 19521 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `returnPurchaseListItem` | 19536 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `moveAllPurchaseListItems` | 19548 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `emptyPurchaseList` | 19567 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `recyclePurchaseList` | 19587 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `completePurchaseList` | 19611 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `renderPurchaseListHistory` | 19632 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `budgetDateInRange` | 19687 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `computePurchaseBudget` | 19695 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `purchaseBudgetMetricsHtml` | 19738 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderPurchaseBudget` | 19760 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `savePurchaseBudget` | 19819 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `toggleShoeGroup` | 19864 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `getWishlistSuppliers` | 19881 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderWishlistSupplierOptions` | 19894 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderWishlistUnitOptions` | 19914 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `selectWishlistUnit` | 19944 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `renderWishlistSuppliers` | 19955 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `addWishlistSupplier` | 19974 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `removeWishlistSupplier` | 19990 | named function | management/wishlist.js or management/purchase-budgets.js | Needs caller, export, store, side-effect and test trace |
| `getUnits` | 20030 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `getActiveUnits` | 20040 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_saveUnits` | 20045 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `toggleUnit` | 20049 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `resetUnitsToDefault` | 20060 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `addCustomUnit` | 20070 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `removeCustomUnit` | 20097 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `renderUnitsSettings` | 20107 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `getGeminiKey` | 20128 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `saveGeminiKey` | 20132 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `clearGeminiKey` | 20154 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_aiUpdateKeyUI` | 20166 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `_aiShowFab` | 20179 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `_callGemini` | 20185 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `openAIPanel` | 20213 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `closeAIPanel` | 20229 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `aiBack` | 20235 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `aiAskMode` | 20241 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_aiShowLoading` | 20251 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `_aiShowResult` | 20260 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `_aiContext` | 20267 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `aiRestockScan` | 20303 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `aiAddToInventory` | 20393 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `aiInsights` | 20415 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `aiSendQuestion` | 20443 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_aiShowFab` | 20477 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `_gscScore` | 20495 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_gscHighlight` | 20565 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_gscSearch` | 20578 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `gscOnInput` | 20669 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `gscOnKey` | 20680 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `gscHideResults` | 20691 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `gscClear` | 20698 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `gscOpenItem` | 20706 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `gscViewAll` | 20711 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `onInventorySearch` | 20729 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `clearInventorySearch` | 20744 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `toggleTypeGroup` | 20761 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `renderItemUnitOptions` | 20775 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `selectItemUnit` | 20818 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `setItemMode` | 20832 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_getDayRecon` | 20889 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_saveDayRecon` | 20928 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_clearDayRecon` | 20946 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_clearDayReconciliationEntries` | 20959 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `initCloseDay` | 20985 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `cancelCloseDay` | 21005 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `_doCloseDay` | 21016 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `_renderOpeningSummary` | 21080 | named function | management/dashboard.js | Needs caller, export, store, side-effect and test trace |
| `_renderReconcileInsights` | 21099 | named function | Finance/business-days.js | Needs caller, export, store, side-effect and test trace |
| `_clearClosingInputsOnly` | 21341 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `_clearOpeningInputsOnly` | 21348 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `scheduleSync` | 21722 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `businessLedgerEffects` | 21855 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `normalizeBusinessLedgerAccount` | 22023 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `normalizeBusinessLedgerParty` | 22036 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerPoolEffect` | 22051 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerAccountEffect` | 22077 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerAccountBalance` | 22096 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerBalanceAnchors` | 22103 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerLatestBalanceAnchor` | 22139 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerAvailableFunds` | 22146 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerAccountBalances` | 22181 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerNetPosition` | 22203 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerRecordedValue` | 22232 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerStockValue` | 22237 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerStockValuationAtDate` | 22286 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerStockRetailValue` | 22447 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `buildBusinessLedgerData` | 22503 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerStockPurchaseSummary` | 22865 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `showBusinessLedgerCardInfo` | 22982 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerFilters` | 23019 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerEntryMatchesDirection` | 23031 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerEntryMatchesPoolDirection` | 23039 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerEntryMatchesRange` | 23050 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerDateParts` | 23055 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerSummaryForFilters` | 23074 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `businessLedgerCardEntryRows` | 23159 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `showBusinessLedgerCardEntries` | 23338 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `bindBusinessLedgerSummaryActions` | 23588 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `setBusinessLedgerStockTracking` | 23599 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `openBusinessLedgerStockEntry` | 23683 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `renderFinanceLog` | 23696 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `renderBusinessLedger` | 23808 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `getBusinessLedgerSnapshot` | 24236 | named function | services/sync-adapter.js (keep sync engine in plugins/sync-core/) | Needs caller, export, store, side-effect and test trace |
| `updateBusinessLedgerOptionSigns` | 24253 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `updateBusinessLedgerForm` | 24269 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `previewBusinessLedgerStockValue` | 24379 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `persistBusinessLedgerEntry` | 24430 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `_saveBusinessLedgerEntry` | 24473 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `saveBusinessLedgerEntry` | 24780 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `_reverseBusinessLedgerEntry` | 24789 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `reverseBusinessLedgerEntry` | 24879 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `filterBusinessLedger` | 24888 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `changeBusinessLedgerPeriod` | 24895 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `changeBusinessLedgerCustomRange` | 24903 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `openBusinessLedgerBalances` | 24907 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `saveBusinessLedgerBalances` | 24928 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `openBusinessLedgerForm` | 25018 | named function | Inventory/stock-ledger.js | Needs caller, export, store, side-effect and test trace |
| `openFinanceAssetEntry` | 25033 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `filterBalanceSheetEntryTypes` | 25037 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `openBalanceSheetEntry` | 25070 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `resetFinanceEntryTab` | 25083 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |
| `onTypeChange` | 25172 | named function | Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `_backfillSalesForItem` | 25198 | named function | Keep nested with `onTypeChange` in Inventory/categories.js | Needs caller, export, store, side-effect and test trace |
| `renderShoeSizeButtons` | 25221 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `setShoeMode` | 25256 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `initShoeCollectiveSummaryListeners` | 25284 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `updateShoeCollectiveSummary` | 25305 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `saveShoeItems` | 25310 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `toggleShoeSize` | 25520 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `openShoeSizeRestock` | 25536 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `openShoeSizeEdit` | 25583 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `closeShoeSizeActions` | 25629 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `getShoeSizeRange` | 25637 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `renderShoeRows` | 25640 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `renderShoeSummary` | 25671 | named function | Inventory/footwear.js | Needs caller, export, store, side-effect and test trace |
| `openPhotoImport` | 25689 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `closePhotoImport` | 25702 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `_piShowStep` | 25707 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `onPhotoImportFileSelected` | 25715 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `extractFromPhoto` | 25733 | named function | Inventory/product-photos.js | Needs caller, export, store, side-effect and test trace |
| `_piRenderPreviewTable` | 25843 | named function | Feature UI module (co-locate with its inventory, sales, finance, or management feature) | Needs caller, export, store, side-effect and test trace |
| `_piUpdateRow` | 25924 | named function | core/utilities.js or core/validation.js | Needs caller, export, store, side-effect and test trace |
| `_piDeleteRow` | 25933 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `piAddRow` | 25938 | named function | core/application-init.js or owning feature UI module (review section context) | Needs caller, export, store, side-effect and test trace |
| `importPhotoItems` | 25960 | named function | services/photo-import.js | Needs caller, export, store, side-effect and test trace |
| `_recalcBalance` | 26132 | named function | Finance/business-ledger.js | Needs caller, export, store, side-effect and test trace |

### Arrow-function declarations

These assigned arrow functions are separate from the named-function table. They generally belong beside their owning feature/function; the destination column is a first-pass name-based assignment.

| Variable | Current line | Proposed destination |
| `fail` | 217 | Keep with its enclosing feature function |
| `finalize` | 227 | Keep with its enclosing feature function |
| `queue` | 369 | Keep with its enclosing feature function |
| `fail` | 490 | Keep with its enclosing feature function |
| `finalize` | 499 | Keep with its enclosing feature function |
| `fail` | 628 | Keep with its enclosing feature function |
| `queueSyncRecords` | 637 | Keep with its enclosing feature function |
| `finalize` | 668 | Keep with its enclosing feature function |
| `normalizeName` | 672 | Keep with its enclosing feature function |
| `addSaleAndMonitor` | 874 | Keep with its enclosing feature function |
| `queue` | 1127 | Keep with its enclosing feature function |
| `queue` | 1229 | Keep with its enclosing feature function |
| `commit` | 1208 | Keep with its enclosing feature function |
| `queue` | 1229 | Keep with its enclosing feature function |
| `tryCommit` | 1286 | Keep with its enclosing feature function |
| `sumLegacyTypes` | 2121 | Keep with its enclosing feature function |
| `sumLedgerEffect` | 2140 | Keep with its enclosing feature function |
| `normalizeNumber` | 2399 | Keep with its enclosing feature function |
| `onSelect` | 3333 | Keep with its enclosing feature function |
| `renderList` | 3601 | Keep with its enclosing feature function |
| `setCell` | 3784 | Keep with its enclosing feature function |
| `update` | 3864 | core/utilities.js or core/validation.js |
| `countDescendants` | 4152 | Keep with its enclosing feature function |
| `rowHtml` | 4154 | Keep with its enclosing feature function |
| `onReturn` | 4904 | Keep with its enclosing feature function |
| `onPaste` | 4918 | Keep with its enclosing feature function |
| `normCode` | 5112 | Keep with its enclosing feature function |
| `finish` | 5638 | Keep with its enclosing feature function |
| `itemLine` | 5721 | Keep with its enclosing feature function |
| `wishes` | 6265 | Keep with its enclosing feature function |
| `wishes` | 6325 | Keep with its enclosing feature function |
| `wishes` | 6325 | Keep with its enclosing feature function |
| `records` | 6398 | core/application-init.js or owning feature UI module (review section context) |
| `identity` | 8399 | core/application-init.js or owning feature UI module (review section context) |
| `value` | 8547 | core/application-init.js or owning feature UI module (review section context) |
| `history` | 9265 | Keep with its enclosing feature function |
| `clearPress` | 10556 | Keep with its enclosing feature function |
| `isTracked` | 10704 | Keep with its enclosing feature function |
| `set` | 12300 | Keep with its enclosing feature function |
| `setEl` | 12873 | core/application-init.js or owning feature UI module (review section context) |
| `setEl` | 13121 | Keep with its enclosing feature function |
| `number` | 13731 | Keep with its enclosing feature function |
| `addCell` | 14552 | Keep with its enclosing feature function |
| `seedDate` | 15148 | Keep with its enclosing feature function |
| `set` | 16940 | Keep with its enclosing feature function |
| `sumDayTypes` | 17602 | Keep with its enclosing feature function |
| `set` | 17635 | Keep with its enclosing feature function |
| `setColor` | 17639 | Keep with its enclosing feature function |
| `set` | 18212 | Keep with its enclosing feature function |
| `el` | 20404 | Keep with its enclosing feature function |
| `normalize` | 20497 | Keep with its enclosing feature function |
| `DAY_RECON_KEY` | 20886 | core/application-init.js or owning feature UI module (review section context) |
| `apply` | 21873 | Keep with its enclosing feature function |
| `cashIn` | 21876 | Keep with its enclosing feature function |
| `cashOut` | 21877 | Keep with its enclosing feature function |
| `moveDate` | 22306 | Keep with its enclosing feature function |
| `stockQuantityAtDate` | 22317 | Keep with its enclosing feature function |
| `addRow` | 22394 | Keep with its enclosing feature function |
| `addEntry` | 22534 | Keep with its enclosing feature function |
| `setStockHeaderText` | 23482 | Keep with its enclosing feature function |
| `setText` | 23874 | Keep with its enclosing feature function |
| `balanceSet` | 23973 | Keep with its enclosing feature function |

### Classes

| Class | Current line | Methods found by lexical scan | Guidance |
| `DB` | 1587 | `if`, `res` | Keep class intact during first extraction; move only after its consumers are mapped. |
| `UI` | 1636 | `if`, `if`, `if`, `if`, `if`, `if`, `if`, `if` | Keep class intact during first extraction; move only after its consumers are mapped. |
| `ShoeState` | 2323 | `constructor`, `reset`, `toggleSize`, `if` | Keep class intact during first extraction; move only after its consumers are mapped. |
| `SavingOverlay` | 2352 | `constructor`, `show`, `if`, `if`, `if`, `if`, `clearInterval`, `if`, `if`, `hide`, `clearInterval`, `if`, `setTimeout`, `if`, `if` | Keep class intact during first extraction; move only after its consumers are mapped. |
## E. Duplicate, split, merge, rewrite, and keep decisions

### Duplicate declarations requiring resolution

- `_aiShowFab`: declarations at app.js:20395, app.js:20693. Verify which implementation is authoritative, merge behavior deliberately, then retain one definition and add a regression test.

### Split before extraction

- Split large UI/controller functions that both read/write data and render DOM. The exact candidates should be selected from the current source table by section and verified manually; name-based line inventory alone does not establish a safe split.
- Keep transaction-critical sequences together while separating pure calculations from presentation. Any sale, stock, business-day, or sync operation that spans stores must preserve its existing atomic transaction boundary.
- Do not extract nested helpers independently; move them with their owner, then promote only stable, independently tested helpers.

### Merge or consolidate

- Consolidate repeated implementations of a shared concern (formatting, item/footwear quantity, sync queue mutation, and report calculations) behind the existing helpers/modules listed above.
- Resolve duplicate declarations listed above before extracting either copy. Do not choose an implementation solely because it appears later in the file.
- Reuse the existing sync-core and duplicate-management plugins; avoid parallel implementations.

### Rewrite around service boundaries

- Sale create/edit/void paths: UI requests an operation; one sales service validates and performs the complete IndexedDB transaction, including stock and sync-outbox effects. Reports/UI refresh only after commit.
- Stock updates/restocking: route all quantity changes through the stock-ledger API; preserve untracked semantics and footwear parent/size consistency.
- Business-day close/lock: centralize state transitions and reconciliation rules; UI cannot bypass LOCKED restrictions.
- Photo import: parse/review first, then call inventory service for validated writes; no direct raw store writes from the import screen.
- Sync: preserve durable/idempotent outbox records and existing conflict metadata; UI modules must not write directly to Firestore.

### Keep in `app.js` temporarily

Keep only the startup/coordinator methods below while legacy callers are migrated. Their eventual contents should be short orchestration calls, not business logic:

| Method | Current line | Reason |
|---|---:|---|
| `initializeAppDom` | 18875 | DOM-ready startup orchestration and ordered feature initialization. |
| `bootstrapAppData` | 19017 | Startup data-loading coordinator; delegate actual queries/repair to services. |
| `refreshUI` | 2418 | Temporary compatibility coordinator; replace broad rendering work with feature refresh callbacks. |
| `initializeBundledPlugins` | 14557 | Temporary ordered plugin startup coordinator; plugin internals stay in their packages. |

After callers have migrated, reduce `app.js` to imports/ordered script startup and a minimal compatibility bridge, then remove the bridge in a separately tested cleanup.

## F. Safe extraction sequence and gates

1. **Baseline and inventory** - save this source map; record full test results and browser smoke behavior before any move. Confirm every HTML inline handler and `window` export for the targeted function.
2. **Pure helpers** - keep `core/utilities.js` as the single source of formatting/escaping/normalization. Run utility-focused tests and a classic-script load check.
3. **Database/schema** - maintain `core/database.js` as the single DB owner. Test fresh DB, each supported upgrade path, existing records, and transaction abort/error propagation.
4. **Stock ledger/footwear** - move one helper/service boundary at a time; test tracked/untracked, zero-stock sale guard, footwear size selection, parent-child updates, restock, and rollback on failure.
5. **Inventory CRUD and categories** - test item create/edit/delete, category changes, out-of-stock/search lists, photo retention, and sync outbox atomicity.
6. **Sales service then history UI** - test sale, edit, void/delete, max quantity, record-only behavior, footwear sale, day association, and stock restoration exactly once.
7. **Business-day and finance services** - test OPEN -> CLOSED -> LOCKED transitions, reconciliation, past-day auto-lock, withdrawals/expenses/investments, and report totals.
8. **Auth and management** - test all user roles, session restore/expiry/logout, wishlist, budgets, dashboard, and exports.
9. **Sync adapter** - preserve current sync-core ownership; test offline queue durability, retry/idempotency, multi-tab lease, conflict merge, cloud pull, and restore/rebuild workflows.
10. **Photo import and remaining UI** - test rejected/ambiguous imports, preview/cancel, validated commit, photos offline, and service-worker asset availability.
11. **Every script move** - update `index.html` order and `sw.js` precache; test clean-cache online load, offline reload, and upgrade from the prior cache. Bump deploy cache version only for release.
12. **Release gate** - run all repository tests, JS syntax checks, `git diff --check`, and manual smoke tests for login, inventory, sale, footwear, business-day close, sync status, and offline behavior. Do not push production with a failing gate.

## G. Evidence limits and change-control notes

- The named-function and arrow inventories use lexical scans, not a full ECMAScript AST. Treat declaration names/line numbers as reproducible source evidence; treat destinations as proposals requiring caller/runtime validation.
- Classic-script globals, dynamic property access, inline HTML handlers, callbacks, and plugin initialization mean a static table is not a complete dependency/call graph. Search all callers and inspect `window` exports before moving each entry point.
- Update this appendix's line numbers after each extraction; do not use old line numbers as a permanent API.
- Preserve V2 above this addendum as requested; revise architecture decisions here rather than silently rewriting V2 history.


## H. V3.1 execution-ready implementation plan

### H.1 Audited source identity

This is the reproducibility anchor for the map above. Recalculate after any source edit.

| Field | Audited value |
|---|---|
| Repository base commit | `cf089b4fe18ac44dc154926b5b1d94df4723fd75` (working tree includes six extractions) |
| Audit date | 2026-12-24 |
| `app.js` SHA-256 | `9551E034BBCCB0E74D4FCC89BF0A2F33E9054FE4C085B1424DEE8EC14AB652F7` |
| `app.js` size | 26,162 newline-separated lines; 941,094 UTF-8 bytes |
| Method-count method | Line-anchored lexical scan: 620 named functions (617 unindented, 3 indented); 62 heuristic arrow declarations; 4 classes. Not an ECMAScript AST. |

The base commit is `cf089b4`; the current working tree includes the photo-viewer, database-reader, stock-ledger, local-write, category, and footwear extractions. Shared shoe-size record APIs, `setFootwearTracking`, and single/bulk footwear restock persistence are owned by `Inventory/footwear.js`; bulk-restock controls remain in `Inventory/inventory-items.js`, and the single-size form flow remains in `app.js`. The hash above identifies the current `app.js` snapshot. Function line numbers are valid only while this hash remains unchanged.

### H.2 Current files versus proposed files

`Existing` means the path is present in the audited repository. `Proposed` means it is a future destination, not a file already created. Do not schedule work as though a proposed path exists.

| Area | Existing implementation | Proposed destination/status | Boundary decision |
|---|---|---|---|
| Database open/schema and reads | `core/database.js` | Existing; schema/open plus `dbAll`/`dbGet` now reside here | Keep schema/read ownership here; local mutation and outbox writes are in `src/transactions/transaction-service.js`. |
| Shared transaction service | `src/transactions/transaction-service.js` | Existing in the working tree; owns `_writeLocal` and `dbAdd`/`dbPut`/`dbDelete` | Preserve global names, sync metadata, and durable outbox atomicity; migrate domain transaction methods in tested slices. |
| Pure utilities | `core/utilities.js` | Existing | Reuse `fmtN`, `escapeHtml`, `sanitiseCode`, and `fmt`; do not recreate equivalents. |
| Shared photo viewer | `core/photo-viewer.js` in current working tree | Extracted in this batch | Loaded before `app.js`; the app retains the registry callbacks and public window handlers. |
| Stock ledger | `Inventory/stock-ledger.js` | Existing; owns stock movement IDs/appends, audit logging, and derived quantity updates | Reads use `core/database.js`; writes use `src/transactions/transaction-service.js`; sync metadata stays with current app/sync-core contracts. |
| Inventory UI and CRUD | `Inventory/navigation.js`, `Inventory/inventory-items.js`, `Inventory/inventory-planning.js`, `Inventory/categories.js`, and `Inventory/footwear.js` | Existing; `Inventory/inventory-service.js` and `Inventory/product-photos.js` remain proposed | Category hierarchy/filter helpers, footwear classification, shared shoe-size record APIs, and tracking mutation are extracted; UI workflows stay in their current owners until separately traced. |
| Sales | `Sales/sales.js` plus sale-persistence workflows still in `app.js` | Existing; `Sales/sales-service.js` and `Sales/sales-history.js` are proposed | Keep UI actions separate from atomic persistence; do not duplicate sale reversal or stock logic. |
| Sync | `plugins/sync-core/src/sync-engine.js` plus app outbox/persistence integration | Existing; `services/sync-adapter.js` is proposed | Sync-core remains the only retry/conflict/push-pull owner. Adapter extraction is optional and must not clone engine behavior. |
| Duplicate review | `plugins/duplicate-management/` | Existing; no second duplicate module | Extend/reuse this plugin rather than creating the V2-proposed duplicate manager again. |
| Finance/business days | Finance and business-day behavior currently in `app.js` | `Finance/business-days.js`, `Finance/business-ledger.js`, and `Finance/financial-reports.js` are proposed | The `Finance/` directory does not currently exist. Create only the first needed module, with tests and script registration, rather than scaffolding all three up front. |
| Customers | Customer workflows currently in `app.js`; stores are present | `customers/customers.js` and `customers/customer-transactions.js` are proposed | The directory does not currently exist; keep as a later phase after data and sync dependencies are mapped. |
| Management | Wishlist/planning exists in `Inventory/inventory-planning.js`; dashboard/reporting remains mixed into `app.js` | `management/` modules are proposed | The directory does not currently exist. Keep wishlist/purchase planning with its current owner until a tested extraction boundary is clear. |
| Photo import | Existing inventory planning flow | `services/photo-import.js` is proposed | It must call inventory validation/service APIs; no direct raw-store write path. |

### H.3 Verified runtime and dependency facts

These facts are directly visible in the audited files; they are not inferred from destination names.

1. `index.html` loads classic scripts in this order: `core/database.js` (including `dbAll`/`dbGet`), `src/transactions/transaction-service.js`, `core/utilities.js`, `Inventory/categories.js`, `Inventory/footwear.js`, `core/photo-viewer.js`, `Inventory/stock-ledger.js`, inventory navigation/items/planning scripts, `Sales/sales.js`, `plugins/sync-core/src/sync-engine.js`, Duplicate Manager scripts, and finally `app.js`. The shell adds the cache query string when loading. Preserve this order until a separately tested dependency change is intentional.
2. `core/database.js` defines `initDB()` and owns DB open/upgrade/schema work plus the `dbAll`/`dbGet` read helpers. Mutation wrappers and local/outbox coordination are in `src/transactions/transaction-service.js`.
3. `src/transactions/transaction-service.js` defines `_writeLocal`, `dbAdd`, `dbPut`, and `dbDelete`. `app.js` retains sync metadata/preparation globals and domain-specific atomic workflows, including `ensureSyncMetaClientId` (77) and `persistSaleAtomically` (163).
4. `Inventory/stock-ledger.js` reads through `core/database.js`, writes through `src/transactions/transaction-service.js`, and uses app/sync-core classic globals for sync metadata and change notifications; the stock audit helper, stock movement IDs, movement appends, and derived quantity updates are defined in the ledger module. It exposes selected APIs on `window`. Preserve these bindings and script order.
5. `core/utilities.js` contains pure formatting/escaping/code-normalization helpers; `tests/core-utilities.test.js` exercises the shared utility behavior and configured script scope.
6. Existing tests extract and execute functions from both `app.js` and feature files. That is useful behavior evidence, but it does not prove that every inline HTML handler, dynamic callback, or runtime caller has been found.
7. The current module model is classic scripts, not ES modules. Do not add imports/exports or a bundler as incidental extraction work. If the project elects to migrate module format later, treat it as its own phase with a compatibility plan for `window` and inline HTML handlers.
8. The photo-viewer block is now in `core/photo-viewer.js`; `app.js` still uses `_photoViewerRegistry` from photo-form callbacks, and `initializeAppDom()` still calls `initPhotoViewers()`. `tests/photo-viewer.test.js` checks the script order, precache entry, public handlers, registry idempotence, and reset behavior.
9. Shared footwear APIs (`getShoeSizes`, `normalizeShoeSizeValue`, `findShoeSizeRecord`, `ensureShoeSizeRecord`, `upsertShoeSize`, and `setFootwearTracking`) now live in `Inventory/footwear.js`. They retain their classic globals and use existing database/outbox, stock-ledger, and Firebase sync helpers; tracking feedback and other presentation handlers remain in `app.js`/`Inventory/inventory-items.js`.

### H.4 Required per-function trace before moving code

The current function table is an index of the functions still in `app.js`, not a move authorization. The stock-ledger helpers, four local-write functions, category/footwear classification helpers, shoe-size record APIs, and footwear tracking mutation already extracted are recorded in sections I.3-I.7. Every row in the phase being changed must have these fields recorded in the PR/task description or an implementation worksheet. `Untraced` means do not move yet.

| Trace field | Required evidence |
|---|---|
| Definition and owner | Exact file/line plus lexical owner; verify nested scope rather than relying on indentation. |
| Callers | Search JavaScript and HTML, including `window.name`, inline `onclick/onchange/oninput`, registered listeners and dynamic callback names. Record all found call sites. |
| Global/API contract | Globals read/written, `window` exports, DOM IDs/classes and plugin APIs used. |
| Data effects | IndexedDB stores read/written, syncable/local-only status, Firestore side effects, localStorage/session effects and audit records. |
| Transaction semantics | Stores in each transaction, commit/abort behavior, idempotency/retry behavior, and whether the operation can partially succeed. |
| Tests | Existing test file(s) that cover behavior plus a focused regression test if moving code could break the contract. |
| Destination decision | One exact existing or proposed file, or `retain in current owner`; explain any split/merge. |
| Confidence/status | `Verified`, `Partially verified`, or `Untraced`; only verified rows can enter the current phase. |

Suggested repository searches for one symbol (run from repository root):

```powershell
rg -n "\bFUNCTION_NAME\b|window\.FUNCTION_NAME" app.js Inventory Sales index.html
```

Search results are candidate references, not a complete graph: dynamic property access, generated inline handlers, and aliases need manual inspection. Do not fill a trace field with an assumption just to mark the row complete.

### H.5 V2-to-repository crosswalk and scope corrections

| V2 recommendation | V3 executable interpretation |
|---|---|
| Put the application under a new `src/` tree | Adopt `src/` gradually for new, tested ownership boundaries while preserving the current root entry point and paths. Do not relocate all current classic scripts without a separate loading/cache migration. |
| Target exactly 26 modules | Superseded by the staged 12-business-module direction. Create folders only when functionality is ready to move; do not scaffold empty folders or treat a count as a completion metric. |
| Extract database plus CRUD/repositories together | Schema/open logic and reads are in `core/database.js`; the shared local writer and CRUD wrappers now live in `src/transactions/transaction-service.js`. Preserve existing app-level compatibility names and migrate domain transaction methods in tested slices. |
| Build a new Firebase sync module | Do not replace `plugins/sync-core/`. Extract only app-side outbox/metadata integration if it reduces coupling and preserves the single sync engine. |
| Create a duplicate-manager module | Already implemented by `plugins/duplicate-management/`; reuse it. |
| Share one transaction engine across modules | `src/transactions/transaction-service.js` now centralizes local mutations and the durable outbox. Extend this same boundary for domain workflows as they are extracted; keep business-specific validation/effects and IndexedDB store sets intact. Do not add a competing transaction engine or generic event bus. |
| Add suppliers, returns, locations, and other listed business capabilities | These are architectural possibilities, not approved feature work in this refactor. Do not add domain features or database stores as a side effect of file extraction. |
| Remove legacy globals after extraction | Preserve them through the migration. Remove a global only after its HTML/JS callers are migrated and a search plus tests confirm no dependency remains. |

### H.6 Phased file map, test gates and rollback

Each phase is an independently reviewable batch. Do not start a later phase while the current phase's gate is failing. A phase may be split further; it must not be expanded to unrelated behavior changes.

| Phase | Scope and files | Required tests/evidence | Exit and rollback gate |
|---|---|---|---|
| 0. Baseline | No code move. Capture source commit/hash, current script order, DB version/store/index/key-path facts, `window` exports and inline handlers. | Run repository unit suite; record manual login, inventory, sale, footwear, business-day, sync and offline smoke results. Keep a restorable local DB copy outside production. | Do not proceed until baseline is repeatable and representative data is backed up. If not, stop and repair baseline/testing first. |
| 1. Existing extraction verification | `core/database.js`, `core/utilities.js`, `core/photo-viewer.js`, `Inventory/stock-ledger.js`, `index.html`, `sw.js` | `tests/core-utilities.test.js`, `tests/database.test.js`, `tests/photo-viewer.test.js`, `tests/business-ledger.test.js`, `tests/inventory-filters.test.js`, script-order assertions; inspect stock ledger's app-provided globals. | Confirm which boundaries are already done. Do not re-extract them or claim CRUD has moved. Roll back only a new change from this phase if baseline behavior diverges. |
| 2. Database mutation boundary (extracted; compatibility gate passed) | `src/transactions/transaction-service.js` owns `_writeLocal` and the `dbAdd`/`dbPut`/`dbDelete` wrappers; reads and schema remain in `core/database.js`. | `tests/transaction-services.test.js`, `tests/sync-progress.test.js`, `tests/database.test.js`, and the selected full suite; preserve production outbox, Development no-outbox, no-op detection, forced queue, and abort behavior. | Global names/load order and the atomic local-record + metadata + outbox transaction must remain unchanged. Continue to hold domain-specific multi-store workflows in place until their own phase gate passes. |
| 3. Inventory/footwear | Existing `Inventory/categories.js`, `Inventory/footwear.js`, `Inventory/inventory-items.js`, `Inventory/inventory-planning.js`, and `Inventory/stock-ledger.js`; a new service only for a verified boundary. | `tests/inventory-categories.test.js`, `tests/footwear-records.test.js`, `tests/inventory-filters.test.js`, `tests/item-notes.test.js`, relevant cases in `tests/business-ledger.test.js` and `tests/duplicate-manager.test.js`; test tracked/Record Only, per-size footwear, oversell guard, restock, parent-child delete, migration and sync outbox. | Stock and quantities must match baseline and stock/audit/outbox writes remain atomic. On mismatch, do not deploy; restore prior module order/code and investigate ledger ownership. |
| 4. Sales persistence/history | `Sales/sales.js` and sale persistence in `app.js`; proposed `Sales/sales-service.js` only after call graph is traced. | `tests/sales.test.js`, `tests/business-ledger.test.js`, `tests/reconcile.test.js`, sync identity/outbox cases; exercise create/edit/void, stock restoration exactly once, business date, footwear, Record Only, split tender, retries and failure rollback. | A sale must commit all required local effects together. Any duplicate stock restoration, partial commit or changed totals blocks the phase and retains the prior persistence path. |
| 5. Business day and finance | Business-day/ledger code in `app.js`; proposed `Finance/` files only as required. | `tests/business-ledger.test.js`, `tests/reconcile.test.js`, `tests/settings-tabs.test.js`; exercise OPEN/CLOSED/LOCKED rules, close/reopen, past-day lock, balances, transfers and reports. | Compare totals to baseline source records. Roll back the isolated extraction if transitions or balances differ; do not compensate with new arithmetic. |
| 6. Auth, customers, planning, dashboard | Existing shared code in `app.js` and current planning UI; proposed `core/auth.js`, `customers/`, `management/` only after owner/callers are known. | Relevant current auth/settings, sales/customer, planning, duplicate and report tests; add role/session expiry and cross-view consistency cases before moving behavior. | Preserve every user's allowed tabs/actions, offline behavior and data identity. Defer any area without adequate regression coverage. |
| 7. Sync adapter/integrations | App-side queue/metadata integration only; existing `plugins/sync-core/` and Duplicate Manager stay owners. | `tests/background-sync.test.js`, `tests/sync-progress.test.js`, `tests/production-backup.test.js`; verify durable queue, retry/idempotency, multi-tab lease, pull/push order, restore/rebuild and conflicts. | No second sync engine and no lost queue entries. If the standalone plugin harness is a required gate, fix its dependency/setup in a separate tooling change; until then mark that harness blocked, not passed. |
| 8. Script/cache/release cleanup | `index.html`, `sw.js`, `version.json`, release script; only when a module was added/moved. | Full selected test suite, JS syntax checks, `git diff --check`, clean-cache online load, offline reload, old-cache upgrade. | New assets must load in correct order and be cached. Do not release with stale cache URLs or a failing gate; bump deploy cache version only at release. |

**Actual selected suite command on Windows PowerShell:**

```powershell
$testFiles = Get-ChildItem tests -Filter '*.test.js' | ForEach-Object { $_.FullName }
node --test $testFiles
```

Also run `node --check` on each changed JavaScript file and `git diff --check`. Bare `node --test` discovers plugin harness helper files under `plugins/sync-core/src/test`; in the audited environment those fail because `fake-indexeddb/auto` is unavailable and the companion test file is launched without its setup. Do not report the bare discovery run as the repository suite, and do not install dependencies unless the project adds/declares the harness dependency.

### H.7 Rollback and release controls

- Work on a dedicated branch and make one behavior-preserving extraction per reviewable commit. Include a phase name and tests in the commit/PR description.
- Keep the old public function/export until every caller is migrated; use a forwarding wrapper only when it has one clear owner and no duplicate business logic.
- On a failing gate, stop the sequence. Revert only the isolated extraction commit or restore its prior script order; never erase unrelated work or production data.
- Do not run destructive migrations against production during development. Validate migration and restore using a copied local database first.
- Do not combine module moves with accounting changes, schema changes, feature additions, or UI redesign. Those need independent decisions and acceptance tests.
- For a deploy, update `index.html` and `sw.js` asset references together, increment the service-worker cache version, preserve `version.json` release/seed fields, and verify offline startup after deployment.

### H.8 Completion checklist for this refactor

A phase is done only when all applicable checks are true:

- [ ] Every moved function has a completed H.4 trace and one verified owner.
- [ ] All callers, inline handlers, `window` exports and dynamic callbacks continue to work or are migrated with tests.
- [ ] Database stores/indexes/key paths and record identities are unchanged unless a separately approved migration says otherwise.
- [ ] Multi-store local effects remain atomic; retries cannot duplicate sales, stock moves, audit events or outbox mutations.
- [ ] Offline mode works before, during and after a queued sync; cloud behavior remains owned by the existing sync engine.
- [ ] New scripts are ordered and precached; old clients upgrade without a blank screen or stale mixed bundle.
- [ ] Targeted and full selected test suites pass; manual smoke evidence is recorded.
- [ ] The user-facing scope is unchanged; planned future business capabilities were not added incidentally.
- [ ] The phase can be reverted without discarding unrelated changes or altering production data.



## I. Completed extraction batch 1 - shared photo viewer

| Item | Result |
|---|---|
| Source | The former pan/zoom/lightbox block at the end of `app.js` (before `initializeAppDom()`). |
| Destination | New working-tree file `core/photo-viewer.js` (292 lines). |
| Functions moved | `ensurePhotoLightbox`, `openPhotoLightbox`, `closePhotoLightbox`, `attachPhotoViewer`, and `initPhotoViewers`, with their nested pointer, pinch, reset, and layout helpers. |
| Compatibility | Preserved `window.openPhotoLightbox`, `window.closePhotoLightbox`, `window._resetPhotoPan`, the `_photoViewerRegistry` binding, and the `initializeAppDom()` call. `core/photo-viewer.js` loads before `app.js`. |
| Offline behavior | Added both bare and cache-query asset paths to `sw.js`; the current cache version is unchanged until a release is prepared. |
| Tests | New `tests/photo-viewer.test.js` covers script ordering/precache and viewer registration/idempotence/reset. Selected suite passed 217/217 after this extraction. |
| Scope remaining | This was one behavior-preserving slice, not the complete V3 refactor. Database reads moved in batch 2 and the local write/outbox service moved in batch 4; inventory, sales, finance, customer, and sync boundaries remain in their current owners pending their phase gates. |

**Historical next gate:** the database mutation trace was completed in batch 4. Domain-specific multi-store workflows still require their own H.4 trace before extraction.


## I.2 Completed extraction batch 2 - database readers

| Item | Result |
|---|---|
| Source | `_dbReady`, `dbAll`, and `dbGet` were removed from `app.js`. |
| Destination | These read-only helpers now live in `core/database.js` beside the IndexedDB open/schema owner. |
| Preserved behavior | Rejects reads while DB is unavailable; returns `[]`/`undefined` when a store is not present; propagates thrown transaction errors; uses readonly transactions. |
| Intentionally not moved | At this batch, only read helpers moved. Domain-specific multi-store transaction methods stayed in `app.js`; the low-level write boundary was extracted later in batch 4. |
| Tests | `tests/database.test.js` covers records, missing stores, unavailable DB, and thrown read failures. The full selected suite passed 219/219 after this batch. |
| Next gate | The local writer extraction is recorded in section I.4. Continue by tracing domain-specific multi-store workflows before moving them into the shared transaction boundary. |


## I.3 Completed extraction batch 3 - stock movement and audit helpers

| Item | Result |
|---|---|
| Source | Moved `recordStockAudit`, `_stockMoveId`, `_saleStockMoveId`, `recomputeDerivedQtyForItem`, and `appendStockMove` from `app.js`. |
| Destination | These functions now live in `Inventory/stock-ledger.js` alongside the existing ledger logic. |
| Preserved behavior | The global classic-script function names and call sites remain unchanged. Movement writes still use app-provided `dbPut`, `_nextHlc`, and `_queueSync`; `recordStockAudit` retains its existing `dbAdd` behavior, and sale movement identity remains deterministic from stable sale/event IDs. |
| Tests | Updated sale/sync source-extraction tests and added configured-script-scope assertions for the moved APIs. Targeted core, sales, and sync tests passed 75/75; the full selected suite passed 219/219. |
| Remaining scope | Sale and stock domain-specific multi-store transactions remain in `app.js`; simple mutations route through the shared transaction service. This helper extraction does not move those domain transaction boundaries. |


## I.4 Completed extraction batch 4 - shared local write service

| Item | Result |
|---|---|
| Source | Moved `_writeLocal`, `dbAdd`, `dbPut`, and `dbDelete` out of `app.js` as one cohesive write boundary. |
| Destination | `src/transactions/transaction-service.js`, loaded after `core/database.js` and before feature scripts/app startup. The path begins the requested `src/transactions/` target without scaffolding unused module folders. |
| Preserved behavior | Global function names and call sites remain available. Existing no-op checks, Development restrictions, force-queue validation, sync metadata, durable outbox writes, and transaction completion/error handling are unchanged. Syncable writes still commit the record, metadata, and queue entry in one IndexedDB transaction. |
| Dependencies | The module uses `db`, `_dbReady`, and `dbGet` from `core/database.js`; app-owned sync metadata/preparation globals; and `_notifySyncLocalChange` from sync-core. Calls remain deferred until after all classic scripts have loaded. |
| Tests | Updated source-extraction tests, added script-order/precache, shared-global, and aborted-write rejection assertions. Full selected suite passed 221/221; syntax checks and `git diff --check` passed. |
| Remaining scope | Specialized sale, inventory, and business-day multi-store transaction methods remain in `app.js`. They must be migrated through this same transaction boundary in later tested batches; do not claim the shared transaction-engine migration is complete yet. |

## I.5 Completed extraction batch 5 - category and footwear helpers

| Item | Result |
|---|---|
| Source | Moved the category hierarchy/filter helpers and footwear type classification out of `app.js`. |
| Destinations | `Inventory/categories.js` owns category lookup, ID normalization, ancestor/descendant checks, tree walking, parent-select population, sort order, dropdown filtering, and item type matching. `Inventory/footwear.js` owns legacy-name recognition and `isFootwearType`. |
| Compatibility | Kept the existing classic-script global function names. Categories load after shared utilities and before footwear and the inventory/sales feature scripts; app-provided `types` is read when functions are called after startup. |
| Offline behavior | Added both bare and cache-query asset paths for both modules to `sw.js`. The cache version remains unchanged until a release is prepared. |
| Tests | Added `tests/inventory-categories.test.js` for hierarchy/active-state/type-filter behavior, footwear classification, script order, and precaching. Targeted inventory/transaction tests passed 42/42; the complete selected repository suite passed 224/224. `node --check` and `git diff --check` passed. |
| Scope remaining | Category CRUD and footwear save/restock/tracking/delete UI workflows remain in their current owners. This extraction moved shared classification and hierarchy helpers only; it did not change database records, inventory behavior, or transaction boundaries. |

## I.6 Completed extraction batch 6 - shared footwear size-record APIs

| Item | Result |
|---|---|
| Source | Moved the shared size lookup, normalization, record matching, missing-record repair, and upsert helpers out of `app.js`; removed the duplicate `upsertShoeSize` implementation from `Inventory/inventory-items.js`. |
| Destination | `Inventory/footwear.js` now owns `getShoeSizes`, `normalizeShoeSizeValue`, `findShoeSizeRecord`, `ensureShoeSizeRecord`, and `upsertShoeSize`. |
| Compatibility | Preserved the existing global names and behavior. Inventory and Sales callers continue using the same API; the helpers use `dbAll`/`dbAdd`/`dbPut` and call `fbSyncShoeSize` where they did before. |
| Scope | The form-driven save routine and UI restock, tracking, and deletion handlers remain in their current owners. Their duplicate/transaction semantics need separate traces before extraction. No database schema, parent aggregation, stock ledger, or sync behavior was changed. |
| Tests | Added `tests/footwear-records.test.js` for script order/single ownership, normalized lookup/sorting, legacy/missing record repair, additive upserts, unique-key recovery, and sync callbacks. Updated `tests/item-notes.test.js` to load the new owner. Targeted inventory/sales tests passed 78/78; the complete selected repository suite passed 229/229. Syntax checks and `git diff --check` passed. |

## I.7 Completed extraction batch 7 - footwear tracking mutation

| Item | Result |
|---|---|
| Source | Extracted the shoe-size mutation branch from `setInventoryItemTracking` in `app.js`. |
| Destination | `Inventory/footwear.js` now owns `setFootwearTracking(item, trackStock, sizeId)`. The app handler still owns item lookup, the standard-item path, parent persistence, sync scheduling, rendering, header refresh, and user feedback. |
| Preserved behavior | A size-specific toggle changes only that size; a group toggle changes all sizes and the parent `isRecord` flag. Both paths recalculate the parent quantity from the current per-size tracking state and preserve the existing quantities. |
| Transaction semantics | Size records and the parent record continue to be written in the same order and through the same IndexedDB helpers as before. This extraction does not make the multi-record tracking change atomic or otherwise alter sync behavior. |
| Tests | Updated `tests/inventory-filters.test.js` to exercise a single-size toggle followed by group-level Record Only/tracking toggles. The targeted footwear/inventory tests passed 42/42; the complete selected repository suite passed 229/229. Syntax checks and `git diff --check` passed. |

## I.8 Completed extraction batch 8 - bulk footwear restock persistence

| Item | Result |
|---|---|
| Source | Moved the persistence work from the active `confirmBulkShoeRestock` implementation in `app.js`; removed duplicate bulk-restock UI handlers from `app.js`. |
| Destination | `Inventory/footwear.js` owns `persistFootwearBulkRestock`. `Inventory/inventory-items.js` owns size selection, validation feedback, modal state, refreshes, and success feedback. |
| Preserved behavior | Selected tracked sizes are incremented by the requested amount; parent quantity is recomputed from all current sizes; one stock-purchase finance entry is recorded; records are synced and inventory/dashboard views refreshed. Record Only sizes are rejected before writes. |
| Ledger and outbox | Each selected size now gets one `receive` movement with a per-modal reference ID. Movement writes go through `appendStockMove`, preserving derived quantities, audit logging, and the durable sync outbox. The modal blocks concurrent submit and creates a new reference for each new restock action. |
| Transaction semantics | The workflow remains a sequence of durable local writes, not one multi-store atomic transaction. No schema or cache-version changes were made. |
| Related fix | Corrected `setFootwearTracking` placement so it is defined at module scope and available to the app wrapper. |
| Tests | Added focused assertions for size/parent totals, finance amount and quantity, one movement and sync call per selected size, rejection of Record Only sizes before writes, and propagation of local write failures. Targeted footwear/inventory/sales tests passed 82/82; the full repository suite passed 233/233. Syntax checks and `git diff --check` passed. |

## I.9 Completed extraction batch 9 - single-size footwear restock persistence

| Item | Result |
|---|---|
| Source | Extracted the persistence and side effects from the `shoe_restock_` branch in `saveItem()`; form validation, price parsing, quantity-limit feedback, list refresh, and user feedback remain in `app.js`. |
| Destination | `Inventory/footwear.js` now owns `persistFootwearSingleSizeRestock`; it shares the restock finance/sync completion helper with `persistFootwearBulkRestock`. |
| Preserved behavior | The selected size still adds stock based on ledger-readable quantity, retains the 999,999 limit, accepts edited buy/sell prices, recalculates parent quantities/prices, and records the same stock-purchase investment. |
| Ledger and outbox | The existing atomic item/size/movement transaction remains in use. The helper recomputes derived quantities, audits and queues the movement, and syncs the updated item and size once. Single-size movement IDs now include a unique operation token so later restocks of the same size do not overwrite earlier movements. |
| Transaction semantics | Item, size, and movement remain atomic in the existing adapter; derived-cache repair, movement outbox/audit, and finance effects follow after that transaction. No schema or cache-version changes were made. |
| Tests | Added tests for atomic adapter arguments, derived-quantity recomputation, one audit/outbox/sync/finance effect, write-failure propagation, and the active `saveItem()` delegation. Targeted footwear/inventory/sales tests passed 84/84; the full repository suite passed 235/235. Syntax checks and `git diff --check` passed. |

## I.10 Completed extraction batch 10 - standard-item restock persistence

| Item | Result |
|---|---|
| Source | Moved standard-item restock persistence and `persistStockMutationAtomically` out of `app.js`; removed the duplicate legacy standard-restock implementation in `Inventory/inventory-items.js`. |
| Destination | `Inventory/stock-ledger.js` now owns `persistStockMutationAtomically` and `persistStandardItemRestock`. `confirmRestock` in `app.js` remains the active detail-sheet controller and now delegates writes to the ledger service. |
| Preserved behavior | Tracked items add the requested quantity and optional buy/sell prices, update quantity caches and profit, record the stock-purchase finance entry, sync the item, and refresh the existing inventory/detail views. |
| Safety | Footwear must use size-level restock, and Record Only items cannot be restocked. The quantity limit remains 999,999 and write failures return through the existing UI error handler. |
| Ledger and outbox | The item and `receive` movement remain in one IndexedDB transaction; stock movement metadata and sync outbox entries preserve the existing syncable behavior. Restock IDs include a unique operation token. |
| Tests | Added standard-restock tests for quantity/prices/profit, finance/sync, footwear and Record Only rejection, and atomic write-failure propagation. Targeted stock-ledger, inventory, footwear, and sync tests passed; the full repository suite passed 238/238. Syntax checks and `git diff --check` passed. |

## I.11 Completed extraction batch 11 - footwear edit and delete boundaries

| Item | Result |
|---|---|
| Source | Extracted footwear size edit selection and footwear size deletion persistence out of `app.js`; item-level deletion remains owned by the Duplicate Manager plugin. |
| Destination | `Inventory/footwear.js` owns `resolveFootwearSizeForEdit` and `deleteFootwearSize`. `app.js` keeps edit-form population and delete confirmation/refresh feedback. |
| Preserved behavior | Edit defaults to a tracked size, then falls back to the first size. Existing sales-history and stock-movement guards prevent unsafe size deletion; successful deletion recalculates and syncs the footwear parent total. |
| Safety | Size deletion with sales or stock movement history throws explicit errors. UI deletion confirmation and post-delete sheet/list refresh remain unchanged. Item-level deletion continues through `window.DuplicateManager.deleteItems`. |
| Tests | Added footwear edit-size selection and delete success/history guards. Existing edit/delete detail-sheet regressions are updated to provide the shared footwear boundaries. Targeted delete/edit/footwear tests passed 62/62; the full repository suite passed 241/241. Syntax checks and `git diff --check` passed. |

## I.12 Inventory issue fixes 1-7

| Item | Result |
|---|---|
| 1. Ledger-aware quantity ownership | Added `getAvailableStock(item, sizeId)` in `Inventory/stock-ledger.js` as the canonical Inventory read boundary for item and size quantities. Existing restock/delete/stock-list callers now route through it while `readableStockQty` remains a compatibility fallback. |
| 2. Save operation locking and ID | `saveItem()` now owns an in-flight guard and generates one deterministic operation ID per save attempt. The ID is attached to footwear restock, footwear edit, standard edit, and standard stock-movement references. |
| 3. Canonical Inventory CRUD ownership | The active save/delete/edit/restock handlers remain in `app.js`; duplicate legacy write implementations in `Inventory/inventory-items.js` are demoted or no longer exported as canonical handlers. Footwear persistence is delegated to `Inventory/footwear.js` and stock persistence to `Inventory/stock-ledger.js`. |
| 4. Atomic stock mutations | Standard and footwear item/size/movement restock/edit paths use the existing atomic IndexedDB mutation adapters. The parent footwear total and size record are written by the same size-mutation adapter for edit/restock. |
| 5. Footwear parent/size consistency | Footwear edit/restock recalculates parent quantity and cache from current size records. Size deletion recomputes and persists parent quantity and cache after removing the size. |
| 6. Safer footwear mutation IDs | Added `parseFootwearMutationId()` for `shoe_restock_` and `shoe_edit_` prefixes. Item IDs and size values are parsed structurally instead of ambiguous regex capture. |
| 7. Safer delete behavior | Footwear size deletion rejects sales and stock-movement history before deletion and recomputes parent totals after success. Item deletion remains synchronized through the Duplicate Manager and existing delete sync-pending/recovery journal behavior. |
| Tests | Added mutation-ID parsing coverage and retained existing footwear/stock-ledger/inventory regressions. Targeted inventory fixes pass 112/112; the full repository suite passes 242/242. Syntax checks and `git diff --check` pass. |

## I.13 Inventory issue fixes 8-10 - delete rollback and recovery UX

| Item | Result |
|---|---|
| 8. Concurrent delete rollback | Delete validation now rechecks the selected item snapshot before applying the soft-delete journal. Sales integrity, item status, and concurrent item changes remain protected by the existing sync lock and rollback journal. |
| 9. Delete/Archive UX | Inventory long-press menus now expose `Archive` separately from `Delete`. Stock-bearing item deletion is blocked with guidance to move/write off stock or archive the item. Archive operations use the Duplicate Manager journal path. |
| 10. Journal recovery | Delete journals retain explicit `syncWrites`, including deleted item and audit records. Pending sync recovery retries those writes; `recovery_required` journals remain untouched until manual recovery. Failed retries remain sync-pending and increment their retry count. |
| Tests | Added delete-journal sync-write and retry/recovery coverage. Targeted Duplicate Manager and inventory tests passed 69/69; the full repository suite passed 243/243. Syntax checks and `git diff --check` passed. |

## I.14 Remaining inventory, sale, auth, and reconciliation fixes

| Item | Result |
|---|---|
| Persistence | Standard item create/edit and footwear batch save now have shared atomic persistence helpers. Legacy duplicate delete/edit/restock handlers in `Inventory/inventory-items.js` were demoted. |
| Sale integrity | Sale void rejects missing quantities, uses ledger-aware stock reads, preserves missing-item recovery, and treats UI refresh failures as post-commit warnings instead of void failures. |
| Concurrency | Duplicate delete rechecks item status and stock immediately before applying the local soft-delete and rejects stock changed after preflight. |
| Authorization | Logout clears active pages, sheets, search state and save locks. Navigation remains role-gated and PIN values are no longer stored separately from PIN hashes. |
| Reconciliation | The standalone reconciliation script excludes Record Only footwear sizes and ignores parent aggregate movements when validating per-size stock. |
| Tests | Added Record Only reconciliation, concurrent delete, save-persistence, sale void and inventory guard coverage. The final repository suite passed 245/245. Syntax checks and `git diff --check` passed. |

## I.15 Completed extraction batch 15 - sale persistence service

| Item | Result |
|---|---|
| Source | `persistSaleAtomically`, `persistQuickSaleWithoutInventory`, `persistQuickSellAtomically`, `persistSaleEditAtomically`, and `persistSaleVoidAtomically` were removed from `app.js`. |
| Destination | `Sales/sales-service.js` now owns the atomic Sale persistence boundary. `Sales/sales.js` retains sale UI/search/history/edit controllers and delegates persistence to the service globals. |
| Compatibility | Preserved all five `window.persist...` globals and existing caller contracts. The service loads before `Sales/sales.js`, sync-core, Duplicate Manager, and `app.js`. |
| Offline behavior | IndexedDB store sets, stock movement IDs, HLC metadata, sync queue/outbox writes, and local notifications remain unchanged. The service is included in the service-worker asset list. |
| Tests | Added a one-owner assertion and updated Sales/sync source-extraction tests to load the service. The complete selected repository suite passed 246/246. Syntax checks and `git diff --check` passed. |
| Remaining scope | Finance/business-day, auth/customer/planning/dashboard extraction, optional app-side sync adapter extraction, and release-cleanup verification remain gated work. No accounting or user-role behavior was changed in this batch. |
