// Settings tabs.

import { APP_VERSION } from "../core/config.js?build=f2f2b6aaa7da";
import { renderArchived } from "./stock-tools.js?build=f2f2b6aaa7da";
import { renderStaff } from "./staff.js?build=f2f2b6aaa7da";
import { renderErrorLog } from "../app/error-log.js?build=f2f2b6aaa7da";
import { updateFirebaseEnvUI } from "../sync/environment.js?build=f2f2b6aaa7da";
import { updateSyncDot } from "../sync/status.js?build=f2f2b6aaa7da";
import { renderBundledPluginManager } from "./plugin-manager.js?build=f2f2b6aaa7da";
import { renderSyncOverview } from "./sync-overview.js?build=f2f2b6aaa7da";
import { renderSyncHistory } from "./sync-history.js?build=f2f2b6aaa7da";
import { updateUpgradeStepUI } from "../pwa/updates.js?build=f2f2b6aaa7da";

export let _activeSettingsTab = "general";
const SETTINGS_TABS = ["general", "stock", "plugins", "sync-logs"];

export function showSettingsTab(tab) {
  _activeSettingsTab = SETTINGS_TABS.includes(tab) ? tab : "general";
  SETTINGS_TABS.forEach((name) => {
    const selected = _activeSettingsTab === name;
    const tabButton = document.getElementById(`settings-tab-${name}`);
    const panel = document.getElementById(`settings-panel-${name}`);
    if (panel) panel.hidden = !selected;
    if (tabButton) {
      tabButton.setAttribute("aria-selected", String(selected));
      tabButton.tabIndex = selected ? 0 : -1;
    }
  });
  if (_activeSettingsTab === "plugins") {
    renderSyncOverview();
    renderBundledPluginManager();
    updateSyncDot();
  }
  if (_activeSettingsTab === "sync-logs") renderSyncHistory();
  if (_activeSettingsTab === "general") {
    renderStaff();
    renderErrorLog();
  }
  if (_activeSettingsTab === "stock") renderArchived();
}

function handleSettingsTabKey(event) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const currentIndex = SETTINGS_TABS.indexOf(_activeSettingsTab);
  const nextIndex =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? SETTINGS_TABS.length - 1
        : (currentIndex +
            (event.key === "ArrowRight" ? 1 : -1) +
            SETTINGS_TABS.length) %
          SETTINGS_TABS.length;
  const nextTab = SETTINGS_TABS[nextIndex];
  showSettingsTab(nextTab);
  document.getElementById(`settings-tab-${nextTab}`)?.focus();
}

window.showSettingsTab = showSettingsTab;
window.handleSettingsTabKey = handleSettingsTabKey;

export function tidySettingsPage() {
  const appVersion = document.getElementById("app-version");
  if (appVersion) appVersion.textContent = APP_VERSION;
  updateFirebaseEnvUI();
  updateUpgradeStepUI(
    document.getElementById("update-state-available")?.style.display !== "none"
      ? "available"
      : document.getElementById("update-state-installing")?.style.display !==
          "none"
        ? "installing"
        : "current",
  );
}
