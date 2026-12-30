// Tells if the app runs as Production, Staging or Development.

import { KEY_FIREBASE_ENV } from "./config.js?build=3d98d81207b7";

export function isLocalHost() {
  const host = location.hostname.toLowerCase();
  if (
    host === "" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local")
  ) {
    return true;
  }
  const octets = host.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false;
  }
  const [first, second] = octets;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

/** The Staging site has its own address and is never anything else. */
export function isStagingSite() {
  const host = location.hostname;
  if (isLocalHost()) return false;
  return host.includes("staging") || host.includes("stage") || /\/staging(\/|$)/.test(location.pathname.replace(/\/+/g, "/"));
}

export function getFirebaseEnv() {
  if (isStagingSite()) return "staging";
  const stored = localStorage.getItem(KEY_FIREBASE_ENV);
  if (isLocalHost()) {
    if (stored === "staging") return "staging";
    if (stored && stored !== "development")
      localStorage.removeItem(KEY_FIREBASE_ENV);
    return "development";
  }
  return ["production", "staging", "development"].includes(stored) ? stored : "production";
}
