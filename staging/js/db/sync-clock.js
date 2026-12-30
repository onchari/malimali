// Device identity and the hybrid logical clock that orders sync changes.

import { db } from "./connection.js?build=51b86018488d";
import { dbGet, dbPut } from "./store.js?build=51b86018488d";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=51b86018488d";

export let _syncClock = 0;

export function _syncUuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

export function _syncClient() {
  const key = "mgs_sync_client_id";
  let id = null;
  try {
    id = localStorage.getItem(key);
  } catch (_) {
    // Storage is blocked or damaged: the default below is used.
  }
  if (!id) {
    id = _syncUuid();
    try {
      localStorage.setItem(key, id);
    } catch (_) {
    // Storage is blocked or damaged: the default below is used.
  }
  }
  return id;
}

function _readHlcState() {
  try {
    const raw = localStorage.getItem("mgs_hlc_state");
    if (!raw) return { wall: 0, counter: 0, clientId: _syncClient() };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object")
      return {
        wall: Number(parsed.wall || 0),
        counter: Number(parsed.counter || 0),
        clientId: parsed.clientId || _syncClient(),
      };
  } catch (_) {
    // Storage is blocked or damaged: the default below is used.
  }
  return { wall: 0, counter: 0, clientId: _syncClient() };
}

function _writeHlcState(state) {
  try {
    localStorage.setItem("mgs_hlc_state", JSON.stringify(state));
    return true;
  } catch (_) {
    // Storage is blocked or damaged: the default below is used.
  }
  return false;
}

async function ensureSyncMetaClientId() {
  if (!db || !db.objectStoreNames.contains("sync_meta")) return _syncClient();
  const existing = (await dbGet("sync_meta", "state")) || {
    key: "state",
    clock: 0,
    clientId: _syncClient(),
  };
  const clientId = existing.clientId || _syncClient();
  existing.key = "state";
  existing.clientId = clientId;
  await dbPut("sync_meta", existing);
  return clientId;
}

export function _nextHlc() {
  const state = _readHlcState();
  const wall = Math.max(Date.now(), Number(state.wall || 0));
  const counter =
    wall === Number(state.wall || 0) ? Number(state.counter || 0) + 1 : 0;
  const next = { wall, counter, clientId: state.clientId || _syncClient() };
  _writeHlcState(next);
  return next;
}

export function _hlcCompare(a, b) {
  const A = a || { wall: 0, counter: 0, clientId: "" };
  const B = b || { wall: 0, counter: 0, clientId: "" };
  const wallDelta = Number(A.wall || 0) - Number(B.wall || 0);
  if (wallDelta !== 0) return wallDelta;
  const counterDelta = Number(A.counter || 0) - Number(B.counter || 0);
  if (counterDelta !== 0) return counterDelta;
  const ac = String(A.clientId || "");
  const bc = String(B.clientId || "");
  if (ac < bc) return -1;
  if (ac > bc) return 1;
  return 0;
}

export function _observeHlc(remoteHlc) {
  if (!remoteHlc || typeof remoteHlc !== "object") return;
  const wall = Number(remoteHlc.wall);
  const counter = Number(remoteHlc.counter);
  if (
    !Number.isSafeInteger(wall) ||
    wall < 0 ||
    !Number.isSafeInteger(counter) ||
    counter < 0
  ) {
    throw new Error("Cannot observe an invalid remote sync clock");
  }
  if (
    remoteHlc.clientId != null &&
    typeof remoteHlc.clientId !== "string"
  ) {
    throw new Error("Cannot observe an invalid remote sync client ID");
  }

  const state = _readHlcState();
  const localClientId = String(state.clientId || _syncClient());
  const observed = {
    wall,
    counter,
    clientId: remoteHlc.clientId || "",
  };
  const current = {
    wall: Number(state.wall) || 0,
    counter: Number(state.counter) || 0,
    clientId: localClientId,
  };
  if (_hlcCompare(observed, current) <= 0) return current;

  const next = { wall, counter, clientId: localClientId };
  if (!_writeHlcState(next)) {
    throw new Error("Unable to persist the observed remote sync clock");
  }
  return next;
}

window.ensureSyncMetaClientId = ensureSyncMetaClientId;

// Imported variables are read-only, so other modules change these through setters.
export function setSyncClock(value) {
  _syncClock = value;
  return value;
}
