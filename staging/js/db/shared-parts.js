// Lets two phones change different parts of one shared record without either
// change being lost. Every part (a supplier's phone number, one category, one
// staff PIN) remembers when it was last changed, and the newest of each is kept.
//
// `row.json` holds the value and `row.times` the time of each part, including
// removed ones. `row.timesFor` says which save the times belong to: a phone with
// an older version changes `json` alone, and its old times must not be trusted.

import { _hlcCompare, _nextHlc } from "./sync-clock.js?build=bd037c5a621a";

/** The purchase or quotation can no longer change once it has this status. */
const FINAL_STATUS = { purchase: "received", quotation: "sold" };

// The cloud copy has only its cloud ID.
const idOf = (row) => String(row.id ?? row.fbId ?? "").replace(/^set_/, "");
const hasParts = (row) => !!row?.json && !idOf(row).startsWith("photo:");

const partName = (rowId, entry) =>
  String(
    rowId === "saved_lists"
      ? (entry?.id ?? entry?.name)
      : (entry?.name ?? entry?.abbr ?? entry?.id ?? (typeof entry === "object" ? JSON.stringify(entry) : entry)),
  ).trim().toLowerCase();

const partsOf = (rowId, value) =>
  new Map(Array.isArray(value) ? value.map((entry) => [partName(rowId, entry), entry]) : Object.entries(value || {}));

function readRow(row) {
  const value = JSON.parse(row.json);
  const parts = partsOf(idOf(row), value);
  const times = new Map(row.times ? Object.entries(JSON.parse(row.times)) : []);
  if (row.timesFor !== row.updatedAt || !row.times) for (const key of parts.keys()) times.set(key, row._hlc);
  return { value, parts, times };
}

function writeTimes(row, times) {
  row.times = JSON.stringify(Object.fromEntries([...times].sort(([a], [b]) => (a < b ? -1 : 1))));
  row.timesFor = row.updatedAt;
}

/** Put a new value in a row, noting the time of only the parts that changed. */
export function setSharedValue(row, value) {
  const before = row.json ? readRow(row) : { parts: new Map(), times: new Map() };
  const json = JSON.stringify(value);
  const after = partsOf(idOf(row), JSON.parse(json));
  const now = _nextHlc();
  for (const key of new Set([...before.parts.keys(), ...after.keys()]))
    if (JSON.stringify(before.parts.get(key)) !== JSON.stringify(after.get(key))) before.times.set(key, now);
  row.json = json;
  row.updatedAt = new Date().toISOString();
  if (hasParts(row)) writeTimes(row, before.times);
}

/** A received purchase or a sold quotation: it moved stock or money, so it stays. */
export function isFinalRecord(row) {
  const status = row?.json && FINAL_STATUS[idOf(row).split(":")[1]];
  return !!status && JSON.parse(row.json).status === status;
}

/** Copy the newer parts of `from` into `into`. True when `into` changed. */
export function mergeSharedValue(from, into) {
  if (!hasParts(from) || !hasParts(into)) return false;
  const theirs = readRow(from);
  const mine = readRow(into);
  const finals = [isFinalRecord(from), isFinalRecord(into)];
  if (finals[0] || finals[1]) {
    // Its products must match the stock it moved, so one side is kept whole.
    const done = (side) => String(side.value.receivedAt || side.value.updatedAt || "");
    const takeTheirs = finals[0] && (!finals[1] || done(theirs) > done(mine));
    if (!takeTheirs || from.json === into.json) return false;
    Object.assign(into, { json: from.json, updatedAt: from.updatedAt });
    writeTimes(into, theirs.times);
    return true;
  }
  let changed = false;
  for (const [key, time] of theirs.times) {
    if (mine.times.has(key) && _hlcCompare(time, mine.times.get(key)) <= 0) continue;
    mine.times.set(key, time);
    if (theirs.parts.has(key)) mine.parts.set(key, theirs.parts.get(key));
    else mine.parts.delete(key);
    changed = true;
  }
  if (!changed) return false;
  into.json = JSON.stringify(Array.isArray(mine.value) ? [...mine.parts.values()] : Object.fromEntries(mine.parts));
  if (String(from.updatedAt || "") > String(into.updatedAt || "")) into.updatedAt = from.updatedAt;
  writeTimes(into, mine.times);
  return true;
}

// ===== Items, footwear sizes and customers =====
// The same idea for ordinary records: only details people type in, never
// quantities (those come from movements) or anything that identifies the record.
const PRICES = ["buyPrice", "lastBuyPrice", "startCost", "startCostAt", "sellPrice", "sellPriceMin"];
const OWN_FIELDS = {
  items: [...PRICES, "name", "brand", "type", "unit", "notes", "minQty", "expiryDate", "archived", "archivedAt"],
  shoe_sizes: [...PRICES, "minQty"],
  customers: ["name", "phone", "email", "address", "note", "creditLimit"],
};
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const savedAt = (record) =>
  record._hlc || { wall: Date.parse(record._syncUpdatedAt || record.updatedAt || record.createdAt) || 0, counter: 0, clientId: "" };

/** Times per field; `base` stands for every field not named. */
function fieldTimes(record) {
  const known = record.fieldTimes && (record.fieldTimesFor || "") === (record._syncMutationId || "");
  return known ? JSON.parse(record.fieldTimes) : { base: savedAt(record) };
}

/** Note which details a save changed, compared with the copy it replaces. */
export function noteFieldChanges(store, before, record) {
  if (!OWN_FIELDS[store] || !before) return;
  const times = fieldTimes(before);
  const now = _nextHlc();
  for (const field of OWN_FIELDS[store]) if (!same(before[field], record[field])) times[field] = now;
  record.fieldTimes = JSON.stringify(times);
  record.fieldTimesFor = record._syncMutationId || "";
}

/** Copy the newer details of `from` into `into`. True when `into` changed. */
export function mergeFields(store, from, into) {
  if (!OWN_FIELDS[store]) return false;
  const theirs = fieldTimes(from);
  const mine = fieldTimes(into);
  let changed = false;
  for (const field of OWN_FIELDS[store]) {
    const time = theirs[field] || theirs.base;
    if (_hlcCompare(time, mine[field] || mine.base) <= 0 || same(from[field], into[field])) continue;
    into[field] = from[field] ?? null;
    mine[field] = time;
    changed = true;
  }
  if (!changed) return false;
  if (store !== "customers" && into.sellPrice != null && Number(into.buyPrice) > 0)
    into.profit = Math.round((into.sellPrice - into.buyPrice) * 100) / 100;
  into.fieldTimes = JSON.stringify(mine);
  into.fieldTimesFor = into._syncMutationId || "";
  return true;
}
