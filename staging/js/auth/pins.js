// PIN checks, PIN changes and the wait after too many wrong tries.

import { readSharedValue, saveSharedValue } from "../settings/shared-settings.js";
import { USERS, hashPin } from "./users.js";

const ROUNDS = 200000;
const TRIES_KEY = "mg_login_tries";
const hex = (bytes) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

async function stretch(pin, salt, rounds) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  return hex(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: rounds },
      key,
      256,
    ),
  );
}

/** The PIN chosen in the app, unless scripts/set-pin.mjs has reset it since. */
async function pinRecord(username) {
  const record = ((await readSharedValue("pins")) || {})[username];
  const resetAt = USERS.find((user) => user.username === username)?.pinResetAt || "";
  return record && record.at > resetAt ? record : undefined;
}

/** Still using the PIN written in the app's published files? */
export const usesStartingPin = async (username) => !(await pinRecord(username));

export async function pinMatches(user, pin) {
  const record = await pinRecord(user.username);
  if (!record) return !!user.pinHash && (await hashPin(pin)) === user.pinHash;
  return (await stretch(pin, record.salt, record.rounds)) === record.hash;
}

/** Save a new PIN. It reaches the other phones with the next sync. */
export async function savePin(username, pin, { isNew = false } = {}) {
  const user = isNew || USERS.find((entry) => entry.username === username);
  if (!user) throw new Error("User not found");
  if (!/^\d{6,12}$/.test(pin)) throw new Error("Use 6 to 12 digits");
  if (/^(\d)\1+$/.test(pin) || "01234567890123456789".includes(pin) || "98765432109876543210".includes(pin))
    throw new Error("That PIN is too easy to guess");
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const pins = (await readSharedValue("pins")) || {};
  pins[username] = { salt, rounds: ROUNDS, hash: await stretch(pin, salt, ROUNDS), at: new Date().toISOString() };
  await saveSharedValue("pins", pins);
}

function tries() {
  try {
    return JSON.parse(localStorage.getItem(TRIES_KEY)) || { count: 0, until: 0 };
  } catch (_) {
    return { count: 0, until: 0 };
  }
}

/** Seconds left before another PIN may be tried on this phone. */
export const loginWait = () => Math.max(0, Math.ceil((tries().until - Date.now()) / 1000));

/** 5 wrong PINs cost a minute, and each further one doubles it, up to an hour. */
export function noteWrongPin() {
  const count = tries().count + 1;
  const minutes = count < 5 ? 0 : Math.min(60, 2 ** (count - 5));
  localStorage.setItem(TRIES_KEY, JSON.stringify({ count, until: Date.now() + minutes * 60000 }));
}
export const clearWrongPins = () => localStorage.removeItem(TRIES_KEY);
