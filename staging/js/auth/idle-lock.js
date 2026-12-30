// Asks for the PIN again when nobody used the app for a while. The page stays as
// it was behind the sign-in page, so a half-filled form is not lost.

import { getRecord } from "../records/store.js?build=80e509788720";
import { currentUser, lockApp } from "./session.js?build=80e509788720";
import { saveSession } from "./session-seal.js?build=80e509788720";

export const LOCK_ID = "rec:limits:lock";
const DEFAULT_MINUTES = 30;
const MINUTE = 60000;

/** Minutes without use before the app locks. 0 means never. */
export async function lockMinutes() {
  const { minutes } = (await getRecord(LOCK_ID)) || {};
  return minutes == null ? DEFAULT_MINUTES : minutes;
}

let lastUse = Date.now();
let lastSaved = 0;
for (const kind of ["pointerdown", "keydown", "wheel", "touchmove"])
  document.addEventListener(kind, () => (lastUse = Date.now()), { passive: true, capture: true });

export async function checkIdle(now = Date.now()) {
  if (!currentUser) return;
  const minutes = await lockMinutes();
  if (minutes > 0 && now - lastUse >= minutes * MINUTE) return lockApp();
  // Remember the last use, so someone who works all day is not signed out by a reload.
  if (lastUse > lastSaved) {
    lastSaved = now;
    await saveSession(currentUser.username);
  }
}

const check = () => checkIdle().catch((error) => console.warn("[lock]", error.message));
setInterval(check, MINUTE);
// Timers sleep while the phone is off, so also look when it wakes up.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) check();
});
