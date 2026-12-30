// Downloads cloud changes.

import { applySharedSettings } from "../settings/shared-settings.js?build=39bb78c9011d";
import { mergeDuplicateFootwear } from "../inventory/stock-ledger-migration.js?build=39bb78c9011d";
import { db } from "../db/connection.js?build=39bb78c9011d";
import { toast } from "../ui/dom.js?build=39bb78c9011d";
import { refreshUI } from "../ui/refresh.js?build=39bb78c9011d";
import {
  SYNC_CLIENT_OVERLAP_MS,
  SYNC_PULL_ORDER,
  SYNC_PULL_PAGE,
  SYNC_SAFETY_EVERY_MS,
  SYNC_SERVER_FIELD,
  _lastSyncError,
  _pushFailCount,
  _syncState,
  fbDb,
  fbReady,
  setLastSyncError,
  setPushFailCount,
  setSyncState,
} from "./state.js?build=39bb78c9011d";
import { getFirebaseEnv } from "../core/app-environment.js?build=39bb78c9011d";
import { fbCol } from "./environment.js?build=39bb78c9011d";
import { noteCloudUse, pauseIfOverLimit } from "./usage.js?build=39bb78c9011d";
import { _remoteStockQtyReference } from "./identity.js?build=39bb78c9011d";
import { _indexDrop, _localDelete, _withPullIndex } from "./pull-index.js?build=39bb78c9011d";
import { _broadcastSyncStatus } from "./notify.js?build=39bb78c9011d";
import {
  _changesQuery,
  _clearCursors,
  _endFullRead,
  _getCursor,
  _getFullRead,
  _getServerStart,
  _hasServerCursor,
  _setCursor,
  _setFullRead,
  _syncMetaGet,
  _syncMetaPut,
  _tsKey,
} from "./meta.js?build=39bb78c9011d";
import { _finishSyncLog, _startSyncLog, _updateSyncLog } from "./log.js?build=39bb78c9011d";
import {
  _clearSyncProgress,
  _clearSyncResume,
  _scheduleClearSyncProgress,
  _setSyncProgress,
  _syncResumeKey,
} from "./progress.js?build=39bb78c9011d";
import { setFbStatus, updateSyncDot } from "./status.js?build=39bb78c9011d";
import { _withSyncLock } from "./lock.js?build=39bb78c9011d";
import {
  _isDeletedFinanceRemote,
  _isDeletedSaleRemote,
} from "./delete-markers.js?build=39bb78c9011d";
import { _deduplicateItemsUnlocked } from "./deduplicate.js?build=39bb78c9011d";
import {
  _applyRemoteRecord,
  _findLocalForRemote,
  _recomputeRemoteStockMoveQty,
  _retryFailedDownloads,
  _retryUnresolvedReferences,
} from "./apply-remote.js?build=39bb78c9011d";

const isRejection = (error) => /permission-denied|unauthenticated/.test(String(error?.code || ""));
let _legacyPullStateCleared = false;

const SAFETY_KEY = "safety_checked:";

/** Time for the daily look for records written by a very old version? */
export async function safetyCheckDue() {
  const last = (await _syncMetaGet(SAFETY_KEY + getFirebaseEnv()))?.at || 0;
  return Math.abs(Date.now() - last) >= SYNC_SAFETY_EVERY_MS;
}

/** How many records a first download will bring, so its progress can be shown. */
async function countWaiting(stores) {
  const { getCountFromServer, query } = window._fbImports;
  const totals = {};
  if (typeof getCountFromServer !== "function") return totals;
  await Promise.all(
    stores.map(async (store) => {
      try {
        totals[store] = (await getCountFromServer(query(fbCol(store)))).data().count;
      } catch (error) {
        if (!isRejection(error)) throw error;
      }
    }),
  );
  return totals;
}

/** Save one downloaded record. Says whether anything changed, and which stock did. */
export async function _saveDownloaded(store, data, id) {
  if (
    (store === "sales" && _isDeletedSaleRemote(id, data)) ||
    (store === "finances" && _isDeletedFinanceRemote(id, data))
  ) {
    const local = await _findLocalForRemote(store, data, id);
    if (local) await _localDelete(store, local.id);
    return { changed: !!local, reference: null };
  }
  const changed = await _applyRemoteRecord(store, data, id);
  return { changed, reference: changed ? _remoteStockQtyReference(store, data, id) : null };
}

/**
 * Pull changes from the cloud, collection by collection in reference order.
 * Only records changed since each collection's cursor are read; a collection
 * with no cursor yet (first sync, or after `options.full`) is read once in full.
 * The position is saved after every page, so an interrupted pull resumes where
 * it stopped instead of starting again. Live updates do this work while they
 * run; see live.js.
 */
