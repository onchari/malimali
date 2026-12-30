// Stops two tabs from syncing at once.

import { db } from "../db/connection.js?build=f2f2b6aaa7da";
import { _syncUuid } from "../db/sync-clock.js?build=f2f2b6aaa7da";
import {
  _syncLeaseOwner,
  _syncLock,
  setSyncLeaseOwner,
  setSyncLock,
} from "./state.js?build=f2f2b6aaa7da";

export async function _withSyncLock(fn) {
  const run = async () => {
    const previous = _syncLock;
    let release;
    setSyncLock(new Promise((resolve) => {
      release = resolve;
    }));
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  if (navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(
      "malimali-firestore-sync",
      { mode: "exclusive" },
      run,
    );
  }
  return run();
}

export async function _acquireSyncLease() {
  if (!db.objectStoreNames.contains("sync_meta")) return true;
  if (!_syncLeaseOwner) setSyncLeaseOwner(_syncUuid());
  const now = Date.now(),
    until = now + 120000;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const os = tx.objectStore("sync_meta");
    const req = os.get("lease");
    let acquired = false;
    req.onsuccess = () => {
      const lease = req.result;
      // Only one tab can be here at a time when the browser has locks, so a
      // lease left by another tab means that tab was closed during a sync.
      const abandoned = !!navigator.locks && lease?.holder === "tab";
      if (!lease || lease.until <= now || lease.owner === _syncLeaseOwner || abandoned) {
        os.put({ key: "lease", owner: _syncLeaseOwner, until, holder: "tab" });
        acquired = true;
      }
    };
    tx.oncomplete = () => resolve(acquired);
    tx.onerror = () => reject(tx.error);
  });
}

export async function _releaseSyncLease() {
  if (!db.objectStoreNames.contains("sync_meta")) return;
  await new Promise((resolve) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const os = tx.objectStore("sync_meta");
    const req = os.get("lease");
    req.onsuccess = () => {
      if (req.result && req.result.owner === _syncLeaseOwner)
        os.delete("lease");
    };
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = resolve;
  });
}

export async function _withSyncLease(operation) {
  if (!(await _acquireSyncLease())) {
    throw new Error("Another sync operation owns the service-worker lease");
  }
  let leaseError = null;
  let renewalInProgress = false;
  let renewalPromise = null;
  const renewalTimer = setInterval(() => {
    if (renewalInProgress || leaseError) return;
    renewalInProgress = true;
    renewalPromise = _acquireSyncLease()
      .then((acquired) => {
        if (!acquired)
          leaseError = new Error("The service-worker sync lease was lost");
      })
      .catch((error) => {
        leaseError =
          error instanceof Error ? error : new Error(String(error));
      })
      .finally(() => {
        renewalInProgress = false;
      });
  }, 30000);
  const assertLease = () => {
    if (leaseError) throw leaseError;
  };
  try {
    const result = await operation(assertLease);
    assertLease();
    return result;
  } finally {
    clearInterval(renewalTimer);
    if (renewalPromise) await renewalPromise;
    await _releaseSyncLease();
  }
}
