// Sync history table.

import { fmtN } from "../core/format.js";
import { dbAll, dbDelete } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { _activeSettingsTab } from "./tabs.js";

function _formatSyncHistoryTime(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "—";
}

function _formatSyncHistoryDuration(log) {
  const started = Date.parse(log.startedAt);
  const ended = log.finishedAt ? Date.parse(log.finishedAt) : Date.now();
  if (!Number.isFinite(started) || !Number.isFinite(ended)) return "—";
  const seconds = Math.max(0, Math.floor((ended - started) / 1000));
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function _formatSyncHistoryAge(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function _formatSyncHistoryType(log) {
  const labels = {
    incremental_pull: "Incremental download",
    full_pull: "Full download",
    realtime: "Realtime update",
    upload: "Queued upload",
    background_upload: "Background upload",
  };
  if (labels[log.syncType]) return labels[log.syncType];
  return log.direction === "pull"
    ? "Incremental download"
    : log.direction === "push"
      ? "Queued upload"
      : "Unknown";
}

export async function renderSyncHistory() {
  const body = document.getElementById("sync-history-rows");
  const summary = document.getElementById("sync-history-summary");
  if (!body || !summary) return;

  try {
    const logs = (await dbAll("sync_meta"))
      .filter((entry) => String(entry.key || "").startsWith("sync-log:"))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, 500);
    body.replaceChildren();
    const statusCounts = logs.reduce((counts, log) => {
      const status = log.status || "unknown";
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    }, {});
    const needsAttention = ["partial", "blocked", "failed", "interrupted"]
      .reduce((count, status) => count + (statusCounts[status] || 0), 0);
    const recordsProcessed = logs.reduce(
      (count, log) => count + (Number(log.recordsProcessed) || 0),
      0,
    );
    const metrics = [
      ["Attempts", logs.length, "recent on this device"],
      ["Successful", statusCounts.passed || 0, "completed syncs"],
      ["Needs attention", needsAttention, "issues to review"],
      ["Records processed", recordsProcessed, "across these attempts"],
    ];
    summary.replaceChildren();
    for (const [label, value, note] of metrics) {
      const card = document.createElement("div");
      card.className = "sync-history-stat";
      if (label === "Needs attention") card.dataset.tone = "attention";

      const title = document.createElement("span");
      title.className = "sync-history-stat-label";
      title.textContent = label;
      const count = document.createElement("strong");
      count.className = "sync-history-stat-value";
      count.textContent = fmtN(value);
      const detail = document.createElement("small");
      detail.className = "sync-history-stat-note";
      detail.textContent = note;
      card.append(title, count, detail);
      summary.appendChild(card);
    }

    if (!logs.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 7;
      cell.className = "sync-history-empty";
      cell.textContent = "Sync attempts will appear here after your first sync.";
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }

    for (const log of logs) {
      const row = document.createElement("tr");
      const addCell = (value, className = "", label = "") => {
        const cell = document.createElement("td");
        if (className) cell.className = className;
        if (label) cell.dataset.label = label;
        cell.textContent = value;
        row.appendChild(cell);
        return cell;
      };

      const timeCell = addCell("", "sync-history-time", "Time");
      for (const entryData of [
        {
          label: "Started",
          value: log.startedAt
            ? _formatSyncHistoryTime(log.startedAt)
            : "Not recorded",
          dateTime: log.startedAt,
        },
        {
          label: "Finished",
          value: log.finishedAt
            ? _formatSyncHistoryTime(log.finishedAt)
            : log.status === "in_progress"
              ? "In progress"
              : "Not recorded",
          dateTime: log.finishedAt,
        },
        {
          label: "Duration",
          value: _formatSyncHistoryDuration(log),
        },
        {
          label: "How long ago",
          value: _formatSyncHistoryAge(log.finishedAt || log.startedAt),
        },
      ]) {
        const entry = document.createElement("div");
        entry.className = "sync-history-time-entry";
        const caption = document.createElement("span");
        caption.className = "sync-history-time-label";
        caption.textContent = entryData.label;
        const value = document.createElement(
          entryData.dateTime ? "time" : "span",
        );
        value.className = "sync-history-time-value";
        value.textContent = entryData.value;
        if (entryData.dateTime) {
          const parsed = new Date(entryData.dateTime);
          if (Number.isFinite(parsed.getTime()))
            value.dateTime = parsed.toISOString();
        }
        entry.append(caption, value);
        timeCell.appendChild(entry);
      }

      const deviceCell = addCell("", "sync-history-device", "Device");
      const deviceName = document.createElement("strong");
      deviceName.textContent = log.deviceName || "This device";
      const deviceId = document.createElement("small");
      deviceId.textContent = log.deviceId || "Device ID unavailable";
      deviceCell.append(deviceName, deviceId);

      const activityCell = addCell("", "sync-history-activity", "Activity");
      const direction = document.createElement("span");
      direction.className = "sync-history-direction";
      direction.dataset.direction = log.direction || "unknown";
      direction.textContent =
        log.direction === "pull"
          ? "Download"
          : log.direction === "push"
            ? "Upload"
            : log.direction || "Unknown";
      const syncType = document.createElement("small");
      syncType.textContent = _formatSyncHistoryType(log);
      activityCell.append(direction, syncType);

      const synced = Object.entries(log.collectionCounts || {})
        .filter(([, count]) => Number(count) > 0)
        .map(([collection, count]) => `${collection} (${count})`)
        .join(", ");
      addCell(
        synced ||
          (log.collections && log.collections.length
            ? log.collections.join(", ")
            : "No records changed"),
        "sync-history-changed",
        "Data changed",
      );
      const recordCell = addCell("", "sync-history-records", "Records");
      const recordCount = document.createElement("strong");
      recordCount.textContent =
        log.direction === "pull"
          ? `${Number(log.recordsProcessed) || 0} applied`
          : `${Number(log.recordsProcessed) || 0} uploaded`;
      const recordDetail = document.createElement("small");
      recordDetail.textContent =
        log.direction === "pull"
          ? `${Number(log.recordsTotal) || 0} read`
          : `${Number(log.recordsTotal) || 0} queued`;
      recordCell.append(recordCount, recordDetail);
      if (log.recordsFailed) {
        const failed = document.createElement("small");
        failed.className = "sync-history-records-failed";
        failed.textContent = `${log.recordsFailed} failed`;
        recordCell.appendChild(failed);
      }

      let status = log.status || "unknown";
      const age = Date.now() - Date.parse(log.startedAt);
      if (
        status === "in_progress" &&
        Number.isFinite(age) &&
        age > 15 * 60 * 1000
      )
        status = "interrupted";
      const statusCell = addCell("", "sync-history-result", "Result");
      const badge = document.createElement("span");
      badge.className = "sync-history-status";
      badge.dataset.status = status;
      badge.textContent = status.replace(/[_-]+/g, " ");
      const expandable =
        ["partial", "failed", "blocked", "interrupted"].includes(status) ||
        Boolean(log.error) ||
        Number(log.recordsFailed) > 0;
      if (expandable) {
        const details = document.createElement("details");
        details.className = "sync-history-failure";
        const toggle = document.createElement("summary");
        toggle.append(badge);
        const action = document.createElement("span");
        action.className = "sync-history-failure-action";
        action.textContent = "Details";
        toggle.appendChild(action);
        details.appendChild(toggle);

        const content = document.createElement("div");
        content.className = "sync-history-failure-content";
        if (log.error) {
          const error = document.createElement("p");
          error.className = "sync-history-failure-message";
          error.textContent = log.error;
          content.appendChild(error);
        }
        if (Number(log.recordsFailed) > 0) {
          const count = document.createElement("p");
          count.className = "sync-history-failure-count";
          count.textContent = `${Number(log.recordsFailed)} record(s) failed`;
          content.appendChild(count);
        }

        const failures = Array.isArray(log.failureDetails)
          ? log.failureDetails.filter(
              (detail) => detail && typeof detail === "object",
            )
          : [];
        if (failures.length) {
          const list = document.createElement("ul");
          list.className = "sync-history-failure-list";
          for (const failure of failures) {
            const item = document.createElement("li");
            const descriptor = [
              failure.collection,
              failure.operation,
              failure.recordKey,
            ]
              .filter(Boolean)
              .join(" · ");
            if (descriptor) {
              const label = document.createElement("strong");
              label.textContent = descriptor;
              item.appendChild(label);
            }
            if (failure.error) {
              const message = document.createElement("p");
              message.textContent = failure.error;
              item.appendChild(message);
            }
            list.appendChild(item);
          }
          content.appendChild(list);
        }
        if (Number(log.failureDetailsOmitted) > 0) {
          const omitted = document.createElement("p");
          omitted.className = "sync-history-failure-count";
          omitted.textContent = `${Number(log.failureDetailsOmitted)} additional failure(s) not shown`;
          content.appendChild(omitted);
        }
        if (!content.childElementCount) {
          const unavailable = document.createElement("p");
          unavailable.className = "sync-history-failure-message";
          unavailable.textContent =
            "No detailed failure information was recorded for this attempt.";
          content.appendChild(unavailable);
        }
        details.appendChild(content);
        statusCell.appendChild(details);
      } else {
        statusCell.appendChild(badge);
      }

      body.appendChild(row);
    }
  } catch (error) {
    console.error("[SYNC] Could not load sync history:", error);
    summary.textContent = "Sync history could not be loaded.";
    toast("Could not load sync history: " + error.message, "err");
  }
}

async function clearSyncHistory() {
  if (!confirm("Clear sync history stored on this device?")) return;
  try {
    const logs = (await dbAll("sync_meta")).filter((entry) =>
      String(entry.key || "").startsWith("sync-log:"),
    );
    for (const log of logs) await dbDelete("sync_meta", log.key);
    await renderSyncHistory();
    toast("Sync history cleared on this device.", "ok");
  } catch (error) {
    console.error("[SYNC] Could not clear sync history:", error);
    toast("Could not clear sync history: " + error.message, "err");
  }
}

let _syncHistoryRefreshTimer = null;
document.addEventListener("malimali:sync-log", () => {
  if (_activeSettingsTab !== "sync-logs") return;
  clearTimeout(_syncHistoryRefreshTimer);
  _syncHistoryRefreshTimer = setTimeout(() => {
    renderSyncHistory();
  }, 150);
});

window.renderSyncHistory = renderSyncHistory;
window.clearSyncHistory = clearSyncHistory;