export async function pullFromFirebase(silent = false, options = {}) {
  const syncType = options.full ? "full_pull" : "incremental_pull";
  if (!fbReady || !fbDb) {
    const logId = await _startSyncLog("pull", {
      syncType,
      full: Boolean(options.full),
      collections: SYNC_PULL_ORDER,
    });
    await _finishSyncLog(logId, "blocked", {
      error: "Firebase is not connected",
    });
    if (!silent) toast("Warning: Not connected to Firebase", "err");
    return;
  }
  const runPull = () =>
    _withPullIndex(async () => {
      const logId = await _startSyncLog("pull", {
        syncType,
        full: Boolean(options.full),
        collections: SYNC_PULL_ORDER,
      });
      if (!silent) setFbStatus("syncing");
      _setSyncProgress("pull", 0, 0);
      const env = getFirebaseEnv();
      const useServer = _hasServerCursor();
      let changed = 0;
      let done = 0;
      let activeCollection = "cloud pull";
      const sizes = {};
      try {
        if (!_legacyPullStateCleared) {
          // Per-record checkpoints from the old pull: thousands of rows, never needed again.
          await _clearSyncResume(_syncResumeKey(env, "pull"), true);
          _legacyPullStateCleared = true;
        }
        if (options.full) await _clearCursors(env);
        const { getDocs } = window._fbImports;
        const changedStores = new Set();
        const safety = !useServer || options.safetyOnly || (await safetyCheckDue());
        // Known only for a first download; changes are few and come at once.
        const unread = [];
        for (const store of SYNC_PULL_ORDER)
          if (
            db.objectStoreNames.contains(store) &&
            (await _getCursor(env, store, "server")) === null &&
            (await _getCursor(env, store, "client")) === null
          )
            unread.push(store);
        const totals = await countWaiting(unread);
        const total = Object.values(totals).reduce((sum, count) => sum + count, 0);
        const showProgress = (store) => {
          const inStore = totals[store];
          _setSyncProgress(
            "pull",
            Math.min(done, total),
            total,
            inStore ? { store, done: Math.min(sizes[store], inStore), total: inStore } : null,
          );
        };
        await _retryFailedDownloads();

        for (const store of SYNC_PULL_ORDER) {
          activeCollection = store;
          if (!db.objectStoreNames.contains(store)) continue;
          if (options.assertLease) options.assertLease();
          const serverCursor = await _getCursor(env, store, "server");
          const clientCursor = await _getCursor(env, store, "client");
          const passes = [];
          if (serverCursor === null && clientCursor === null) {
            passes.push({ kind: "full" });
          } else {
            if (useServer && !options.safetyOnly) passes.push({ kind: "server", since: await _getServerStart(env, store) });
            if (safety) {
              const clientMs = clientCursor ? Date.parse(clientCursor) : 0;
              passes.push({
                kind: "client",
                since: new Date(Math.max(0, clientMs - SYNC_CLIENT_OVERLAP_MS)).toISOString(),
              });
            }
          }
          sizes[store] = 0;
          const seen = new Set();
          let maxServer = null;
          // Before a full read, note the newest server time already in the
          // collection. Anything written during the read is newer and is
          // fetched by the next incremental pull. (Using the newest time seen
          // *during* the read could skip a write that landed on a page
          // already read.)
          let fullReadStart = null;
          const unfinished = passes[0]?.kind === "full" ? await _getFullRead(env, store) : null;
          if (unfinished) {
            fullReadStart = unfinished.start;
            sizes[store] = unfinished.done;
            done += unfinished.done;
          } else if (passes[0]?.kind === "full" && useServer) {
            const { query, orderBy, limit } = window._fbImports;
            const latest = await getDocs(
              query(fbCol(store), orderBy(SYNC_SERVER_FIELD, "desc"), limit(1)),
            ).catch((error) => {
              if (store === "app_settings" && isRejection(error)) return { docs: [] };
              throw error;
            });
            fullReadStart = latest.docs.length
              ? _tsKey(latest.docs[0].data()[SYNC_SERVER_FIELD])
              : null;
          }
          let maxClient = clientCursor;

          for (const pass of passes) {
            let after = pass.kind === "full" ? unfinished?.after : null;
            for (;;) {
              if (options.assertLease) options.assertLease();
              let snapshot;
              try {
                snapshot = await getDocs(_changesQuery(store, pass.kind, pass.since, after));
              } catch (error) {
                // Older security rules do not know shared settings yet. They stay
                // on each phone, and everything else still syncs.
                if (store === "app_settings" && isRejection(error)) break;
                throw error;
              }
              const stockMovesToRecompute = [];
              for (const d of snapshot.docs) {
                const raw = d.data();
                const serverKey = _tsKey(raw[SYNC_SERVER_FIELD]);
                if (serverKey && (!maxServer || serverKey > maxServer)) maxServer = serverKey;
                // A device with a fast clock must not push the client cursor into the future.
                const clientStamp =
                  raw._syncUpdatedAt && raw._syncUpdatedAt <= new Date().toISOString()
                    ? raw._syncUpdatedAt
                    : null;
                if (clientStamp && (!maxClient || clientStamp > maxClient)) maxClient = clientStamp;
                if (seen.has(d.id)) continue; // already applied in an earlier pass
                seen.add(d.id);
                sizes[store]++;
                const data = { ...raw, fbId: d.id };
                const saved = await _saveDownloaded(store, data, d.id);
                if (saved.changed) {
                  changed++;
                  changedStores.add(store);
                }
                if (saved.reference) stockMovesToRecompute.push(saved.reference);
                done++;
                if (total && done % 20 === 0) showProgress(store);
              }
              if (stockMovesToRecompute.length) {
                await _recomputeRemoteStockMoveQty(stockMovesToRecompute);
              }
              // Save progress after each page of an incremental pass.
              if (pass.kind === "server" && maxServer) await _setCursor(env, store, "server", maxServer);
              if (pass.kind === "client" && maxClient) await _setCursor(env, store, "client", maxClient);
              if (pass.kind === "full" && snapshot.docs.length)
                await _setFullRead(env, store, {
                  after: snapshot.docs[snapshot.docs.length - 1].id,
                  start: fullReadStart,
                  done: sizes[store],
                });
              if (total) showProgress(store);
              else if (done) _setSyncProgress("pull", done, done);
              await _updateSyncLog(logId, {
                collection: store,
                collections: Object.keys(sizes),
                collectionCounts: { ...sizes },
                recordsTotal: done,
                recordsProcessed: changed,
              });
              if (snapshot.size < SYNC_PULL_PAGE) break;
              after = snapshot.docs[snapshot.docs.length - 1];
            }
          }
          if (passes[0]?.kind === "full") {
            // Everything currently in the collection has been read. From now
            // on only records written after this point are fetched.
            // Uploads from a while ago have all arrived, so nothing needs a second look.
            const quiet = !fullReadStart || Date.now() / 1000 - Number(fullReadStart.split(":")[0]) > 300;
            await _setCursor(env, store, "server", fullReadStart || _tsKey({ seconds: 0, nanoseconds: 0 }), quiet);
            // Do not seed the overlapping legacy cursor from the newest
            // timestamp in the baseline: a collection whose records share
            // that timestamp would be read in full again on the next pull.
            await _setCursor(env, store, "client", new Date().toISOString());
            await _endFullRead(env, store);
          }
        }

        if (safety) await _syncMetaPut({ key: SAFETY_KEY + env, at: Date.now() });
        noteCloudUse("received", changed);
        if (["items", "shoe_sizes", "purchase_budgets"].some((store) => changedStores.has(store))) {
          await _retryUnresolvedReferences();
        }
        if (changedStores.has("items")) {
          _indexDrop("items");
          await _deduplicateItemsUnlocked({ inferLegacyShoeSizeSets: false });
          await mergeDuplicateFootwear();
          _indexDrop("items");
          _indexDrop("shoe_sizes");
          _indexDrop("stock_moves");
        }
        if (["app_settings", "items", "wishlist"].some((store) => changedStores.has(store)))
          await applySharedSettings();
        if (changed) await refreshUI({ sync: false });
        setFbStatus("on");
        updateSyncDot();
        _setSyncProgress("pull", done, done);
        _scheduleClearSyncProgress();
        if (!silent) toast(`Pulled ${changed} cloud change(s) ✓`, "ok");
        await _finishSyncLog(logId, "passed", {
          collections: Object.keys(sizes),
          collectionCounts: { ...sizes },
          recordsTotal: done,
          recordsProcessed: changed,
        });
        return { changed, sizes };
      } catch (e) {
        pauseIfOverLimit(e);
        await _finishSyncLog(logId, "failed", {
          collections: Object.keys(sizes),
          collectionCounts: { ...sizes },
          recordsTotal: done,
          recordsProcessed: changed,
          recordsFailed: 1,
          error: e.message || String(e),
          failureDetails: [
            {
              collection: activeCollection,
              operation: "download",
              error: e.message || String(e),
            },
          ],
        });
        setLastSyncError(e.message);
        setPushFailCount(Math.max(1, _pushFailCount));
        setSyncState({
          ..._syncState,
          phase: "error",
          failed: _pushFailCount,
          lastError: _lastSyncError,
        });
        _broadcastSyncStatus();
        setFbStatus("error");
        _clearSyncProgress(true);
        if (!silent) toast("Pull failed: " + e.message, "err");
        throw e;
      }
    });
  return options.lockHeld ? runPull() : _withSyncLock(runPull);
}
