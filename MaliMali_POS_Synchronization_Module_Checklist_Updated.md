# MaliMali POS -- Synchronization Module Implementation Checklist

**Project:** MaliMali POS\
**Architecture:** Offline-first PWA \| JavaScript \| Firebase \|
IndexedDB\
**Purpose:** End-to-end implementation, verification and release
checklist for the synchronization module.

> **Implementation rule:** Extend the existing synchronization services
> rather than creating parallel engines. Reuse existing Firebase
> download/upload functions, IndexedDB persistence, queue processing,
> logging and retry mechanisms wherever practical. Do not duplicate
> functionality that is already implemented and verified.

## How to use this checklist

For every item: 1. Inspect the current implementation before changing
code. 2. Classify the item as **Existing**, **Partial**, **Missing**, or
**Not Applicable**. 3. Record the relevant source files, data stores,
Firebase collections and existing tests. 4. Implement only what is
missing or incomplete. 5. Add or update automated tests. 6. Mark an item
**Passed** only after the behaviour has been verified.

### Status values

-   [ ] Not started
-   [ ] In progress
-   [ ] Implemented -- awaiting tests
-   [ ] Testing
-   [ ] Passed
-   [ ] Failed
-   [ ] Blocked
-   [ ] Not applicable

------------------------------------------------------------------------


# Stage-based synchronization execution model

This section defines the **runtime stages** that a synchronization session must pass through. The stages provide an observable, ordered workflow; they do not introduce a second sync engine. Each stage must call the existing or planned shared services and the First Sync / normal sync workflows described later in this checklist.

## A. Stage execution rules

- [ ] Assign every synchronization run a unique `syncRunId`.
- [ ] Identify the workflow as `first_sync`, `normal_sync`, `reconciliation`, or another explicitly supported run type.
- [ ] Execute stages in the defined order unless a stage is explicitly marked optional or conditionally skipped.
- [ ] Give every stage a stable `stageId`, display name and sequence number.
- [ ] Persist stage transitions when needed for recovery and operational history.
- [ ] Start a stage only after its prerequisites and entry conditions pass.
- [ ] Mark a stage `completed` only after its work and required persistence have succeeded.
- [ ] Mark a stage `failed`, `interrupted` or `skipped` with a reason; do not silently advance.
- [ ] Resume from the last safely committed checkpoint, not merely from the last stage that started.
- [ ] Keep stage orchestration separate from the underlying download, upload, queue, retry and persistence implementations.
- [ ] Coalesce duplicate triggers into the active run rather than starting competing sessions.
- [ ] Release the sync lock/lease in a guaranteed cleanup path, including failures and cancellation.
- [ ] Derive progress from records, batches or operations actually processed; never use simulated percentages.

### Stage statuses

| Status | Meaning |
|---|---|
| `pending` | Stage has not started. |
| `running` | Stage is actively executing. |
| `completed` | Stage work and its completion conditions succeeded. |
| `failed` | Stage encountered a non-recoverable error for the current attempt. |
| `interrupted` | Stage stopped before completion, for example because the app closed or connectivity was lost. |
| `paused` | Stage was deliberately paused and can be resumed. |
| `skipped` | Stage was not required; a reason must be recorded. |

A retry may move a failed or interrupted stage back to `running`. Preserve the previous attempt information in the run history.

## B. First-time synchronization stages

First Sync is a device initialization workflow. Firebase supplies the existing business dataset; records are persisted into IndexedDB. The device must not enter normal upload processing until initialization, validation and catch-up have succeeded.

| Order | Stage ID | Stage | Main work and exit condition |
|---:|---|---|---|
| 1 | `AUTHENTICATE` | Authentication | Confirm a valid signed-in session. Stop if authentication is missing or expired. |
| 2 | `RESOLVE_BUSINESS` | Business identification | Resolve the authenticated user's business ID and verify access to that business. |
| 3 | `REGISTER_DEVICE` | Device registration | Obtain the stable device ID and register/update the device against the correct business. |
| 4 | `CHECK_INITIALIZATION` | Initialization check | Read device-and-business initialization metadata. If already complete and local data is valid, route to normal sync rather than rerunning First Sync. |
| 5 | `VALIDATE_CONNECTIVITY` | Connectivity validation | Verify actual Firebase reachability and permissions, not only the browser's online flag. |
| 6 | `PREPARE_INITIAL_SYNC` | Sync preparation | Acquire the shared device sync lock, create the run record, initialize checkpoints and capture a consistent cloud snapshot/version boundary. |
| 7 | `DOWNLOAD_SETTINGS` | Business settings | Download and persist business settings and required configuration. |
| 8 | `DOWNLOAD_MASTER_DATA` | Master data | Download categories and units before products; then customers and suppliers. Apply the dependency order defined by the actual schema. |
| 9 | `DOWNLOAD_TRANSACTIONS` | Transaction data | Download sales and purchases after their referenced master records; download payments after referenced transactions. |
| 10 | `DOWNLOAD_INVENTORY` | Inventory data | Download inventory movements and authoritative stock balances, or rebuild balances only after all relevant movements are present. |
| 11 | `DOWNLOAD_ATTACHMENTS` | Images and attachments | Download required attachment metadata and binaries according to the attachment policy. This stage may be skipped with a recorded reason if no attachments exist or the device uses deferred downloads. |
| 12 | `PERSIST_LOCAL_DATA` | Local persistence | Ensure every downloaded batch is committed to its correct IndexedDB store with stable IDs and idempotent upserts. If persistence occurs within each download stage, this stage verifies/finishes outstanding commits rather than copying data a second time. |
| 13 | `VALIDATE_INITIAL_DATA` | Data integrity validation | Validate required counts where available, references, business ownership, duplicates and stock integrity. |
| 14 | `INITIAL_CATCH_UP` | Initial catch-up | Fetch and apply changes made after the captured initialization boundary. Preserve local records created during initialization. |
| 15 | `COMPLETE_INITIALIZATION` | Initialization completion | Persist the completed device/business initialization status and completion timestamp only after all required gates pass. |
| 16 | `HANDOVER_NORMAL_SYNC` | Normal sync handover | Release First Sync ownership safely and start/enable the existing normal sync workflow. |

### First Sync stage gates

