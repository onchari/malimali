import { MaliMaliSyncPlugin } from "./src/sync-plugin.js";

const syncUI = new MaliMaliSyncPlugin({
  mountTo: "#sync-plugin-root",
  iconPath: "./Sync_UI_plugin/assets/icons/",
  onSyncNow: () => window.runForceSync?.(),
  onRetry: () => window.syncPushOnly?.(),
  onClose: () => syncUI.unmount()
}).mount();

window.maliMaliSyncUI = syncUI;
