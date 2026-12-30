// Sync metadata and download cursors.

import { dbAll, dbDelete, dbGet, dbPut } from "../db/store.js?build=80e509788720";
import { SYNC_PULL_PAGE, SYNC_SERVER_FIELD, SYNC_SERVER_OVERLAP_MS } from "./state.js?build=80e509788720";
import { getFirebaseEnv } from "../core/app-environment.js?build=80e509788720";
import { fbCol, hasCloud } from "./environment.js?build=80e509788720";
import { _remoteTimestamp } from "./documents.js?build=80e509788720";

export function _hasServerCursor() {
  const f = window._fbImports;
  return !!(f && typeof f.serverTimestamp === "function" && f.Timestamp);
}

function _cursorKey(env, store, kind) {
  return "cursor2:" + env + ":" + store + ":" + kind;
}

/**
 * Clock stamp used to order two versions of a record. Records written before
 * HLCs existed fall back to their update *time* (not `_syncVersion`, which is a
 * small counter and made every legacy record lose to every HLC record).
 */
export function _syncHlcOf(record) {
  if (record && record._hlc && Number(record._hlc.wall)) return record._hlc;
  return {
    wall: _remoteTimestamp(record),
    counter: Number(record && record._syncVersion) || 0,
    clientId: String((record && record._syncClient) || ""),
  };
}

export function _syncMetaGet(key) {
  return dbGet("sync_meta", key);
}

export function _syncMetaPut(value) {
  return dbPut("sync_meta", value);
}

export function _syncTimestampValue(record) {
  const raw =
    record &&
    (record._syncUpdatedAt ||
      record.updatedAt ||
      record.createdAt ||
      record.date);
  if (!raw) return "";
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

export async function _getCursor(env, store, kind) {
  const record = await _syncMetaGet(_cursorKey(env, store, kind));
  return record ? record.value : null;
}

export async function _setCursor(env, store, kind, value, settled = false) {
  if (value === null || value === undefined) return;
  const existing = await _getCursor(env, store, kind);
  // Cursors only move forward.
  if (existing !== null) {
    if (String(value) === String(existing)) return;
    const older =
      kind === "server"
        ? String(value) < String(existing)
        : Date.parse(value) < Date.parse(existing);
    if (older) return;
  }
  await _syncMetaPut({ key: _cursorKey(env, store, kind), value, settled, updatedAt: Date.now() });
}

/** Where an unfinished first download of a collection stopped. */
const _fullReadKey = (env, store) => "full_read:" + env + ":" + store;
export const _getFullRead = (env, store) => _syncMetaGet(_fullReadKey(env, store));
export const _setFullRead = (env, store, position) => _syncMetaPut({ ...position, key: _fullReadKey(env, store) });
export const _endFullRead = (env, store) => dbDelete("sync_meta", _fullReadKey(env, store));

export async function _clearCursors(env) {
  for (const record of await dbAll("sync_meta")) {
    if (
      String(record.key).startsWith("cursor2:" + env + ":") ||
      String(record.key).startsWith("cursor:" + env + ":") ||
      String(record.key).startsWith("full_read:" + env + ":")
    )
      await dbDelete("sync_meta", record.key);
  }
}

/** Server cursor value: sortable "seconds:nanoseconds" string. */
export function _tsKey(ts) {
  if (!ts || typeof ts.seconds !== "number") return null;
  return String(ts.seconds).padStart(12, "0") + ":" + String(ts.nanoseconds || 0).padStart(9, "0");
}

/**
 * Where to continue from. Uploads made at the same moment can arrive out of
 * order, so a new cursor is read from slightly before it, until live updates
 * have been running long enough to know that nothing was missed.
 */
export async function _getServerStart(env, store) {
  const record = await _syncMetaGet(_cursorKey(env, store, "server"));
  if (!record || record.settled) return record ? record.value : null;
  const [seconds, nanoseconds] = String(record.value).split(":").map(Number);
  return _tsKey({ seconds: Math.max(0, seconds - SYNC_SERVER_OVERLAP_MS / 1000), nanoseconds });
}

/** Call while live updates are running. */
export async function _settleCursors(env, stores) {
  for (const store of stores) {
    const record = await _syncMetaGet(_cursorKey(env, store, "server"));
    if (record && !record.settled && Date.now() - record.updatedAt > 30000) await _syncMetaPut({ ...record, settled: true });
  }
}

function _tsFromKey(key) {
  const { Timestamp } = window._fbImports;
  if (!key) return new Timestamp(0, 0);
  const [seconds, nanos] = String(key).split(":");
  return new Timestamp(Number(seconds) || 0, Number(nanos) || 0);
}

/** Query for one page of changes, in cursor order. kind: "server" | "client" | "full". */
export function _changesQuery(collectionName, kind, since, after) {
  const { query, where, orderBy, startAfter, limit, documentId } = window._fbImports;
  const constraints = [];
  if (kind === "server") {
    constraints.push(
      where(SYNC_SERVER_FIELD, ">", _tsFromKey(since)),
      orderBy(SYNC_SERVER_FIELD),
      orderBy(documentId()),
    );
  } else if (kind === "client") {
    constraints.push(
      where("_syncUpdatedAt", ">=", since),
      orderBy("_syncUpdatedAt"),
      orderBy(documentId()),
    );
  } else {
    constraints.push(orderBy(documentId()));
  }
  if (after) constraints.push(startAfter(after));
  constraints.push(limit(SYNC_PULL_PAGE));
  return query(fbCol(collectionName), ...constraints);
}

/** Realtime listener query: everything written after the saved server cursor. */
export function _syncSinceQuery(collectionName, sinceKey) {
  const { query, where, orderBy, Timestamp } = window._fbImports;
  return query(
    fbCol(collectionName),
    where(SYNC_SERVER_FIELD, ">", sinceKey ? _tsFromKey(sinceKey) : Timestamp.now()),
    orderBy(SYNC_SERVER_FIELD),
  );
}

/** Legacy listener query (no server timestamps available in the Firebase imports). */
export function _legacySinceQuery(collectionName, sinceIso) {
  const { query, where, orderBy, documentId } = window._fbImports;
  return query(
    fbCol(collectionName),
    where("_syncUpdatedAt", ">=", sinceIso || new Date().toISOString()),
    orderBy("_syncUpdatedAt"),
    orderBy(documentId()),
  );
}

/** True once this phone has the shop's records, so its PINs are the real ones. */
export async function hasShopData() {
  const env = getFirebaseEnv();
  return !hasCloud() || (await _getCursor(env, "app_settings", "server")) !== null || (await dbAll("items")).length > 0;
}