- [ ] Stages 1–5 must pass before the initial dataset download begins.
- [ ] Stage 6 must establish a recoverable run and a consistent initialization boundary.
- [ ] Data download stages must follow the actual collection dependency graph.
- [ ] A failed entity must not erase or invalidate successfully committed entities.
- [ ] A stage checkpoint must advance only after the corresponding local batch is committed.
- [ ] Stage 13 must block completion if required relationships or stock integrity checks fail.
- [ ] Stage 14 must account for cloud changes made while the initial download was in progress.
- [ ] Stage 15 must not run when required stages are failed, interrupted or incomplete.
- [ ] Stage 16 must not enable normal upload processing before Stage 15 succeeds.
- [ ] Local sales or other writes made during First Sync must remain intact and be queued for normal sync after handover.

## C. Normal synchronization stages

Normal synchronization is the recurring workflow after a device has been initialized. It must orchestrate the existing queue, uploader, downloader, dependency handling, retry and persistence services.

| Order | Stage ID | Stage | Main work and exit condition |
|---:|---|---|---|
| 1 | `TRIGGER_SYNC` | Sync trigger | Accept an eligible trigger (local change, startup, visibility/reconnect or manual request); coalesce it with an active run. |
| 2 | `PRECHECK_SYNC` | Pre-sync validation | Confirm authentication, business scope, initialization completion, schema compatibility and Firebase availability. |
| 3 | `ACQUIRE_SYNC_LOCK` | Sync coordination | Acquire the shared device-level lock/lease and confirm no First Sync or incompatible migration is active. |
| 4 | `PREPARE_QUEUE` | Queue preparation | Read eligible queued operations, validate payloads and preserve operation ordering. Do not create a parallel queue. |
| 5 | `RESOLVE_DEPENDENCIES` | Dependency analysis | Identify ready, blocked and failed operations using the shared entity dependency definitions. |
| 6 | `UPLOAD_CHANGES` | Upload processing | Upload eligible local operations in safe batches using stable operation IDs/idempotency keys. |
| 7 | `VERIFY_UPLOADS` | Upload verification | Confirm cloud acknowledgement before marking queue operations complete or removing them. |
| 8 | `DOWNLOAD_CHANGES` | Download processing | Fetch remote changes using the existing per-entity cursors/change tokens. |
| 9 | `APPLY_LOCAL_CHANGES` | Local database updates | Apply remote changes to IndexedDB without overwriting unresolved local edits. |
| 10 | `APPLY_DELETIONS` | Deletion synchronization | Apply deletion markers/tombstones and prevent stale devices from resurrecting deleted records. |
| 11 | `SYNC_ATTACHMENTS` | Attachment synchronization | Process eligible attachment transfers and update their parent-record metadata. Skip with reason when no work is pending. |
| 12 | `RECONCILE_DATA` | Data reconciliation | Run reconciliation when due or explicitly requested; identify and safely repair permitted discrepancies. |
| 13 | `VALIDATE_SYNC_RESULT` | Data integrity validation | Validate affected records, dependencies and critical stock/transaction invariants. |
| 14 | `COMMIT_CHECKPOINTS` | Checkpoint update | Persist successful pull cursors, acknowledgements and run checkpoints atomically where required. |
| 15 | `COMPLETE_SYNC` | Sync completion | Record run outcome, counts, timestamps and remaining work; report partial completion accurately. |
| 16 | `RELEASE_SYNC_LOCK` | Lock release | Release the lease in cleanup and allow queued/coalesced triggers to be considered. |

### Normal sync stage gates

- [ ] Stage 2 blocks synchronization when authentication, business scope, initialization or schema checks fail.
- [ ] Stage 3 prevents concurrent processing by multiple tabs/workers on the same device.
- [ ] Stage 4 uses the existing queue and does not duplicate queued operations.
- [ ] Stage 5 blocks only operations whose required dependencies are unavailable; unrelated work can proceed when safe.
- [ ] Stage 6 never uploads an uninitialized local dataset as authoritative cloud state.
- [ ] Stage 7 acknowledges only confirmed cloud writes.
- [ ] Stages 8–10 use existing download cursors and deletion rules.
- [ ] Stage 11 transfers attachments only when eligible and does not block unrelated record sync unless the parent record requires the attachment.
- [ ] Stage 12 runs only when due or requested and does not duplicate normal pull/push processing.
- [ ] Stage 13 checks the affected data and critical business invariants.
- [ ] Stage 14 never advances a checkpoint past uncommitted data.
- [ ] Stage 15 distinguishes full success, partial success and failure.
- [ ] Stage 16 releases the lock even after exceptions, cancellation or tab shutdown recovery.

## D. Supporting processes that can run across stages

These are cross-cutting services, not extra sequential stages. They should be invoked by the stage that needs them.

- [ ] **Error classification and recovery:** classify authentication, permission, validation, dependency, conflict, quota, transient network and permanent errors; apply the existing retry policy where appropriate.
- [ ] **Conflict management:** detect and resolve or surface concurrent edits according to entity-specific rules.
- [ ] **Queue compaction:** compact only semantically safe operations without losing financial, audit or stock-impacting events.
- [ ] **Schema compatibility and migrations:** complete required migrations before a workflow uses the affected stores or payload schema.
- [ ] **Network adaptation:** adjust batch size/concurrency or pause transfers based on actual service/network quality.
- [ ] **Device health monitoring:** update last-seen, last-successful-sync, pending work and error summaries.
- [ ] **Logging and diagnostics:** record structured stage events, correlation IDs and actionable error context without sensitive payloads.
- [ ] **Tombstone lifecycle:** retain and collect deletion markers according to the defined inactive-device safety policy.

## E. Stage record and observability requirements

Persist enough information to reconstruct a run after refresh, browser closure or a crash. A suggested logical shape is:

```js
{
  syncRunId: "stable-run-id",
  workflow: "first_sync", // or "normal_sync"
  deviceId: "device-id",
  businessId: "business-id",
  status: "running",
  currentStageId: "DOWNLOAD_MASTER_DATA",
  startedAt: "ISO-8601 timestamp",
  completedAt: null,
  stages: [{
    stageId: "DOWNLOAD_MASTER_DATA",
    sequence: 8,
    status: "running",
    startedAt: "ISO-8601 timestamp",
    completedAt: null,
    entity: "products",
    processedCount: 120,
    successCount: 118,
    failedCount: 2,
    checkpoint: "last-committed-cursor",
    attempt: 1,
    errorCode: null,
    errorMessage: null
  }]
}
```

