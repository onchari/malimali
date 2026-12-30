// Queues individual records and cleans data for Firestore.

import { dbPut } from "../db/store.js?build=f2f2b6aaa7da";
import { setLastSyncError } from "./state.js?build=f2f2b6aaa7da";
import { _uniqueFbId, stableSaleFbId, stableShoeSizeFbId } from "./identity.js?build=f2f2b6aaa7da";
import { updateSyncDot } from "./status.js?build=f2f2b6aaa7da";
import { _queueSync } from "./queue.js?build=f2f2b6aaa7da";

export async function fbSyncShoeSize(sizeRec) {
  try {
    if (!sizeRec || !sizeRec.codeSize) return;
    if (!sizeRec.fbId) {
      sizeRec.fbId = await _uniqueFbId("shoe_sizes", stableShoeSizeFbId(sizeRec));
      if (sizeRec.id) await dbPut("shoe_sizes", sizeRec);
    }
    if (!sizeRec._syncVersion || !sizeRec._syncMutationId)
      await dbPut("shoe_sizes", sizeRec);
    await _queueSync("shoe_sizes", sizeRec);
  } catch (e) {
    setLastSyncError(e.message);
    console.error("[SYNC] queue shoe size:", e);
    updateSyncDot();
  }
}

export async function fbSyncSale(sale) {
  try {
    if (!sale.fbId) {
      sale.fbId = stableSaleFbId(sale);
      if (sale.id) await dbPut("sales", sale);
    }
    if (!sale._syncVersion || !sale._syncMutationId) await dbPut("sales", sale);
    await _queueSync("sales", sale);
  } catch (e) {
    setLastSyncError(e.message);
    console.error("[SYNC] queue sale failed:", e);
    updateSyncDot();
  }
}

export function sanitiseForFirestore(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "id") continue;
    if (v === undefined) {
      out[k] = null;
      continue;
    }
    if (
      v !== null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      !(v instanceof Date)
    ) {
      out[k] = sanitiseForFirestore(v);
    } else out[k] = v;
  }
  return out;
}
