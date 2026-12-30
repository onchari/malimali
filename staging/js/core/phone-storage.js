// The browser's localStorage, kept apart for each environment. The Staging site
// has the same web address as the live app, so without this its settings, photos
// and shop details would replace those of the shop on the same phone.
//
// Use it like localStorage. Only the theme and the chosen environment are the
// same everywhere, and are read from localStorage itself.

import { getFirebaseEnv } from "./app-environment.js?build=80e509788720";
import { KEY_FIREBASE_ENV } from "./config.js?build=80e509788720";

const PREFIXES = { production: "", staging: "staging:", development: "development:" };
const OTHERS = Object.values(PREFIXES).filter(Boolean);

/** The full name under which this environment keeps a value. */
export const storageKey = (key) => PREFIXES[getFirebaseEnv()] + key;

// For boot.js, which runs before any module and has to find the session.
const PREFIX_PLACE = "mg_storage_prefix:" + location.pathname.replace(/[^/]*$/, "");
if (localStorage.getItem(PREFIX_PLACE) !== storageKey("")) localStorage.setItem(PREFIX_PLACE, storageKey(""));

/** The names of this environment, without their prefix. */
function ownKeys() {
  const prefix = PREFIXES[getFirebaseEnv()];
  const all = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
  if (prefix) return all.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  return all.filter((key) => key !== KEY_FIREBASE_ENV && !key.startsWith("mg_storage_prefix:") && !OTHERS.some((other) => key.startsWith(other)));
}

export const phoneStorage = {
  getItem: (key) => localStorage.getItem(storageKey(key)),
  setItem: (key, value) => localStorage.setItem(storageKey(key), value),
  removeItem: (key) => localStorage.removeItem(storageKey(key)),
  key: (index) => ownKeys()[index] ?? null,
  get length() {
    return ownKeys().length;
  },
  /** Removes only what this environment saved. The chosen environment stays. */
  clear() {
    for (const key of ownKeys()) phoneStorage.removeItem(key);
  },
};