This is an illustrative logical model, not a requirement to store all stage data in one record. Use the existing metadata/log stores where possible and avoid unbounded run documents.

- [ ] Store run-level identity, workflow, business, device, status and timestamps.
- [ ] Store stage ID, sequence, status, start/end time and attempt number.
- [ ] Store entity/batch/cursor details when relevant.
- [ ] Store processed, successful and failed counts when they can be measured accurately.
- [ ] Store a safe error code/message and a correlation ID.
- [ ] Store the last committed checkpoint separately from the last attempted item.
- [ ] Retain a bounded history of completed runs and stage events.
- [ ] Expose current stage and stage history to the Sync Management page.
- [ ] Make retry/resume actions invoke the coordinator; do not let the UI directly manipulate queue internals.
- [ ] Show remaining work only when it can be calculated reliably.
- [ ] Distinguish `completed with pending work` from `fully synchronized`.

## F. Stage-based QA acceptance scenarios

- [ ] First Sync runs all required stages in order on a new device.
- [ ] An already initialized device skips First Sync and enters normal sync.
- [ ] Offline or Firebase-unavailable conditions stop at connectivity validation without corrupting initialization state.
- [ ] Refresh or browser closure during a download resumes from the last committed batch checkpoint.
- [ ] A failed entity can be retried without redownloading or duplicating completed entities.
- [ ] A validation failure prevents initialization completion and normal-sync handover.
- [ ] A cloud change made during First Sync is applied during initial catch-up.
- [ ] A local sale created during First Sync is preserved and queued after handover.
- [ ] A normal sync trigger during First Sync is coalesced or deferred; it cannot run upload stages concurrently.
- [ ] Two tabs cannot execute the same stage/queue work concurrently.
- [ ] A normal sync with no queued uploads still performs eligible downloads.
- [ ] A dependency-blocked operation remains pending while unrelated eligible operations proceed.
- [ ] A partial upload acknowledgement does not mark the entire batch successful.
- [ ] An attachment failure is reported without incorrectly failing unrelated record transfers.
- [ ] A reconciliation discrepancy is recorded and only safe repairs are applied automatically.
- [ ] Every failed/interrupted stage exposes its reason and a valid retry/resume path.
- [ ] Stage progress and record counts match actual processed work.
- [ ] Locks are released or safely expire after success, failure, cancellation and tab crash.
- [ ] Run history accurately distinguishes full success, partial success, failure and interruption.

## G. Mapping runtime stages to implementation phases

The runtime stages above are the sequence shown to users and operators. The numbered implementation phases below remain the engineering work breakdown. They are related but are not interchangeable.

| Runtime workflow area | Existing checklist phases to implement/verify |
|---|---|
| Shared stage orchestration, state and lock | Phases 1–2 and 7 |
| First Sync stages 1–6 | Phases 3–5 and 18 |
| First Sync download, persistence and validation stages 7–15 | Phase 5, plus Phases 12–14 where applicable |
| First Sync handover and normal sync stages 1–16 | Phases 6–15 |
| Stage display, run history and diagnostics | Phase 16 |
| Stage acceptance, regression and release | Phases 17–20 |


# Phase 1 -- Project assessment and preparation

## 1.1 Inspect the existing implementation

-   [ ] Identify the current sync manager and its entry points.
-   [ ] Identify the existing local database technology and IndexedDB
    schema.
-   [ ] List all local stores and their corresponding Firebase
    collections.
-   [ ] Identify existing upload, download, queue, retry and
    conflict-handling services.
-   [ ] Identify all existing sync triggers: record changes, application
    startup, visibility changes, reconnect and manual sync.
-   [ ] Inspect the current cross-tab lock or lease implementation.
-   [ ] Inspect idempotency-key generation and duplicate-operation
    prevention.
-   [ ] Inspect existing dependency ordering and failed-dependency
    handling.
-   [ ] Inspect existing sync logs, error records and Settings
    diagnostics.
-   [ ] Identify the current authentication and business-isolation
    rules.
-   [ ] Identify current image/file storage locations and metadata
    handling.
-   [ ] Map existing tests to sync services and supported data entities.
-   [ ] Record known gaps, duplicate implementations and technical debt.

## 1.2 Establish implementation boundaries

-   [ ] Preserve the existing local-first write model: save locally
    before queueing cloud work.
-   [ ] Preserve the existing normal sync engine and its public
    interfaces unless a change is required.
-   [ ] Do not introduce a second queue, sync manager or retry engine
    for the same responsibilities.
-   [ ] Define which functionality belongs to First Sync and which
    belongs to normal synchronization.
-   [ ] Define shared services for metadata, locking, logging,
    connectivity and validation.
-   [ ] Confirm all supported entities and their dependencies with the
    actual database schema.
-   [ ] Define measurable success criteria for initial sync, normal sync
    and reconciliation.

# Phase 2 -- Synchronization architecture and foundation

## 2.1 Shared synchronization services

-   [ ] Provide one shared sync coordinator for device-level
    synchronization.
-   [ ] Provide a shared metadata service for device, business, schema
    and checkpoint state.
-   [ ] Provide a shared logger with structured events and correlation
    identifiers.
-   [ ] Provide a shared lock/lease mechanism to prevent competing sync
    processes.
-   [ ] Provide a shared connectivity/network-quality service.
-   [ ] Provide shared error classification and retry-policy utilities.
-   [ ] Provide shared entity dependency definitions.
-   [ ] Provide shared data validation utilities.
-   [ ] Ensure services expose clear states and outcomes to the Sync
    Management page.
-   [ ] Ensure shared services can be tested independently.

## 2.2 Synchronization state model

-   [ ] Define device-level states for initialization and normal
    synchronization.
-   [ ] Define job-level states: queued, running, completed,
    interrupted, failed and cancelled where applicable.
-   [ ] Define entity-level states and progress.
-   [ ] Define operation-level states for queued, attempted,
    acknowledged and permanently failed work.
-   [ ] Persist state transitions where recovery requires them.
-   [ ] Ensure displayed progress is derived from actual work, not
    simulated percentages.
-   [ ] Define how a process recovers when the browser closes or the tab
    crashes.

# Phase 3 -- Device registration and identity

## 3.1 Device registration

-   [ ] Generate or obtain a stable device identifier.
-   [ ] Persist the identifier locally so it remains stable across
    application restarts.
-   [ ] Register the device against the authenticated business and user
    context.
