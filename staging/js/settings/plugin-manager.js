// Installs, loads and removes bundled plugins.

import { askYesNo } from "../ui/ask.js?build=8a9d7e993974";
import { KEY_INSTALLED_PLUGINS } from "../core/config.js?build=8a9d7e993974";
import { toast } from "../ui/dom.js?build=8a9d7e993974";
import { showPage } from "../ui/navigation.js?build=8a9d7e993974";
import { toggleNotifPanel } from "../ui/notifications.js?build=8a9d7e993974";
import { updateSyncDot } from "../sync/status.js?build=8a9d7e993974";
import { showSettingsTab } from "./tabs.js?build=8a9d7e993974";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=8a9d7e993974";

const BUNDLED_PLUGIN_CATALOG = Object.freeze([
  Object.freeze({
    id: "sync-ui",
    name: "Sync & Connection UI",
    version: "1.0.0",
    description:
      "Connection health, synchronization progress, queue counts, and event history.",
  }),
]);
const DEFAULT_INSTALLED_PLUGIN_IDS = Object.freeze(["sync-ui"]);
let _pluginSettingsError = null;
let _syncPluginLoadError = null;

function _readInstalledPluginIds() {
  try {
    const raw = localStorage.getItem(KEY_INSTALLED_PLUGINS);
    _pluginSettingsError = null;
    if (raw === null) return [...DEFAULT_INSTALLED_PLUGIN_IDS];
    const installed = JSON.parse(raw);
    if (!Array.isArray(installed))
      throw new Error("Installed plugin settings must be a list.");
    return [
      ...new Set(
        installed.filter((id) =>
          BUNDLED_PLUGIN_CATALOG.some((plugin) => plugin.id === id),
        ),
      ),
    ];
  } catch (error) {
    _pluginSettingsError = error;
    console.error("[PLUGINS] Unable to read installed plugin settings:", error);
    return [];
  }
}

export function renderBundledPluginManager() {
  const container = document.getElementById("plugin-manager-list");
  if (!container) return;
  container.replaceChildren();
  const installedIds = new Set(_readInstalledPluginIds());

  if (_pluginSettingsError) {
    const error = document.createElement("p");
    error.className = "plugin-manager-error";
    error.setAttribute("role", "alert");
    error.textContent =
      "Saved plugin settings could not be read. Install a bundled plugin to replace them.";
    container.appendChild(error);
  }

  BUNDLED_PLUGIN_CATALOG.forEach((plugin) => {
    const installed = installedIds.has(plugin.id);
    const item = document.createElement("article");
    item.className = "plugin-manager-item";

    const details = document.createElement("div");
    details.className = "plugin-manager-details";
    const title = document.createElement("div");
    title.className = "plugin-manager-title";
    title.textContent = plugin.name;
    const description = document.createElement("p");
    description.className = "plugin-manager-description";
    description.textContent = plugin.description;
    const metadata = document.createElement("div");
    metadata.className = "plugin-manager-meta";
    const version = document.createElement("span");
    version.textContent = "Version " + plugin.version;
    const status = document.createElement("span");
    status.className = "plugin-manager-status";
    if (_syncPluginLoadError && installed) {
      status.classList.add("plugin-manager-status--error");
    } else if (!installed) {
      status.classList.add("plugin-manager-status--missing");
    }
    status.textContent = _syncPluginLoadError && installed
      ? "Failed to load"
      : installed
        ? "Installed"
        : "Not installed";
    metadata.append(version, status);
    details.append(title, description, metadata);

    const action = document.createElement("button");
    action.type = "button";
    action.className =
      "settings-btn " +
      (installed ? "settings-btn--ghost" : "settings-btn--primary");
    action.textContent =
      installed && _syncPluginLoadError
        ? "Retry"
        : installed
          ? "Uninstall"
          : "Install";
    action.setAttribute(
      "aria-label",
      (installed ? "Uninstall " : "Install ") + plugin.name,
    );
    action.addEventListener("click", () => {
      if (installed && _syncPluginLoadError) {
        initializeBundledPlugins();
      } else {
        toggleBundledPlugin(plugin.id);
      }
    });

    item.append(details, action);
    container.appendChild(item);
  });
}

