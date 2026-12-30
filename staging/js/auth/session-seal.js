// Seals the saved sign-in, so editing browser storage cannot change the user.
// The key lives in the database and the browser never reveals it.

import { dbGet, dbPut } from "../db/store.js?build=f2f2b6aaa7da";
import { KEY_SESSION } from "../core/config.js?build=f2f2b6aaa7da";
import { pinSetAt } from "./pins.js?build=f2f2b6aaa7da";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=f2f2b6aaa7da";

/** Sign in again after this long without using the app. */
const MAX_IDLE = 12 * 60 * 60 * 1000;
const text = (session) => new TextEncoder().encode([session.username, session.ts, ...(session.pin == null ? [] : [session.pin])].join("|"));
const base64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));

async function sealKey() {
  const saved = await dbGet("sync_meta", "session_key");
  if (saved?.value) return saved.value;
  const value = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  await dbPut("sync_meta", { key: "session_key", value });
  return value;
}

export async function saveSession(username) {
  // Which PIN this sign-in belongs to: it ends when the PIN is changed.
  const session = { username, ts: Date.now(), pin: await pinSetAt(username) };
  try {
    session.seal = base64(await crypto.subtle.sign("HMAC", await sealKey(), text(session)));
    localStorage.setItem(KEY_SESSION, JSON.stringify(session));
  } catch (error) {
    // Without a seal the sign-in simply is not remembered.
    console.warn("[session] not remembered:", error.message);
    localStorage.removeItem(KEY_SESSION);
  }
}

/** The signed-in username, or null when missing, too old or changed by hand. */
export async function readSession() {
  try {
    const session = JSON.parse(localStorage.getItem(KEY_SESSION));
    if (!session?.seal || Date.now() - session.ts > MAX_IDLE) return null;
    const seal = Uint8Array.from(atob(session.seal), (letter) => letter.charCodeAt(0));
    const valid = await crypto.subtle.verify("HMAC", await sealKey(), seal, text(session));
    if (!valid) return null;
    // Sign-ins from before version 2.5.2 do not say which PIN they used.
    return session.pin == null || session.pin === (await pinSetAt(session.username)) ? session.username : null;
  } catch (_) {
    return null;
  }
}