-   [ ] Store device name/label where supported.
-   [ ] Store first-seen and last-seen timestamps.
-   [ ] Store application version and supported schema version.
-   [ ] Store device registration status.
-   [ ] Prevent one device's initialization state from initializing
    another device.
-   [ ] Handle local storage reset or browser data removal safely.
-   [ ] Prevent a device from being associated with the wrong business.

## 3.2 Device health and activity

-   [ ] Record last successful sync time.
-   [ ] Record last attempted sync time.
-   [ ] Record last error time and error summary.
-   [ ] Record last known connectivity state.
-   [ ] Record pending upload and download counts.
-   [ ] Record device/application version.
-   [ ] Expose device health without exposing sensitive record contents.
-   [ ] Mark stale devices using a documented threshold.
-   [ ] Distinguish a device that is offline from one that is active but
    failing to sync.

# Phase 4 -- Authentication, business scope and permissions

-   [ ] Confirm authentication before any business data download or
    upload.
-   [ ] Resolve the authenticated user's business identifier.
-   [ ] Scope every Firebase read and write to the authenticated
    business.
-   [ ] Validate business ownership/association for every operation.
-   [ ] Enforce role-based permissions for sync actions.
-   [ ] Prevent unauthorized users from viewing other devices' sync
    details.
-   [ ] Handle expired sessions during a sync operation.
-   [ ] Pause or stop protected operations after logout.
-   [ ] Prevent data from one business being written into another
    business's local stores.
-   [ ] Test permission-denied responses and revoked access.
-   [ ] Avoid storing credentials or sensitive authentication tokens in
    sync logs.

# Phase 5 -- First Sync detection and initialization

The First Sync process initializes a new device with existing business
data from Firebase. Firebase is the source of existing business data
during initialization; IndexedDB becomes the device's local operational
database after successful initialization.

## 5.1 First Sync detection

-   [ ] Check whether the current device has completed initial
    synchronization.
-   [ ] Check that the initialization record belongs to the current
    device and business.
-   [ ] If initialization is complete, start the existing normal sync
    process.
-   [ ] If initialization is incomplete, do not start normal upload
    processing prematurely.
-   [ ] Distinguish a genuinely new device from a previously initialized
    device whose local data is temporarily unavailable.
-   [ ] Do not interpret empty local collections on a new device as
    cloud deletions.
-   [ ] Persist initialization state locally and, where appropriate, in
    the device registry.

## 5.2 Connectivity and setup checks

-   [ ] Require internet connectivity before downloading initial cloud
    data.
-   [ ] Verify Firebase access before starting the full download.
-   [ ] Display a clear offline message and a retry action.
-   [ ] Confirm the authenticated business context.
-   [ ] Confirm that the device has the required local storage capacity
    where feasible.
-   [ ] Prevent two First Sync processes from running on the same
    device.
-   [ ] Prevent normal sync from competing with First Sync.

## 5.3 First Sync entity download order

Verify the actual schema relationships and adjust the order if required.

-   [ ] Download business settings.
-   [ ] Download categories.
-   [ ] Download units of measurement.
-   [ ] Download products after categories and units are available.
-   [ ] Download customers.
-   [ ] Download suppliers.
-   [ ] Download sales after products and customers are available.
-   [ ] Download purchases after products and suppliers are available.
-   [ ] Download payments after the referenced sales and purchases are
    available.
-   [ ] Download inventory movements after products and related
    transactions are available.
-   [ ] Download stock balances after products and inventory movements
    are available, or download authoritative balances.
-   [ ] Include every other business entity required by the actual
    application.
-   [ ] Document dependencies and ordering for each supported entity.
-   [ ] Do not calculate stock balances from incomplete transaction or
    movement data.

## 5.4 Download and persistence behaviour

-   [ ] Download records in manageable batches.
-   [ ] Use stable cloud document IDs as local record identifiers.
-   [ ] Persist each successful batch to the correct IndexedDB store.
-   [ ] Use idempotent upserts so retries do not create duplicates.
-   [ ] Commit data and its checkpoint consistently.
-   [ ] Avoid loading the entire business dataset into memory at once.
-   [ ] Handle empty collections as valid results where appropriate.
-   [ ] Handle pagination and continuation tokens correctly.
-   [ ] Ensure a failed entity does not erase successfully downloaded
    entities.
-   [ ] Protect local records created during initialization from being
    overwritten.
-   [ ] Capture a consistent initialization boundary, such as a server
    snapshot/version or equivalent.
-   [ ] Fetch changes made after that boundary before declaring
    initialization complete.

## 5.5 First Sync progress and checkpoints

-   [ ] Display overall First Sync progress.
-   [ ] Display the current entity being downloaded.
-   [ ] Display progress for each entity/category.
-   [ ] Display downloaded record counts.
-   [ ] Display total counts when they are reliably available.
-   [ ] Persist a checkpoint for each entity.
-   [ ] Persist the last successfully committed document/batch cursor.
-   [ ] Persist entity status and completion timestamp.
-   [ ] Resume from the last committed checkpoint after refresh or
    restart.
-   [ ] Do not skip records between batches when resuming.
-   [ ] Do not repeat already committed work in a way that creates
    duplicates.
-   [ ] Allow retry of a failed entity without discarding successful
    entities.
-   [ ] Clearly distinguish interrupted, failed and completed states.

## 5.6 First Sync validation and handover

-   [ ] Validate downloaded record counts where authoritative counts are
    available.
-   [ ] Validate required foreign-key/reference relationships.
-   [ ] Identify products with missing categories or units.
-   [ ] Validate transaction references to products, customers and
    suppliers.
-   [ ] Validate payment references to sales or purchases.
-   [ ] Validate inventory movement references.
-   [ ] Validate stock balances using authoritative values or a complete
    movement set.
-   [ ] Verify that local writes made during initialization are
    preserved and queued.
-   [ ] Fetch and apply cloud changes after the initialization boundary.
-   [ ] Mark the device initialized only after all required validation
    succeeds.
-   [ ] Persist initialization completion status and timestamp.
-   [ ] Automatically hand over to the existing normal sync engine.
-   [ ] Verify that the POS can operate offline after initialization.

# Phase 6 -- Normal synchronization

## 6.1 Upload processing

-   [ ] Upload locally queued changes to Firebase.
-   [ ] Preserve the existing local-first save behaviour.
-   [ ] Process operations in the required dependency order.
-   [ ] Use stable operation IDs/idempotency keys.
-   [ ] Make retries safe against duplicate cloud writes.
-   [ ] Acknowledge/remove queue entries only after confirmed success.
-   [ ] Preserve failed operations with their original payload and
    diagnostic context.
