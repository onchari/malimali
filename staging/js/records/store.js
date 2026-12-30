// Shop records that are not stock, sales or money themselves: suppliers,
// purchases, quotations, held orders, stores, transfers, brands, staff and so on.
// Each is one row of `app_settings`, so it is saved offline and synced like the rest.

import { db } from "../db/connection.js?build=51b86018488d";
import { commit } from "../db/commit.js?build=51b86018488d";
import { _syncUuid } from "../db/sync-clock.js?build=51b86018488d";
import { isFinalRecord, setSharedValue } from "../db/shared-parts.js?build=51b86018488d";
import { todayDateStr } from "../core/format.js?build=51b86018488d";
import { currentUser } from "../auth/session.js?build=51b86018488d";

const PREFIX = "rec:";
export const RECORD_STORE = "app_settings";

const unpack = (row) => ({ ...JSON.parse(row.json), id: row.id });

/** Every record of one kind, newest first. */
export function listRecords(kind) {
  return new Promise((resolve, reject) => {
    const range = IDBKeyRange.bound(PREFIX + kind + ":", PREFIX + kind + ":\uffff");
    const request = db.transaction(RECORD_STORE).objectStore(RECORD_STORE).getAll(range);
    request.onerror = () => reject(request.error);
    request.onsuccess = () =>
      resolve(
        request.result
          .map(unpack)
          .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""))),
      );
  });
}

export async function getRecord(id) {
  const kind = String(id).split(":")[1];
  return (await listRecords(kind)).find((record) => record.id === id) || null;
}

export const newRecordId = (kind) => PREFIX + kind + ":" + _syncUuid();

/** A short number people can read out. Two phones cannot make the same one. */
export const newReference = (prefix) =>
  prefix + "-" + todayDateStr().slice(2).replace(/-/g, "") + "-" + _syncUuid().replace(/-/g, "").slice(0, 4).toUpperCase();

/** Save a record inside a running commit() that includes RECORD_STORE. */
export async function putRecord(t, record) {
  const row = (await t.get(RECORD_STORE, record.id)) || { id: record.id, fbId: "set_" + record.id };
  const now = new Date().toISOString();
  const { id, ...values } = record;
  values.createdAt ||= now;
  values.createdBy ||= currentUser ? currentUser.username : "system";
  values.updatedAt = now;
  setSharedValue(row, values);
  row.applied = row.json;
  await t.put(RECORD_STORE, row);
  return { ...values, id };
}

/** Add a record, or change the fields given in `values` on an existing one. */
export function saveRecord(kind, values, id = null) {
  return commit([RECORD_STORE], async (t) => {
    const row = id && (await t.get(RECORD_STORE, id));
    if (id && !row) throw new Error("This record was deleted on another phone");
    if (row && isFinalRecord(row)) throw new Error("This was already completed on another phone, so it cannot be changed");
    return putRecord(t, { ...(row ? unpack(row) : {}), ...values, id: id || newRecordId(kind) });
  });
}

/**
 * Add a record that people know by its name. Its ID comes from the name, so two
 * phones that add the same supplier end up with one supplier, not two.
 */
export function addNamedRecord(kind, values, name = values.name) {
  const plainName = String(name).trim().toLowerCase().replace(/[^a-z0-9]/g, (letter) => "-" + letter.codePointAt(0).toString(36));
  const id = PREFIX + kind + ":" + plainName;
  return commit([RECORD_STORE], async (t) =>
    putRecord(t, { ...values, id: (await t.get(RECORD_STORE, id)) ? newRecordId(kind) : id }),
  );
}

export function deleteRecord(id) {
  return commit([RECORD_STORE], async (t) => {
    const row = await t.get(RECORD_STORE, id);
    if (row && isFinalRecord(row)) throw new Error("This was already completed on another phone, so it stays");
    if (row) await t.remove(RECORD_STORE, row);
  });
}
