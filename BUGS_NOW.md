# Inventory CRUD and Void Operations: Current Status

Static audit of Inventory add/edit/restock/delete/void behavior. Findings marked
confirmed are supported directly by the current code; items marked risk require
runtime or concurrency reproduction. Status updated 2026-12-24.

## Latest fixes

- Inventory and footwear stock lists now use ledger-backed quantity snapshots
  and render in batches of 50; exact duplicate identities remain flagged even
  when Duplicate Manager detection is disabled.
- Pending inventory operation journals are visible from Inventory > Duplicates;
  safe sync-pending journals can be retried, while rollback failures are clearly
  marked for manual recovery.
- Voiding a sale with a missing item stays blocked unless the operator confirms
  recovery from the sale snapshot. Recreated records and the void are committed
  atomically; conflicting product codes are not overwritten.
- Business Ledger stock valuation uses ledger balances when available and
  current stored quantities only when no ledger movement exists.

These changes have focused automated coverage. Browser-level, multi-device,
large-catalogue, and partial-failure validation is still required.

## Fix status

The first five critical items have initial fixes in place:

- canonical new-item and standard edit stock writes use atomic IndexedDB
  transactions;
- `saveItem()` has an in-flight guard;
- the legacy Inventory script save implementation is demoted to a named legacy
  function, leaving `app.js` as the canonical save handler;
- delete sync queue failures are reported as sync-pending instead of presenting
  a successful local delete as a failed operation; and
- standard item saves update `qtyCache` alongside quantity.

These fixes require browser/concurrency regression runs before they can be
considered fully validated.

Additional fixes in this pass:

- footwear restock/edit identifiers are parsed structurally and size records,
  parent totals, and stock movements are written atomically;
- sale-edit stock movements use the sale edit timestamp as a stable event key;
- delete sync-pending status is surfaced from duplicate review and detail flows;
- delete and inventory recovery journals now retain explicit sync writes; retries process sync-pending journals without replaying manual-recovery journals;
- inventory item menus expose Archive separately from Delete, and Delete warns before stock-bearing actions;
- stale seed-version tests are aligned with the current seed metadata.

Browser/concurrency, partial-failure, and large-catalogue performance cases
still require dedicated runtime testing and are tracked as validation gaps
below rather than claimed as proven bugs fixed.

### Code-level status

| Area | Status |
|---|---|
| Inventory save submission guard | Implemented |
| Canonical save handler | `app.js` is the active handler; legacy script copy renamed |
| Standard add/edit stock and movement writes | Atomic locally for the canonical paths |
| Footwear restock/edit stock, parent, and movement writes | Atomic locally |
| Delete sync-pending reporting/retry scheduling | Implemented |
| Sale void missing quantity handling | Missing quantities are rejected instead of defaulted |
| Sale edit compensation identity | Stable edit timestamp/event key used |
| Stock list and current stock valuation | Ledger-backed snapshot; remaining legacy readers still need review |
| Duplicate/concurrent add check | Rechecked under the sync lock on canonical add |
| Large catalogue rendering | 50-item batches; performance benchmark remains |
| Pending delete/stock sync status | Visible and retryable from Inventory > Duplicates |
| Missing-item sale void | Explicit snapshot recovery; code conflicts remain blocked |
| Browser partial-failure/concurrency proof | Not claimed; requires runtime testing |

## Historical audit findings from an earlier code snapshot

The numbered findings below predate later fixes and are retained as audit
history, not as a current list of confirmed bugs. Use the status table above
and the validation gaps below for current state.

1. **Inventory writes were non-atomic**
   - Item/size records are saved before stock movements, photos, investments,
     wishlist updates, and sync work complete.
   - A failure after the item or size write can leave stock and ledger
     data partially recorded.
   - Relevant code: `Inventory/inventory-items.js` (`saveItem()`), `app.js`
     (`saveItem()`), `appendStockMove()`, `persistStockMutationAtomically()`.

2. **No operation-level save lock or idempotency guard**
   - `saveItem()` has an overlay but no submission/in-flight guard.
   - Rapid repeated taps or concurrent calls can enter the save path more than
     once, especially while duplicate checks or async writes are pending.
   - Relevant code: `saveItem()` in `Inventory/inventory-items.js` and `app.js`.

3. **Multiple Inventory CRUD implementations are maintained**
   - Similar add/edit/restock implementations exist in
     `Inventory/inventory-items.js` and `app.js`.
   - The shell loads the Inventory script before `app.js`, so behavior can
     differ or be replaced depending on exported/global definitions.
   - Obsolete handlers should be reconciled or removed.

4. **Delete can be locally applied and still fail from sync handling**
   - Duplicate-manager deletion may mark items deleted locally, then report
     sync pending if queueing fails.
   - Callers can show an error after the local operation partially completed,
     encouraging retries or perceived hangs.
   - Relevant code: `plugins/duplicate-management/index.js`
     (`deleteItems()`).