-   [ ] Avoid uploading uninitialized or incomplete local datasets as
    authoritative state.
-   [ ] Validate business ownership before upload.
-   [ ] Ensure a partial batch failure does not incorrectly acknowledge
    uncommitted operations.

## 6.2 Download processing

-   [ ] Pull remote changes for all supported entities.
-   [ ] Apply remote changes to the correct IndexedDB stores.
-   [ ] Use stable document IDs and idempotent upserts.
-   [ ] Apply changes in dependency-safe order.
-   [ ] Avoid overwriting unsynced local changes without an explicit
    conflict policy.
-   [ ] Track download cursors or equivalent progress markers.
-   [ ] Handle deleted records using the agreed deletion/tombstone
    model.
-   [ ] Ensure repeated downloads do not create duplicates.
-   [ ] Record the last successful pull position/time per entity.

## 6.3 Existing automatic triggers

Verify existing triggers rather than adding duplicates.

-   [ ] Sync after relevant local data changes.
-   [ ] Sync on application startup when eligible.
-   [ ] Sync when the application becomes visible, subject to
    throttling.
-   [ ] Sync when network connectivity returns.
-   [ ] Support the existing manual **Sync now** action.
-   [ ] Ensure triggers call the shared coordinator.
-   [ ] Coalesce repeated triggers while a sync is already running.
-   [ ] Do not start normal sync while First Sync or a required
    migration is incomplete.

# Phase 7 -- Queue management and concurrency protection

## 7.1 Queue integrity

-   [ ] Ensure every queued operation has a stable unique ID.
-   [ ] Store entity, operation type, record ID, business ID and
    timestamps.
-   [ ] Store attempt count and last error information.
-   [ ] Preserve operation ordering where order affects business
    correctness.
-   [ ] Prevent the same operation from being queued repeatedly.
-   [ ] Compact superseded operations only when doing so is semantically
    safe.
-   [ ] Do not compact away financial, audit or stock-impacting events.
-   [ ] Handle create-then-update sequences safely.
-   [ ] Handle create-then-delete sequences according to the documented
    policy.
-   [ ] Ensure queue compaction preserves the final intended state and
    required audit history.

## 7.2 Race-condition protection

-   [ ] Use a device-level lock or lease for sync execution.
-   [ ] Ensure only one active sync coordinator owns the lease.
-   [ ] Handle lease expiry after a crashed or suspended tab.
-   [ ] Prevent two tabs from processing the same queue item
    concurrently.
-   [ ] Re-check ownership before committing progress or acknowledging
    work.
-   [ ] Use atomic local transactions for queue and checkpoint updates.
-   [ ] Prevent a late response from an old worker overwriting newer
    state.
-   [ ] Test simultaneous edits to the same record.
-   [ ] Test sync triggers firing while another sync is active.

# Phase 8 -- Collection dependency management

-   [ ] Maintain a central dependency map for all synchronized entities.
-   [ ] Define parent/child relationships for each entity.
-   [ ] Process parent records before dependent records where required.
-   [ ] Block an operation when a required dependency has not
    synchronized.
-   [ ] Record the dependency causing the block.
-   [ ] Retry blocked operations after the dependency succeeds.
-   [ ] Avoid blocking unrelated entities unnecessarily.
-   [ ] Detect missing or permanently unavailable references.
-   [ ] Surface unresolved dependency errors in the Sync Management
    page.
-   [ ] Add tests for dependency chains and circular dependency
    protection.

# Phase 9 -- Conflict detection and resolution

-   [ ] Define conflict detection rules for concurrent local and remote
    edits.
-   [ ] Track the version or update timestamp needed to detect stale
    writes.
-   [ ] Define resolution rules by entity and field where necessary.
-   [ ] Avoid blindly applying last-write-wins to financial or
    stock-critical records.
-   [ ] Preserve transaction history and auditability.
-   [ ] Detect conflicts involving deletion versus update.
-   [ ] Record the local and remote versions needed for diagnosis.
-   [ ] Surface unresolved conflicts to an authorized user.
-   [ ] Ensure resolution is idempotent and repeatable.
-   [ ] Test simultaneous changes from two devices.

# Phase 10 -- Periodic data reconciliation

-   [ ] Define a configurable reconciliation interval.
-   [ ] Reconcile local and cloud data even when no local queue
    operation is pending.
-   [ ] Compare entity counts or other reliable summaries where
    appropriate.
-   [ ] Compare version markers, update timestamps or change tokens.
-   [ ] Detect records missing locally.
-   [ ] Detect records missing remotely.
-   [ ] Detect stale local records.
-   [ ] Detect inconsistent references and relationships.
-   [ ] Detect stock balance discrepancies using a defined authoritative
    rule.
-   [ ] Repair safe discrepancies automatically.
-   [ ] Route ambiguous or high-risk discrepancies for review rather
    than silently overwriting data.
-   [ ] Record reconciliation start, completion, results and errors.
-   [ ] Ensure reconciliation does not duplicate normal upload/download
    work.
-   [ ] Throttle reconciliation to avoid excessive Firebase reads and
    writes.
-   [ ] Provide a controlled manual reconciliation action for authorized
    users.

# Phase 11 -- Deletion handling and tombstone lifecycle

-   [ ] Represent synchronized deletions with tombstones or an
    equivalent durable deletion marker.
-   [ ] Include business/entity/record identifiers and deletion
    version/time.
-   [ ] Propagate deletions to other devices.
-   [ ] Prevent an old device from re-uploading a deleted record as a
    new active record.
-   [ ] Distinguish soft deletion from permanent deletion.
-   [ ] Retain tombstones long enough for inactive devices to receive
    them.
-   [ ] Define a safe retention period based on device activity and
    business requirements.
-   [ ] Garbage-collect tombstones only when the retention/safety
    conditions are met.
-   [ ] Handle devices that reconnect after an extended offline period.
-   [ ] Preserve audit and legal records according to business rules.
-   [ ] Test deletion propagation, delayed devices and re-creation
    scenarios.

# Phase 12 -- Schema compatibility and migrations

