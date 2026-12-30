// Which phones use this shop's data, with their last sync and app version. Each
// phone saves one small shared record about itself, at most once an hour.

import { APP_VERSION } from "../core/config.js?build=8a9d7e993974";
import { commit } from "../db/commit.js?build=8a9d7e993974";
import { _syncClient } from "../db/sync-clock.js?build=8a9d7e993974";
import { currentUser } from "../auth/session.js?build=8a9d7e993974";
import { RECORD_STORE, listRecords, putRecord } from "../records/store.js?build=8a9d7e993974";

const EVERY = 60 * 60 * 1000;
const ownId = () => "rec:phone:" + String(_syncClient()).replace(/[^a-z0-9-]/gi, "");

function deviceName() {
  const agent = navigator.userAgent;
  const pick = (names) => names.find(([pattern]) => pattern.test(agent))?.[1];
  const kind = pick([
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Android.*Mobile/, "Android phone"],
    [/Android/, "Android tablet"],
    [/Windows/, "Windows computer"],
    [/Mac OS/, "Mac"],
    [/Linux|CrOS/, "Computer"],
  ]);
  const browser = pick([
    [/Edg/, "Edge"],
    [/OPR/, "Opera"],
    [/SamsungBrowser/, "Samsung Internet"],
    [/Firefox|FxiOS/, "Firefox"],
    [/Chrome|CriOS/, "Chrome"],
    [/Safari/, "Safari"],
  ]);
  return (kind || "Device") + (browser ? ", " + browser : "");
}

/** Every phone that has synced with this version or later, last synced first. */
export async function listPhones() {
  return (await listRecords("phone"))
    .map((phone) => ({ ...phone, mine: phone.id === ownId() }))
    .sort((a, b) => b.mine - a.mine || String(b.syncedAt).localeCompare(String(a.syncedAt)));
}

/** Say that this phone is up to date, unless it did so in the last hour. */
export async function announcePhone() {
  if (!currentUser) return;
  const known = (await listPhones()).find((phone) => phone.mine);
  const recent = Math.abs(Date.now() - Date.parse(known?.syncedAt || 0)) < EVERY;
  if (known && recent && known.version === APP_VERSION && known.user === currentUser.name) return;
  await commit([RECORD_STORE], (t) =>
    putRecord(t, {
      ...(known && { createdAt: known.createdAt, createdBy: known.createdBy }),
      id: ownId(),
      device: deviceName(),
      user: currentUser.name,
      version: APP_VERSION,
      syncedAt: new Date().toISOString(),
    }),
  );
}