5. **Stock quantity sources can diverge**
   - Raw `qty`, `qtyCache`, and ledger-derived available stock are mixed in
     Inventory and reconciliation paths.
   - Stale caches, migrations, or partial restocks can make delete checks,
     displays, restocks, and void restoration disagree.
   - This is tracked as `INV-003` in `ISSUE_TRACKER.md`.

## Medium priority

6. **Restock and edit writes can be split**
   - Some paths update `items` or `shoe_sizes` and append `stock_moves`
     separately.
   - Partial failures can create quantity changed/no movement or movement/no
     quantity/cache update.

7. **Parent shoe totals and per-size records are updated in separate writes**
   - Footwear edit/restock updates size records, then recalculates and saves
     parent totals/prices separately.
   - Failure or interrupted refresh between writes can leave parent and size
     stock inconsistent.

8. **Footwear edit/restock identifiers are brittle**
   - Shoe edit/restock IDs are assembled and split using underscore and numeric
     parsing.
   - Codes or identifiers containing/including unexpected separators or
     nonstandard size values can be misparsed.

9. **Delete status/rollback may be fragile under concurrent changes**
   - Delete validates status transitions and sales integrity, then rolls back or
     creates recovery/sync-pending journals on failure.
   - Concurrent tabs/devices or partial writes can produce unclear recovery
     states.

10. **Delete UX combines archive, write-off, and delete semantics**
    - Positive stock blocks deletion and requires another stock action.
    - Users may retry Delete for historical or stock-bearing products instead
      of choosing archive/write-off/move stock.

11. **Delete journals may require user-visible recovery**
    - `sync_pending` and `recovery_required` states are not a clear normal
      retry workflow in the main delete UI.

12. **Historical sale void is blocked when an inventory item is missing**
    - `_voidSaleUnlocked()` returns if a sale with `itemId` references no item.
    - Soft-deleted, archived, merged, or remotely missing items can make sale
      void behavior depend on item availability/status.

13. **Void restoration mixes derived stock reads with raw quantity writes**
    - Void uses `readableStockQty()`, mutates `qty`, and writes a stock move.
    - If raw/cache/ledger values disagree, restoration or parent footwear totals
      can be wrong.

14. **Void refresh failures are reported after commit**
    - Successful void commit followed by refresh failure is reported as “Sale was
      voided, but a screen refresh failed.”
    - Sync/UI partial failures can remain confusing and appear to be hangs or
      double operations.

15. **Missing/legacy sale quantities default to 1**
    - `_voidSaleUnlocked()` defaults missing quantities to 1.
    - Missing, malformed, legacy, or unexpectedly zero quantities can restore
      the wrong stock.

16. **Sale edits create fresh stock-movement events**
    - Sale edit and repeated/offline edit flows need strict regression coverage
      to ensure compensating movements are not duplicated or omitted.

17. **Code and duplicate checks are not transactional**
    - Save performs code/duplicate checks, then writes independently.
    - Concurrent tabs/devices can change Inventory between check and write.

18. **Large Inventory renders all filtered records**
    - CRUD-triggered refresh/render can be slow or appear hung for a large
      catalogue.
    - Existing Inventory tests intentionally cover every filtered item without
      pagination.

19. **CRUD depends heavily on global UI state**
    - `currentDetailId`, `_selectedShoeSize`, `_editingItemId`, hidden edit IDs,
      and form state must remain synchronized.
    - Closing sheets, tab changes, stale selections, or interrupted async work
      can edit/delete/save against the wrong item or leave the form in edit mode.

20. **Standalone stock reconciliation is not a complete guarantee**
    - Reconciliation and stock views need a canonical opening-plus-movement
      expected stock equation.
    - Parent footwear and per-size movements can still require careful
      normalization.

## Test status

- `tests/inventory-filters.test.js`: 27/27 passing.
- Existing tests cover inventory filtering/sorting, duplicate groups,
  footwear detail/deletion basics, item identity/alias checks, and deletion
  blockers.

Not comprehensively covered:

- rapid repeated Save;
- partial item/stock-movement write failures;
- concurrent tabs/devices;
- stale `qty`/`qtyCache` versus ledger values;
- delete with sync pending;
- delete rollback/recovery;
- sale void/edit retry and legacy/missing quantities;
- large-catalogue refresh performance.

## Recommended first fix

1. Add an inventory operation in-flight lock and deterministic operation ID.
2. Make item/size/stock-movement writes atomic.
3. Standardize one canonical ledger-aware available-stock helper.
4. Normalize delete/archive/write-off UX and retry/recovery states.
5. Make void and sale-edit compensation deterministic and tested.