-   [ ] Maintain an explicit local database schema version.
-   [ ] Maintain a sync payload/schema version.
-   [ ] Record the schema version supported by each registered device.
-   [ ] Define ordered, repeatable local migrations.
-   [ ] Ensure migrations preserve existing local data.
-   [ ] Make interrupted migrations recoverable.
-   [ ] Prevent normal sync from running against an incompatible schema.
-   [ ] Define compatibility behaviour for older application versions.
-   [ ] Handle unknown fields without destructive data loss where
    feasible.
-   [ ] Version serialized queue payloads.
-   [ ] Migrate or safely reject queued operations created by older
    versions.
-   [ ] Test upgrades from every supported previous schema version.
-   [ ] Test migration failure, restart and recovery.

# Phase 13 -- Network-aware adaptive synchronization

-   [ ] Detect online/offline state.
-   [ ] Distinguish connectivity from actual Firebase service
    availability.
-   [ ] Detect repeated network failures and unstable connections.
-   [ ] Adapt batch size to network quality and failure rate.
-   [ ] Reduce concurrency on weak or unstable connections.
-   [ ] Pause large downloads/uploads when appropriate.
-   [ ] Resume safely when connectivity improves.
-   [ ] Avoid rapid retry loops while offline.
-   [ ] Respect browser/application background limitations.
-   [ ] Display the current network/sync condition to the user.
-   [ ] Ensure network adaptation never bypasses data-integrity rules.

# Phase 14 -- Image and attachment synchronization

-   [ ] Identify which entities support images or file attachments.
-   [ ] Separate attachment metadata from binary content.
-   [ ] Define the authoritative cloud storage location for each
    attachment.
-   [ ] Queue attachment uploads independently but link them to their
    parent record.
-   [ ] Upload attachments in manageable chunks where supported.
-   [ ] Track upload/download progress and attachment status.
-   [ ] Use stable attachment IDs and idempotent upload behaviour.
-   [ ] Verify file size, type and integrity where feasible.
-   [ ] Avoid downloading all large attachments during critical First
    Sync if the product supports deferred download.
-   [ ] Clearly show pending, downloading, uploaded and failed
    attachment states.
-   [ ] Retry failed attachment transfers without duplicating files.
-   [ ] Handle a parent record whose attachment has not yet
    synchronized.
-   [ ] Apply access controls to attachment downloads.
-   [ ] Test missing, corrupt, oversized and interrupted attachments.

# Phase 15 -- Error classification and recovery

-   [ ] Classify errors as temporary, permanent, authorization,
    validation, dependency, conflict, quota/rate-limit, schema or
    storage errors.
-   [ ] Define retry eligibility for each error class.
-   [ ] Apply exponential backoff with jitter to retryable errors.
-   [ ] Respect server retry guidance where available.
-   [ ] Avoid retrying permanent validation or permission errors
    indefinitely.
-   [ ] Preserve failed operation details and original error context.
-   [ ] Record attempt count and last attempted time.
-   [ ] Provide manual retry for eligible failures.
-   [ ] Ensure manual retry preserves the original operation identity.
-   [ ] Provide a clear resolution path for non-retryable errors.
-   [ ] Avoid silently discarding failed operations.
-   [ ] Ensure logs do not expose credentials or unnecessary personal
    data.

# Phase 16 -- Dedicated Sync Management page

The Sync Management page must present actual synchronization state and
operational detail. It must not display simulated progress or duplicate
sync processing logic.

## 16.1 Overall dashboard

-   [ ] Display overall sync status: idle, syncing, paused, offline,
    completed or failed.
-   [ ] Display last successful synchronization time.
-   [ ] Display current sync start time and elapsed duration.
-   [ ] Display overall progress when it can be calculated reliably.
-   [ ] Display pending upload count.
-   [ ] Display pending download count.
-   [ ] Display failed operation count.
-   [ ] Display blocked operation count.
-   [ ] Display the current device and business context.
-   [ ] Display a clear status when First Sync is required or in
    progress.

## 16.2 Current stage and process visibility

-   [ ] Display the current stage, such as initialization, download,
    upload, validation, reconciliation or recovery.
-   [ ] Display what is currently being synchronized.
-   [ ] Display the current entity/collection.
-   [ ] Display completed stages.
-   [ ] Display remaining stages.
-   [ ] Display the next stage where known.
-   [ ] Display whether the process is waiting for connectivity, a
    dependency or a retry delay.
-   [ ] Display stage start time and duration.
-   [ ] Explain why progress is paused or blocked.

## 16.3 Entity/collection monitoring

-   [ ] List every supported synchronized entity.
-   [ ] Display per-entity status.
-   [ ] Display upload and download direction separately.
-   [ ] Display pending, processed, successful and failed counts where
    available.
-   [ ] Display last successful sync time per entity.
-   [ ] Display current entity error and affected record where safe.
-   [ ] Allow an authorized user to inspect relevant entity details.
-   [ ] Avoid exposing sensitive record contents in general status
    views.

## 16.4 Pending work and queue visibility

-   [ ] Show queued operations by entity and operation type.
-   [ ] Show the oldest pending operation age.
-   [ ] Show blocked operations and their dependency reason.
-   [ ] Show retrying operations and next retry time.
-   [ ] Show failed operations separately from pending operations.
-   [ ] Provide navigation to the affected business record where
    possible.
-   [ ] Ensure displayed counts match the underlying queue.

## 16.5 Logs and diagnostics

-   [ ] Display chronological sync events.
-   [ ] Include timestamps, stage, entity, direction and outcome.
-   [ ] Include a correlation/job ID for related events.
-   [ ] Explain failures in understandable language.
-   [ ] Preserve technical details for authorized diagnostics.
-   [ ] Include retry attempts and recovery outcomes.
-   [ ] Include First Sync checkpoints and validation results.
-   [ ] Include reconciliation summaries.
-   [ ] Filter logs by date, status, entity and event type.
-   [ ] Support safe export/copy of diagnostic information where
    required.
-   [ ] Redact credentials, tokens and sensitive payload values.

## 16.6 Failed operations and recovery controls

-   [ ] Show the failure reason.
-   [ ] Show the affected entity and record reference.
-   [ ] Show the number of attempts and last attempt time.
-   [ ] Show whether automatic retry is scheduled.
-   [ ] Provide manual retry where appropriate.
-   [ ] Provide a safe way to inspect or resolve permanent errors.
-   [ ] Do not provide a destructive "clear queue" action without
    safeguards and authorization.
-   [ ] Confirm user intent before any destructive recovery action.
-   [ ] Record user-triggered recovery actions in the audit log.

