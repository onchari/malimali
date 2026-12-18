# Sync Core Plugin

The Sync Core Plugin contains the app's always-on Firebase sync engine. It is
loaded as a classic script before `app.js` in both Production and Staging. It
must remain available regardless of whether the optional sync UI plugin is
enabled.

## Responsibilities

- Firebase initialization, environment-aware collection names, and realtime
  listeners.
- Durable outbox processing, leases, retries, dead-letter handling, push/pull,
  recovery, and sync status.
- Cloud restore, duplicate reconciliation, and sync administration actions
  currently grouped with the engine.

Routine pulls and realtime listeners are filtered by each collection's
`_serverSyncAt` cursor; foreground Firestore transactions and background REST
writes assign that field using Firestore server time. A secondary
`_syncUpdatedAt` cursor with a 10-minute overlap catches older clients that
do not write the server field. Changes are read in pages of 500 and
collections are processed in reference order. Startup,
reconnect, visibility recovery, and manual sync pull incrementally before
draining the local outbox. One tab per browser profile owns realtime listeners
and a 15-minute fallback poll; other tabs refresh from shared local IndexedDB
updates. The app does not periodically scan complete collections. When a
cursor is missing, a fully synced local collection is read once to establish a
baseline; explicit cloud restore also performs a full read.

Settings → Sync Logs shows the latest 500 local pull and push attempts, with
device ID/name, environment, timestamps, duration, per-collection counts,
result, and any error. History stays in the device's IndexedDB and is not
uploaded to Firestore.

Duplicate item identities are surfaced in Inventory's Duplicate review page
instead of being merged automatically during sync. The user selects the item
to keep before a supported standard-item merge; sales and stock-movement
references are reassigned and the duplicate cloud identity is tombstoned.
Footwear merges remain disabled because size-level movement references need
separate reconciliation. Review state and editing tasks sync through
`duplicate_reviews`; every decision is also stored as an append-only
`duplicate_review_events` record. Deletion is blocked when transaction
references exist.

The client uses Hybrid Logical Clocks and per-record versions to compare
concurrent writes. Server cursors prevent device clock skew from ordering
incremental pulls, but old clients can still write records without
`_serverSyncAt` until server-enforced version gates are added. Cross-device
tombstone retention, atomic multi-record pull transactions, user-resolvable
conflict queues, server-enforced authentication/version gates, and
reconciliation against cloud checksums require additional backend/schema or
UX support and are not provided by this client-only change.

Firestore quota errors pause realtime listeners, polling, and background
uploads; pending local changes stay queued. Foreground and service-worker sync
share a cooldown in IndexedDB with jittered exponential retry (starting at
five minutes, capped at one hour). The client-time pull safety pass remains
enabled until older app versions can no longer write records without
`_serverSyncAt`.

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

`src/sync-engine.js` is a dependency-free browser classic script. Load it after
the feature scripts but before `app.js`. The existing global functions and
state variables are preserved to avoid changing inventory, sales, settings,
and service-worker integrations.

`plugins/sync-ui` remains a separate optional presentation layer. Do not make
the core engine conditional on the UI plugin's enabled state.

Production and Staging must use matching engine files. The service worker
pre-caches both the versioned and unversioned engine URLs; bump its cache
version whenever the app is deployed.
