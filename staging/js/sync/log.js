// Sync history records.

import { db } from "../db/connection.js?build=51b86018488d";
import { _syncClient, _syncUuid } from "../db/sync-clock.js?build=51b86018488d";
import { dbAll, dbDelete } from "../db/store.js?build=51b86018488d";
import { getFirebaseEnv } from "../core/app-environment.js?build=51b86018488d";
import { _syncMetaGet, _syncMetaPut } from "./meta.js?build=51b86018488d";

const SYNC_LOG_KEY_PREFIX = "sync-log:";
const SYNC_LOG_LIMIT = 500;

function _syncLogDeviceName() {
  const rawPlatform =
    navigator.userAgentData?.platform || navigator.platform || "Device";
  const platform = String(rawPlatform)
    .replace(/^Win(?:32|64)?$/i, "Windows")
    .replace(/^MacIntel$/i, "macOS")
    .replace(/[\s_]+/g, "_");
  const userAgent = String(navigator.userAgent || "");
  const browser = /Edg(?:e|A|iOS)?\//.test(userAgent)
    ? "Edge"
    : /OPR\//.test(userAgent)
      ? "Opera"
      : /(?:Firefox|FxiOS)\//.test(userAgent)
        ? "Firefox"
        : /(?:Chrome|CriOS)\//.test(userAgent)
          ? "Chrome"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : "Browser";
  const deviceId = String(_syncClient() || "device").slice(0, 8);
  return `${platform}_${deviceId}_${browser}`;
}

function _emitSyncLog(entry) {
  if (
    typeof document === "undefined" ||
    typeof document.dispatchEvent !== "function" ||
    typeof CustomEvent !== "function"
  )
    return;
  document.dispatchEvent(new CustomEvent("malimali:sync-log", { detail: entry }));
}

async function _writeSyncLog(entry) {
  try {
    await _syncMetaPut(entry);
    _emitSyncLog(entry);
    return true;
  } catch (error) {
    console.error("[SYNC] Could not save sync history:", error);
    return false;
  }
}

async function _pruneSyncLogs() {
  try {
    const logs = (await dbAll("sync_meta"))
      .filter((entry) => String(entry.key || "").startsWith(SYNC_LOG_KEY_PREFIX))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    for (const entry of logs.slice(SYNC_LOG_LIMIT)) {
      await dbDelete("sync_meta", entry.key);
    }
  } catch (error) {
    console.error("[SYNC] Could not prune sync history:", error);
  }
}

export async function _startSyncLog(direction, details = {}) {
  if (!db || !db.objectStoreNames.contains("sync_meta")) return null;
  const startedAt = new Date().toISOString();
  const entry = {
    ...details,
    key: SYNC_LOG_KEY_PREFIX + _syncUuid(),
    direction,
    syncType:
      details.syncType ||
      (direction === "pull" ? "incremental_pull" : "upload"),
    deviceId: _syncClient(),
    deviceName: _syncLogDeviceName(),
    environment: getFirebaseEnv(),
    status: "in_progress",
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    collections: details.collections || [],
    collectionCounts: details.collectionCounts || {},
    recordsTotal: Number(details.recordsTotal) || 0,
    recordsProcessed: 0,
    recordsFailed: 0,
    failureDetails: details.failureDetails || [],
    error: null,
  };
  if (!(await _writeSyncLog(entry))) return null;
  await _pruneSyncLogs();
  return entry.key;
}

export async function _updateSyncLog(key, changes = {}) {
  if (!key) return;
  try {
    const current = await _syncMetaGet(key);
    if (!current) return;
    await _writeSyncLog({
      ...current,
      ...changes,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[SYNC] Could not update sync history:", error);
  }
}

export async function _finishSyncLog(key, status, changes = {}) {
  if (!key) return;
  try {
    const current = await _syncMetaGet(key);
    if (!current) return;
    const finishedAt = new Date().toISOString();
    await _updateSyncLog(key, {
      ...changes,
      status,
      finishedAt,
      durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(current.startedAt)),
    });
  } catch (error) {
    console.error("[SYNC] Could not finish sync history:", error);
  }
}

export async function _logBlockedSync(direction, error, records = [], syncType = null) {
  const collectionCounts = {};
  for (const record of records) {
    const collection = record.collection || "unknown";
    collectionCounts[collection] = (collectionCounts[collection] || 0) + 1;
  }
  const logId = await _startSyncLog(direction, {
    syncType:
      syncType || (direction === "pull" ? "incremental_pull" : "upload"),
    collections: Object.keys(collectionCounts),
    collectionCounts,
    recordsTotal: records.length,
  });
  await _finishSyncLog(logId, "blocked", { error });
}