## 16.7 Sync history and multi-device view

-   [ ] Display recent sync sessions.
-   [ ] Show start/end time, duration, result and records processed.
-   [ ] Allow users to inspect a session's stages and errors.
-   [ ] Display registered business devices for authorized roles.
-   [ ] Show each device's last seen and last successful sync time.
-   [ ] Show device sync health and pending work where available.
-   [ ] Distinguish stale/offline devices from devices with sync errors.
-   [ ] Avoid presenting stale device information as live status.

## 16.8 Data integrity, performance and connectivity

-   [ ] Display the latest reconciliation result.
-   [ ] Display unresolved data-integrity warnings.
-   [ ] Display unresolved dependency or conflict counts.
-   [ ] Display sync duration and throughput where measurable.
-   [ ] Display current connectivity state.
-   [ ] Display retry/backoff state when waiting.
-   [ ] Display attachment transfer progress separately where useful.
-   [ ] Ensure metrics are based on actual recorded events.

## 16.9 Controls, notifications and responsive behaviour

-   [ ] Provide the existing **Sync now** action.
-   [ ] Provide retry actions for eligible failed work.
-   [ ] Provide manual reconciliation only to authorized roles.
-   [ ] Provide pause/resume only if the sync architecture supports safe
    pausing.
-   [ ] Explain the effect of every available control.
-   [ ] Notify users of important failures without flooding them with
    repeated messages.
-   [ ] Make the page usable on desktop and mobile.
-   [ ] Support loading, empty, offline, interrupted and error states.
-   [ ] Ensure screen readers and keyboard navigation can interpret
    status and progress.
-   [ ] Ensure the page refreshes from the shared sync state rather than
    running its own sync engine.

# Phase 17 -- QA test coverage

## 17.1 First Sync scenarios

-   [ ] **FS-T01 -- New device logs in for the first time:** First Sync
    starts after required connectivity checks.
-   [ ] **FS-T02 -- Previously initialized device logs in again:**
    Normal sync starts; First Sync does not run again.
-   [ ] **FS-T03 -- Internet unavailable:** First Sync does not start
    and a clear message is shown.
-   [ ] **FS-T04 -- Internet disconnects during download:** Progress is
    preserved and the process can resume.
-   [ ] **FS-T05 -- Browser refresh during First Sync:** Synchronization
    resumes safely from persisted checkpoints.
-   [ ] **FS-T06 -- Application closes unexpectedly:** Previously
    committed batches remain available.
-   [ ] **FS-T07 -- Firebase returns duplicate records:** No unintended
    duplicate local records are created.
-   [ ] **FS-T08 -- Large product database:** Records download in
    manageable batches without exhausting browser resources.
-   [ ] **FS-T09 -- Product references a missing category:** Validation
    identifies the unresolved dependency.
-   [ ] **FS-T10 -- Firebase permission denied:** Error is displayed and
    completion is not marked.
-   [ ] **FS-T11 -- Two tabs attempt First Sync:** Only one
    initialization process runs for the device.
-   [ ] **FS-T12 -- Normal sync triggers during First Sync:** Normal
    sync is blocked or safely coordinated until initialization
    completes.
-   [ ] **FS-T13 -- New sale is created during First Sync:** Local sale
    is preserved and queued for upload.
-   [ ] **FS-T14 -- One entity fails while others succeed:** Successful
    entities are retained and the failed entity can be retried.
-   [ ] **FS-T15 -- All records download successfully:** Device is
    initialized only after final validation and catch-up.

## 17.2 Normal sync scenarios

-   [ ] Local create operation uploads successfully.
-   [ ] Local update operation uploads successfully.
-   [ ] Local deletion propagates according to the deletion policy.
-   [ ] Remote create appears locally.
-   [ ] Remote update appears locally.
-   [ ] Remote deletion is applied locally.
-   [ ] Repeated upload does not create duplicate cloud records.
-   [ ] Repeated download does not create duplicate local records.
-   [ ] Offline changes queue and upload after reconnect.
-   [ ] Partial batch failure does not lose successful or failed
    operations.
-   [ ] Logout/session expiry safely stops protected work.
-   [ ] Business isolation is maintained across users and devices.

## 17.3 Queue, concurrency and recovery scenarios

-   [ ] Multiple tabs attempt to start sync simultaneously.
-   [ ] A tab crashes while holding the sync lease.
-   [ ] Lease expires and another tab safely recovers.
-   [ ] Repeated triggers are coalesced.
-   [ ] Queue compaction preserves the correct final state.
-   [ ] Financial and stock-impacting events are not incorrectly
    compacted.
-   [ ] Dependency failure blocks only dependent work.
-   [ ] Retry preserves operation identity.
-   [ ] Temporary errors retry with backoff.
-   [ ] Permanent errors do not retry indefinitely.
-   [ ] A stale worker response cannot overwrite newer sync state.

## 17.4 Data integrity scenarios

-   [ ] Product/category/unit references remain valid.
-   [ ] Sales/product/customer references remain valid.
-   [ ] Purchases/product/supplier references remain valid.
-   [ ] Payments reference valid transactions.
-   [ ] Inventory movements reference valid products and transactions.
-   [ ] Stock balances remain correct after initial download.
-   [ ] Concurrent sales from multiple devices do not silently corrupt
    stock.
-   [ ] Reconciliation detects missing or stale records.
-   [ ] Tombstones prevent deleted records from being resurrected.
-   [ ] Schema migration preserves records and pending operations.
-   [ ] Attachment metadata and binary files remain correctly linked.

## 17.5 Sync Management page scenarios

-   [ ] Overall status matches the actual sync coordinator state.
-   [ ] Current stage and entity are accurate.
-   [ ] Remaining stages update as work completes.
-   [ ] Per-entity counts match the underlying work.
-   [ ] Upload and download progress are distinguishable.
-   [ ] Failure messages identify the affected work and reason.
-   [ ] Retry action invokes the existing retry mechanism.
-   [ ] Manual sync invokes the existing coordinator.
-   [ ] History shows correct session details.
-   [ ] Device overview shows correct last-seen and sync health data.
-   [ ] Offline, empty, loading, interrupted and failed states render
    correctly.
-   [ ] Mobile and desktop layouts remain usable.
-   [ ] Unauthorized users cannot access restricted controls or device
    information.

## 17.6 Performance and reliability scenarios

