// The first card on the Sync page: is this phone up to date, what is waiting,
// what went wrong, what the cloud was used for today, and the other phones.

import { askYesNo } from "../ui/ask.js?build=bd037c5a621a";
import { APP_VERSION } from "../core/config.js?build=bd037c5a621a";
import { escapeHtml, fmtN, jsArg } from "../core/format.js?build=bd037c5a621a";
import { dbAll } from "../db/store.js?build=bd037c5a621a";
import { deleteRecord } from "../records/store.js?build=bd037c5a621a";
import { can, requirePermission } from "../auth/access.js?build=bd037c5a621a";
import { toast } from "../ui/dom.js?build=bd037c5a621a";
import { cloudLimitUntil, cloudUsageToday } from "../sync/usage.js?build=bd037c5a621a";
import { listPhones } from "../sync/phones.js?build=bd037c5a621a";
import { collectionName, plainSyncError, syncStatusNow } from "./sync-status.js?build=bd037c5a621a";
import { hasCloud } from "../sync/environment.js?build=bd037c5a621a";

const LATE = 24 * 60 * 60 * 1000;
const clock = (time) =>
  new Date(time).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** How long this phone has gone without syncing, when that is over a day. */
export function lateSync() {
  if (!hasCloud()) return null;
  const status = syncStatusNow();
  if (status.lastSync ? Date.now() - status.lastSync < LATE : !status.waiting) return null;
  return {
    title: "This phone has not synced for over a day",
    note: status.waiting
      ? fmtN(status.waiting) + (status.waiting === 1 ? " change is" : " changes are") + " only on this phone. Connect to the internet"
      : "Connect to the internet to get the latest changes",
  };
}

async function failedChanges() {
  const [queue, archived] = await Promise.all([dbAll("sync_queue"), dbAll("sync_dead_letters")]);
  const groups = new Map();
  for (const entry of [...queue.filter((row) => row.lastError && row.status !== "done"), ...archived]) {
    const reason = plainSyncError(entry.lastError);
    const group = groups.get(reason) || { reason, count: 0, stores: new Set() };
    group.count++;
    group.stores.add(collectionName(entry.collection));
    groups.set(reason, group);
  }
  return [...groups.values()];
}

const stat = (label, value, tone = "") =>
  `<div class="stat${tone}"><span class="stat-label">${label}</span><span class="stat-value">${escapeHtml(value)}</span></div>`;

export async function renderSyncOverview() {
  const box = document.getElementById("sync-overview");
  if (!box) return;
  const status = syncStatusNow();
  const usage = cloudUsageToday();
  const problems = status.connected ? await failedChanges() : [];
  const phones = status.connected ? await listPhones() : [];
  const limit = cloudLimitUntil();
  const late = lateSync();
  const tone = { error: "error", paused: "warning", offline: "warning", synced: "success" }[status.state] || "";
  const phoneRow = (phone) => {
    const time = Date.parse(phone.syncedAt) || 0;
    const old = Date.now() - time > LATE;
    const notes = [phone.user, "version " + phone.version, "last synced " + clock(time)].filter(Boolean).join(" · ");
    return `<div class="list-row"><span class="list-main"><strong>${escapeHtml(phone.device)}${phone.mine ? " (this phone)" : ""}</strong><small>${escapeHtml(notes)}</small></span>
      ${phone.version !== APP_VERSION ? '<span class="badge badge-warning">Different version</span>' : ""}${old ? '<span class="badge badge-error">Over a day ago</span>' : ""}
      ${!phone.mine && can("staff") ? `<button type="button" class="icon-btn" data-click="removePhone(${jsArg(phone.id)})" aria-label="Remove ${escapeHtml(phone.device)} from this list"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>` : ""}</div>`;
  };
  const html = `<section class="card">
      <h2 class="card-title">This phone <span class="badge${tone ? " badge-" + tone : ""}">${escapeHtml(status.title)}</span></h2>
      ${status.detail ? `<p class="page-desc">${escapeHtml(status.detail)}</p>` : ""}
      ${limit ? `<p class="page-desc">It tries again at ${clock(limit)}. The limit starts again each morning.</p>` : ""}
      ${late ? `<p class="page-desc" role="alert"><strong>${escapeHtml(late.title)}.</strong> ${escapeHtml(late.note)}.</p>` : ""}
      ${
        status.connected
          ? `<div class="stat-grid">${stat("Waiting to upload", fmtN(status.waiting))}${stat("Last synced", status.lastSyncWords)}${stat("Sent today", fmtN(usage.sent))}${stat("Received today", fmtN(usage.received))}</div>
      <div class="form-actions"><button type="button" class="btn btn-filled" data-click="runForceSync()">Sync now</button></div>`
          : ""
      }</section>
    ${
      problems.length
        ? `<section class="card" role="alert"><h2 class="card-title">Did not sync</h2>${problems
            .map((group) => `<div class="list-row"><span class="list-main"><strong>${fmtN(group.count)} ${group.count === 1 ? "change" : "changes"}: ${escapeHtml([...group.stores].join(", "))}</strong><small>${escapeHtml(group.reason)}</small></span></div>`)
            .join("")}<div class="form-actions"><button type="button" class="btn btn-tonal" data-click="retryFailedSync()">Try again</button></div></section>`
        : ""
    }
    ${
      status.connected
        ? `<section class="card"><h2 class="card-title">Phones</h2>${phones.length ? phones.map(phoneRow).join("") : '<p class="page-desc">Each phone appears here after it syncs.</p>'}
      <p class="page-desc">Phones on version 2.0.3 or older are not listed. A phone updates its own line about once an hour.</p></section>
    <section class="card"><h2 class="card-title">Cloud use today</h2><div class="stat-grid">${stat("Reads", fmtN(usage.reads))}${stat("Writes", fmtN(usage.writes))}</div>
      <p class="page-desc">An estimate for this phone only. Uploads made while the app is closed are not counted.</p></section>`
        : ""
    }`;
  // Redraw only when something changed, so a button under a finger stays put.
  if (box.dataset.shown === html) return;
  box.dataset.shown = html;
  box.innerHTML = html;
}

let redrawTimer = null;
document.addEventListener("malimali:sync-state", () => {
  if (redrawTimer || document.getElementById("settings-panel-plugins")?.hidden !== false) return;
  redrawTimer = setTimeout(() => {
    redrawTimer = null;
    renderSyncOverview();
  }, 500);
});

async function retryFailedSync() {
  await window._retryDeadLetters();
  await window.runForceSync();
  await renderSyncOverview();
}

async function removePhone(id) {
  if (!requirePermission("staff") || !(await askYesNo("Remove this phone from the list? It comes back if it syncs again."))) return;
  await deleteRecord(id);
  toast("Phone removed", "ok");
  await renderSyncOverview();
}

Object.assign(window, {
  retryFailedSync,
  removePhone,
});
