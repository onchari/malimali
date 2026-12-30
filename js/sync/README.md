# Sync engine

These modules are the app's always-on Firebase sync engine, used by both
Production and Staging. The engine must
remain available regardless of whether the optional sync UI plugin is
enabled.

## Responsibilities

- Firebase initialization, environment-aware collection names, and realtime
  listeners.
- Durable outbox processing, leases, retries, dead-letter handling, push/pull,
  recovery, and sync status.
- Cloud restore, duplicate reconciliation, and sync administration actions
  currently grouped with the engine.

How a phone stays up to date, cheapest first:

1. **First download.** A collection without a cursor is read once, in pages of
   500 and in reference order. The position is saved after each page.
2. **Live updates** (`live.js`). One listener per collection starts at the
   `_serverSyncAt` cursor and moves it on, so it also brings what changed while
   the app was closed. While all of them work, nothing else is downloaded.
3. **Fallback.** Only when live updates do not work, the phone tries again with
   growing waits, and downloads changes directly if they cannot get through.
4. **Daily check.** Once a day, records written by very old versions without
   `_serverSyncAt` are looked up by `_syncUpdatedAt`.

Listeners stop after three minutes in the background and start again when the
app is opened. New cursors are read from two seconds earlier until live updates
have run for a while ("settled"), because uploads can arrive out of order.
Quick edits wait up to eight seconds for each other and upload once. When
Firestore reports that the daily limit is used up, syncing pauses for an hour
and changes stay in the outbox. `tests/cloud-usage.test.js` guards these costs.

Settings → Sync Logs shows the latest 500 local pull and push attempts, with
device ID/name, environment, timestamps, duration, per-collection counts,
result, and any error. History stays in the device's IndexedDB and is not
uploaded to Firestore.

The client uses Hybrid Logical Clocks and per-record versions to compare
concurrent writes. Server cursors prevent device clock skew from ordering
incremental pulls, but old clients can still write records without
`_serverSyncAt` until server-enforced version gates are added. Cross-device
tombstone retention, atomic multi-record pull transactions, user-resolvable
conflict queues, server-enforced authentication/version gates, and
reconciliation against cloud checksums require additional backend/schema or
UX support and are not provided by this client-only change.

The host retains IndexedDB schema management and the transaction-level local
write adapters. Business writes and their outbox records must remain atomic in
the same IndexedDB transaction. The engine consumes those host-provided
adapters, DB helpers, UI feedback helpers, and Firebase imports.

## Relationship IDs

IndexedDB auto-increment IDs are local to each device and must not be used as
cross-device foreign keys. Outbound sales, shoe sizes, stock moves, and stocked
wishlist/purchase-history references carry stable item document IDs
(`itemFbId`, or `stockedItemFbId` for wishlist records); stock moves also carry
`sizeFbId`. Pulls translate those stable IDs back to the receiving device's
local IDs. Legacy records can use source client/ID mappings; ambiguous
stock-move references fail visibly rather than being attached to a possibly
unrelated local item.

## Conflict-safe writes

Foreground outbox writes compare the queued HLC/version with the current
Firestore document inside a transaction. If the cloud version wins, the
incoming record is reconciled locally instead of overwriting it. Background
uploads perform the same comparison and condition the REST write on the
document's `updateTime`; a concurrent change is re-read before retrying.
Incoming HLCs (or legacy sync versions when no HLC exists) advance the
persisted device clock before the record is applied, so the next local
mutation sorts after every observed remote mutation.

## Loading and compatibility

The engine has no dependencies beyond the Firebase SDK, which
`firebase-sdk.js` loads separately.

`Sync_UI_plugin` remains a separate optional presentation layer. Do not make
the core engine conditional on the UI plugin's enabled state.