-   [ ] Large datasets download without excessive memory usage.
-   [ ] Large queues process in manageable batches.
-   [ ] Reconciliation does not create excessive Firebase traffic.
-   [ ] Network degradation adapts batch/concurrency behaviour.
-   [ ] Browser refresh and restart do not corrupt queue or checkpoints.
-   [ ] Long-running sync does not block normal POS interactions
    unnecessarily.
-   [ ] Repeated failures do not create unbounded logs or retry loops.
-   [ ] Attachment transfers recover after interruption.

# Phase 18 -- Security and permissions

-   [ ] Enforce Firebase security rules for business-level data
    isolation.
-   [ ] Validate user and business scope on the server as well as the
    client where applicable.
-   [ ] Restrict device administration and recovery controls by role.
-   [ ] Restrict access to detailed diagnostics where they may contain
    sensitive information.
-   [ ] Avoid logging full payment details, credentials or sensitive
    customer data.
-   [ ] Validate all client-supplied identifiers and payloads.
-   [ ] Prevent one device from spoofing another device's identity.
-   [ ] Verify unauthorized reads, writes and attachment access are
    rejected.

# Phase 19 -- Regression testing

-   [ ] Product creation, editing and deletion still work offline and
    online.
-   [ ] Sales creation and payment recording still work offline and
    online.
-   [ ] Purchases and supplier workflows still work.
-   [ ] Customer management still works.
-   [ ] Category and unit management still work.
-   [ ] Inventory movements and stock balances remain correct.
-   [ ] Existing queue and retry behaviour remains intact.
-   [ ] Existing manual Sync now action remains functional.
-   [ ] Existing automatic triggers remain functional.
-   [ ] Existing Settings sync diagnostics remain functional.
-   [ ] POS remains usable while sync runs in the background.
-   [ ] No regression in authentication or role permissions.

# Phase 20 -- Deployment and release readiness

-   [ ] Review all changed files and remove unused/duplicate sync code.
-   [ ] Confirm local database migrations are backward-safe or have a
    documented upgrade path.
-   [ ] Confirm Firebase rules and indexes required by the changes are
    deployed.
-   [ ] Confirm environment configuration is correct.
-   [ ] Confirm error reporting and sync logs are enabled.
-   [ ] Run unit tests for shared sync services.
-   [ ] Run integration tests against Firebase test data.
-   [ ] Run end-to-end tests on at least two devices/browser contexts.
-   [ ] Test offline-to-online recovery.
-   [ ] Test upgrade from the currently deployed application version.
-   [ ] Verify no test or development data is included in production.
-   [ ] Document rollback/recovery steps.
-   [ ] Monitor sync failures, queue growth and reconciliation results
    after release.

# Final Definition of Done

-   [ ] First Sync initializes each new device independently.
-   [ ] All required business records are downloaded and persisted in
    IndexedDB.
-   [ ] No unintended duplicates are created.
-   [ ] Required record relationships are valid.
-   [ ] Interrupted First Sync can resume from persisted checkpoints.
-   [ ] Local changes made during initialization are preserved.
-   [ ] Cloud changes made during initialization are accounted for.
-   [ ] Device initialization status is persisted.
-   [ ] Normal synchronization starts automatically after successful
    initialization.
-   [ ] Existing normal sync functionality remains intact without a
    parallel engine.
-   [ ] Queue processing, dependencies, retries and concurrency are
    reliable.
-   [ ] Reconciliation detects and safely handles data discrepancies.
-   [ ] Deletions, schema changes, network interruptions and attachments
    are handled.
-   [ ] Sync Management page accurately reports status, stage, progress,
    remaining work and failures.
-   [ ] Logs and diagnostics provide actionable information without
    exposing sensitive data.
-   [ ] Security and business isolation tests pass.
-   [ ] Regression and performance tests pass.
-   [ ] The POS operates offline after successful initialization.

# Recommended implementation roadmap

  -----------------------------------------------------------------------
  Phase                   Focus                   Exit criteria
  ----------------------- ----------------------- -----------------------
  1                       Assessment and          Existing functionality
                          architecture            mapped; gaps and shared
                                                  interfaces documented

  2                       Device registration and Device/business
                          First Sync detection    identity and
                                                  initialization state
                                                  work correctly

  3                       First Sync downloader   All required entities
                          and local persistence   download in dependency
                                                  order

  4                       First Sync checkpoints, Interrupted
                          recovery and validation initialization resumes
                                                  and validates correctly

  5                       Normal sync integration First Sync hands over
                                                  safely to the existing
                                                  sync engine

  6                       Queue, dependency and   Duplicate processing
                          concurrency reliability and race conditions are
                                                  controlled

  7                       Reconciliation,         Data consistency and
                          tombstones and          schema lifecycle are
                          migrations              covered

  8                       Network and attachment  Weak networks and file
                          synchronization         transfers recover
                                                  safely

  9                       Sync Management page    Actual sync state and
                                                  operational diagnostics
                                                  are visible

  10                      QA, regression and      Acceptance tests pass
                          release                 and release is
                                                  observable
  -----------------------------------------------------------------------

## Instructions for an AI coding agent

Work through this checklist in order.

1.  Inspect the repository and identify the existing implementation
    before editing.
2.  Map existing functions to the First Sync and normal sync runtime stages;
    identify missing orchestration separately from missing data-transfer logic.
3.  For each checklist item, report whether it is **Existing**,
    **Partial**, **Missing** or **Not Applicable**.
4.  Cite the relevant source files, functions, database stores and
    Firebase collections in the implementation report.
5.  Do not recreate functionality that already exists and works.
6.  Implement missing functionality by extending the existing
    architecture.
7.  Keep First Sync separate as an initialization layer, but reuse
    shared download, persistence, metadata, locking and logging
    services.
8.  Preserve the local-first behaviour and protect locally created or
    modified records.
9.  Add tests for each implemented requirement and run the relevant
    existing regression tests.
10. Update this checklist with implementation status and evidence.
11. Do not mark an item **Passed** merely because code has been written;
    mark it passed only after the required test has succeeded.
12. Do not perform destructive database, queue or cloud operations
    without an explicit migration/recovery plan.
13. At the end of each phase, provide a concise summary of files
    changed, behaviour implemented, tests run, results, known risks and
    remaining work.

**Important:** Confirm the actual application schema and business rules
before finalizing entity dependencies, stock reconciliation rules,
tombstone retention periods, conflict policies or destructive recovery
behaviour.
