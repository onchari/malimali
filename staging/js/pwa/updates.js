// Detects and applies new app versions.

import { APP_VERSION } from "../core/config.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { swRegistration } from "./service-worker.js?build=01bb3a137a77";

// ── APP UPDATE SYSTEM ─────────────────────────────────────────────
export let _pendingWorker = null;

export function _showUpdateState(state) {
  ["current", "available", "installing"].forEach((s) => {
    const el = document.getElementById("update-state-" + s);
    if (el) el.style.display = s === state ? "" : "none";
  });
  updateUpgradeStepUI(state);
}

export function updateUpgradeStepUI(state) {
  const installBtn = document.getElementById("update-install-btn");
  const idleNote = document.getElementById("upgrade-step-2-idle");
  const stepIds = ["upgrade-step-1", "upgrade-step-2", "upgrade-step-3"];
  stepIds.forEach((id) =>
    document.getElementById(id)?.classList.remove("settings-step--active"),
  );

  if (state === "available") {
    if (installBtn) installBtn.style.display = "";
    if (idleNote) idleNote.style.display = "none";
    document
      .getElementById("upgrade-step-2")
      ?.classList.add("settings-step--active");
  } else if (state === "installing") {
    if (installBtn) installBtn.style.display = "none";
    if (idleNote) idleNote.style.display = "none";
    document
      .getElementById("upgrade-step-3")
      ?.classList.add("settings-step--active");
  } else {
    if (installBtn) installBtn.style.display = "none";
    if (idleNote) idleNote.style.display = "";
    document
      .getElementById("upgrade-step-1")
      ?.classList.add("settings-step--active");
  }
}

export function _setUpdateLastCheck() {
  const el = document.getElementById("update-last-check");
  if (el)
    el.textContent =
      "Version " +
      APP_VERSION +
      " - checked: " +
      new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi",
        hour: "2-digit",
        minute: "2-digit",
      });
  if (typeof updateUpgradeStepUI === "function") {
    const st = document.getElementById("update-state-available");
    const installing = document.getElementById("update-state-installing");
    updateUpgradeStepUI(
      st && st.style.display !== "none"
        ? "available"
        : installing && installing.style.display !== "none"
          ? "installing"
          : "current",
    );
  }
}

/** Changes are put in order by time, so a phone with the wrong time spoils stock and dates. */
function warnAboutWrongClock(headers) {
  const served = Date.parse(headers?.get("date"));
  if (!served) return;
  const minutes = Math.round((Date.now() - served) / 60000 - (Number(headers.get("age")) || 0) / 60);
  if (Math.abs(minutes) < 5) return;
  toast(
    "This phone's clock is about " + Math.abs(minutes) + " minutes " + (minutes > 0 ? "fast" : "slow") +
      ". Set the date and time to automatic, or stock and dates will be wrong.",
    "err",
  );
}

export async function checkPublishedAppVersion({ refreshWorker = true } = {}) {
  try {
    const response = await fetch("./version.json?" + Date.now(), {
      cache: "no-store",
    });
    if (!response.ok) return false;
    warnAboutWrongClock(response.headers);
    const published = await response.json();
    const version = String(published.version || "");
    if (!version || version === APP_VERSION) {
      _setUpdateLastCheck();
      return false;
    }
    const versionLine = document.getElementById("upd-version-line");
    if (versionLine) {
      versionLine.textContent =
        "Version " + APP_VERSION + " -> " + version + " is ready to install";
    }
    if (
      refreshWorker &&
      swRegistration &&
      typeof swRegistration.update === "function"
    ) {
      await swRegistration.update();
    }
    return true;
  } catch (error) {
    console.warn("[UPDATE] version check failed:", error.message);
    return false;
  }
}