export async function initializeBundledPlugins() {
  renderBundledPluginManager();
  const root = document.getElementById("sync-plugin-root");
  const fallback = document.getElementById("sync-plugin-disabled");
  const message = document.getElementById("sync-plugin-disabled-message");
  const pageRoot = document.getElementById("sync-page-plugin-root");
  const pageFallback = document.getElementById(
    "sync-page-plugin-disabled",
  );
  const pageMessage = document.getElementById(
    "sync-page-plugin-disabled-message",
  );
  if (!root || !fallback || !pageRoot || !pageFallback) return false;

  const installed = _readInstalledPluginIds().includes("sync-ui");
  if (!installed) {
    _syncPluginLoadError = null;
    window.maliMaliSyncUI?.destroy();
    window.maliMaliSyncPageUI?.destroy();
    window.maliMaliSyncUI = null;
    window.maliMaliSyncPageUI = null;
    root.hidden = true;
    fallback.hidden = false;
    pageRoot.hidden = true;
    pageFallback.hidden = false;
    if (message) message.textContent = "The Sync UI plugin is not installed.";
    if (pageMessage)
      pageMessage.textContent =
        "Install the Sync & Connection plugin above to manage sync activity here.";
    renderBundledPluginManager();
    return true;
  }

  try {
    if (!window.maliMaliSyncUI || !window.maliMaliSyncPageUI) {
      const moduleUrl = new URL(
        "Sync_UI_plugin/src/sync-plugin.js",
        location.href,
      );
      const { MaliMaliSyncPlugin } = await import(moduleUrl.href);
      const pluginOptions = {
        title: "Sync & Connection",
        deviceName: navigator.userAgentData?.platform || navigator.platform,
        iconPath: new URL(
          "Sync_UI_plugin/assets/icons/",
          location.href,
        ).href,
        onSyncNow: () => window.runForceSync(),
        onRetry: () => window.syncPushOnly(),
      };
      if (!window.maliMaliSyncUI) {
        window.maliMaliSyncUI = new MaliMaliSyncPlugin({
          ...pluginOptions,
          mountTo: "#sync-plugin-root",
          onClose: () => toggleNotifPanel(),
        }).mount();
      }
      if (!window.maliMaliSyncPageUI) {
        window.maliMaliSyncPageUI = new MaliMaliSyncPlugin({
          ...pluginOptions,
          mountTo: "#sync-page-plugin-root",
          onClose: () => showSettingsTab("general"),
        }).mount();
      }
    }

    _syncPluginLoadError = null;
    root.hidden = false;
    fallback.hidden = true;
    pageRoot.hidden = false;
    pageFallback.hidden = true;
    if (typeof updateSyncDot === "function") await updateSyncDot();
    renderBundledPluginManager();
    return true;
  } catch (error) {
    _syncPluginLoadError = error;
    console.error("[PLUGINS] Unable to load the Sync UI plugin:", error);
    root.hidden = true;
    fallback.hidden = false;
    pageRoot.hidden = true;
    pageFallback.hidden = false;
    if (message)
      message.textContent =
        "The Sync UI plugin could not be loaded: " + error.message;
    if (pageMessage)
      pageMessage.textContent =
        "The Sync UI plugin could not be loaded: " + error.message;
    renderBundledPluginManager();
    toast("Sync UI plugin failed to load: " + error.message, "err");
    return false;
  }
}

async function toggleBundledPlugin(pluginId) {
  const plugin = BUNDLED_PLUGIN_CATALOG.find(
    (entry) => entry.id === pluginId,
  );
  if (!plugin) {
    toast("This plugin is not in the trusted bundled catalog.", "err");
    return;
  }

  const installed = new Set(_readInstalledPluginIds());
  const shouldInstall = !installed.has(plugin.id);
  if (!shouldInstall) {
    const confirmed = await askYesNo(
      "Uninstall " +
        plugin.name +
        " from this device?\n\nYou can reinstall it later from Settings. The app's sync services and data are not removed.",
    );
    if (!confirmed) return;
    installed.delete(plugin.id);
  } else {
    installed.add(plugin.id);
  }

  try {
    localStorage.setItem(
      KEY_INSTALLED_PLUGINS,
      JSON.stringify([...installed]),
    );
    _pluginSettingsError = null;
  } catch (error) {
    console.error("[PLUGINS] Unable to save plugin settings:", error);
    toast("Could not save plugin settings: " + error.message, "err");
    renderBundledPluginManager();
    return;
  }

  const loaded = await initializeBundledPlugins();
  renderBundledPluginManager();
  if (shouldInstall && !loaded) return;
  toast(
    plugin.name + (shouldInstall ? " installed." : " uninstalled."),
    "ok",
  );
}

function openPluginManager() {
  const panel = document.getElementById("notif-panel");
  if (panel && panel.style.display !== "none") toggleNotifPanel();
  showPage("settings");
  showSettingsTab("plugins");
  setTimeout(() => {
    document.getElementById("plugin-manager-card")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, 0);
}

window.initializeBundledPlugins = initializeBundledPlugins;
window.renderBundledPluginManager = renderBundledPluginManager;
window.toggleBundledPlugin = toggleBundledPlugin;
window.openPluginManager = openPluginManager;
