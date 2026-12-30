// Uploads pending local changes after a short delay.

import {
  _syncRetryTimer,
  fbDb,
  fbReady,
  setSyncRetryAt,
  setSyncRetryTimer,
} from "./state.js?build=bd037c5a621a";
import { updateSyncDot } from "./status.js?build=bd037c5a621a";
import { processSyncQueue } from "./push.js?build=bd037c5a621a";
import { cloudLimitUntil } from "./usage.js?build=bd037c5a621a";

// ── Lightweight sync scheduler ───────────────────────────────────
// Local writes are queued persistently. Firebase snapshots handle remote
// changes; this scheduler only drains pending local operations.
let _autoSyncTimer = null;
let _syncRunning = false;
let _runAgain = false;
let _firstAsked = 0;
const LONGEST_WAIT = 8000;

/**
 * Upload soon. Several quick edits wait for each other and go up together, but
 * never longer than LONGEST_WAIT.
 */
export function scheduleSync(delay = 1500) {
  if (!navigator.onLine || !fbReady || !fbDb || cloudLimitUntil()) return;
  clearTimeout(_autoSyncTimer);
  if (_syncRetryTimer) {
    clearTimeout(_syncRetryTimer);
    setSyncRetryTimer(null);
    setSyncRetryAt(0);
  }
  _firstAsked ||= Date.now();
  const wait = Math.max(0, Math.min(delay, _firstAsked + LONGEST_WAIT - Date.now()));
  _autoSyncTimer = setTimeout(async () => {
    _firstAsked = 0;
    // A change saved during an upload goes up right after it.
    if (_syncRunning) return void (_runAgain = true);
    _syncRunning = true;
    try {
      await processSyncQueue(true);
    } catch (e) {
      console.warn("[SYNC] scheduled drain failed:", e.message);
    } finally {
      _syncRunning = false;
      updateSyncDot();
      if (_runAgain) {
        _runAgain = false;
        scheduleSync(0);
      }
    }
  }, wait);
}