export async function checkForAppUpdate() {
  const found = await checkPublishedAppVersion();
  if (_pendingWorker || swRegistration?.waiting) {
    _showUpdateState("available");
    _showUpdateBanner();
    return true;
  }
  if (found) {
    toast("New version detected. Downloading update...", "");
    return true;
  }
  _setUpdateLastCheck();
  toast("App is up to date", "ok");
  return false;
}

export function _showUpdateBanner() {
  const centerBar = document.getElementById("app-update-center-bar");
  if (centerBar) centerBar.hidden = false;
  const banner = document.getElementById("app-update-banner");
  if (!banner) return;
  // Reset state
  const progress = document.getElementById("upd-progress-wrap");
  const success = document.getElementById("upd-success");
  const btnArea = document.getElementById("upd-btn-area");
  const installBtn = document.getElementById("upd-install-btn");
  const laterBtn = document.getElementById("upd-later-btn");
  if (progress) progress.style.display = "none";
  if (success) success.style.display = "none";
  if (btnArea) btnArea.style.display = "flex";
  if (installBtn) {
    installBtn.disabled = false;
    installBtn.style.opacity = "1";
    installBtn.textContent = "Install update now";
  }
  if (laterBtn) laterBtn.style.display = "block";
  // Keep the full-screen legacy prompt hidden; the centered bar is the
  // non-blocking update notification shown to users.
  banner.style.display = "none";
}

export function dismissAppUpdate() {
  const centerBar = document.getElementById("app-update-center-bar");
  if (centerBar) centerBar.hidden = true;
  const banner = document.getElementById("app-update-banner");
  if (banner) banner.style.display = "none";
  // Keep the dot on settings tab so they can still find it
  toast("Update ready - tap Settings to install when ready", "");
}

export function applyAppUpdate() {
  const worker = _pendingWorker || (swRegistration && swRegistration.waiting);
  if (!worker) {
    if (swRegistration && typeof swRegistration.update === "function") {
      swRegistration
        .update()
        .catch((e) => console.warn("[UPDATE] check failed:", e.message));
    }
    toast("Update is not ready yet. Please try again in a moment.", "");
    return;
  }
  _pendingWorker = worker;
  const centerBar = document.getElementById("app-update-center-bar");
  if (centerBar) centerBar.hidden = true;
  const installBtn = document.getElementById("upd-install-btn");
  const laterBtn = document.getElementById("upd-later-btn");
  const progress = document.getElementById("upd-progress-wrap");
  const bar = document.getElementById("upd-progress-bar");
  const pctEl = document.getElementById("upd-progress-pct");
  const lblEl = document.getElementById("upd-progress-label");

  // Hide buttons, show progress
  if (installBtn) {
    installBtn.disabled = true;
    installBtn.style.opacity = "0.4";
  }
  if (laterBtn) laterBtn.style.display = "none";
  if (progress) progress.style.display = "block";

  // Animated progress steps
  const steps = [
    { pct: 15, lbl: "Downloading update...", delay: 0 },
    { pct: 35, lbl: "Verifying files...", delay: 400 },
    { pct: 55, lbl: "Installing...", delay: 700 },
    { pct: 75, lbl: "Clearing old cache...", delay: 1100 },
    { pct: 90, lbl: "Finalising...", delay: 1500 },
  ];
  steps.forEach(({ pct, lbl, delay }) => {
    setTimeout(() => {
      if (bar) bar.style.width = pct + "%";
      if (pctEl) pctEl.textContent = pct + "%";
      if (lblEl) lblEl.textContent = lbl;
    }, delay);
  });

  // Activate only after the user explicitly chooses to install.
  worker.postMessage({ type: "SKIP_WAITING" });
  // controllerchange will fire to reloads page; we also update settings card
  _showUpdateState("installing");
}

// Legacy alias kept for settings page button
export function installAppUpdate() {
  applyAppUpdate();
}

// Imported variables are read-only, so other modules change these through setters.
export function setPendingWorker(value) {
  _pendingWorker = value;
  return value;
}
export function setUpdateBannerDismissed(value) {
  return value;
}
