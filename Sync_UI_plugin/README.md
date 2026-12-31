# MaliMali Sync UI Plugin

Reusable, framework-free UI plugin for the MaliMali POS PWA.

## What it is
A mountable JavaScript module that renders the Sync & Connection panel, status icon
cards, progress, counters, event history and action buttons. CSS is scoped under
`.mm-sync-plugin` to avoid styling the rest of your POS.

## What it is not
It does not implement Firebase Auth, Firestore/Realtime Database, IndexedDB, queue
management, conflict resolution, retry scheduling or data transfer. Keep those in
your existing sync service and report their real states to this plugin.

## Install in MaliMali
This folder is the first trusted, bundled plugin in the app. It is listed in the
Settings → Plugins manager and is installed by default. The manager stores its
enabled plugin IDs in localStorage; it never downloads or evaluates user-provided
or remote code. Uninstalling this UI does not remove sync services or business data.

The app loads `src/sync-plugin.css`, imports `src/sync-plugin.js` after its main
scripts, and mounts a quick taskbar plus a full work view in Settings → Sync &
Plugins. The Sync icon opens the quick taskbar directly for every user role;
the full work view remains in Settings. The always-on Firebase engine lives
separately in `js/sync/`; this UI plugin can be disabled without disabling
synchronization. Both views share the same live host events and existing sync
actions; the plugin also renders a persistent status strip with connection and
queue state. The app-wide status bar separates browser network state from
Firebase connection state, shows progress only when a total is known, and opens
the quick taskbar when selected. The plugin's callbacks call the existing
`runForceSync()` and
`syncPushOnly()` functions. The core engine remains the only owner of Firebase,
IndexedDB sync orchestration, retries, and data transfer.

## Example (ES modules)
```html
<link rel="stylesheet" href="./Sync_UI_plugin/src/sync-plugin.css">
<div id="sync-plugin-root"></div>
```

In your application module, import and initialize the plugin:

```js
import { MaliMaliSyncPlugin } from "./src/sync-plugin.js";

const syncUI = new MaliMaliSyncPlugin({
  mountTo: "#sync-plugin-root",
  iconPath: "./Sync_UI_plugin/assets/icons/",
  onSyncNow: () => syncService.syncNow(),
  onRetry: () => syncService.retryFailed(),
  onClose: () => closeSyncDrawer()
}).mount();

// In your actual sync service callbacks:
syncUI.setConnection("connected"); // connected | connecting | offline | error | disabled
syncUI.setOperation("uploading", {
  stage: "Push changes",
  total: 15,
  processed: 8,
  message: "Uploading sales and inventory..."
});
syncUI.updateProgress({ percent: 53, processed: 8, total: 15 });
syncUI.updateCounts({
  pendingUploads: 7,
  pendingDownloads: 0,
  successful: 8,
  failed: 0
});
syncUI.setOperation("completed", {
  eventMessage: "Synchronization completed successfully."
});

// On app teardown:
syncUI.destroy();
```

## API
- `mount(target?)`
- `unmount()` / `destroy()`
- `setConnection("connected" | "connecting" | "offline" | "error" | "disabled", details?)`
- `setOperation(operation, details?)`
- `updateProgress({ percent, processed, total, stage, message })`
- `updateCounts({ pendingUploads, pendingDownloads, successful, failed })`
- `addEvent(message, type?, timestamp?)`
- `clearEvents()`
- `getState()`

Operations: `idle`, `preparing`, `checking`, `authenticating`, `downloading`,
`uploading`, `processing`, `validating`, `verifying`, `retrying`, `paused`,
`completed`, `failed`, `conflict`, `blocked`.

Events:
- `onSyncNow(plugin)` — invoke your existing sync service.
- `onRetry(plugin)` — retry failed operations through your existing queue.
- `onClose(plugin)` — close/hide your drawer or modal.
- `onClearLogs()` — optional callback. Clearing the UI event list must not delete sync queue data.

The host app reports real state through the `malimali:sync-state` document event:
`{ connection, connectionMessage, operation, message, progress, counts }`.
Progress and counts are only forwarded from the existing sync engine. Browser
`online` events do not mark Firebase as connected.

## Important
- Browser `online`/`offline` events are only hints about network connectivity. They do not
  prove Firebase is reachable. Update Firebase connection state from your real service.
- Only pass real progress values from your sync engine. Do not simulate completion.
- Keep local-first IndexedDB writes, idempotency, queue locking, retry/backoff and
  dependency handling in your current sync implementation.
- Do not put secrets, access tokens, or sensitive customer data into event messages.
