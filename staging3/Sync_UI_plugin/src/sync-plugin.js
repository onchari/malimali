/**
 * MaliMali Sync UI Plugin
 * Framework-free UI adapter for an existing local-first sync engine.
 *
 * This plugin DOES NOT implement Firebase or IndexedDB synchronization.
 * It displays actual state reported by the host application's sync service.
 */
const DEFAULTS = {
  mountTo: "#sync-plugin-root",
  title: "Sync & Connection",
  deviceName: "This device",
  showDetails: true,
  showEvents: true,
  iconPath: "./assets/icons/",
  maxVisibleEvents: 8,
  onSyncNow: null,
  onRetry: null,
  onClose: null,
  onClearLogs: null
};

const OPERATION_LABELS = {
  idle: ["Ready to synchronize", "Waiting for pending changes.", "connected"],
  preparing: ["Preparing synchronization", "Preparing the local change queue.", "preparing-queue"],
  checking: ["Checking connection", "Checking network and service availability.", "checking-connection"],
  authenticating: ["Authenticating", "Checking access to the synchronization service.", "authenticating"],
  downloading: ["Downloading data", "Receiving records from the server.", "downloading"],
  uploading: ["Uploading data", "Sending local changes to the server.", "uploading"],
  processing: ["Processing records", "Applying records to the local database.", "processing"],
  validating: ["Validating records", "Checking data before synchronization.", "validating"],
  verifying: ["Verifying synchronization", "Confirming synchronized data.", "verified"],
  retrying: ["Retrying synchronization", "Retrying a recoverable operation.", "retrying"],
  paused: ["Synchronization paused", "Synchronization is temporarily paused.", "paused"],
  completed: ["Synchronization completed", "All requested synchronization work is complete.", "completed"],
  failed: ["Synchronization failed", "One or more operations could not be completed.", "sync-error"],
  conflict: ["Data conflict detected", "A record needs conflict resolution.", "conflict"],
  blocked: ["Operation blocked", "A dependency must complete before this operation can continue.", "blocked"]
};

const CONNECTION = {
  connected: ["Connected to Firebase", "Internet and service are available.", "Online", "connected"],
  connecting: ["Checking Firebase connection", "Waiting for a response from Firebase.", "Checking", "checking-connection"],
  offline: ["Not connected", "No internet connection. Local operations remain available.", "Offline", "not-connected"],
  error: ["Connection error", "The service could not be reached or rejected the request.", "Error", "sync-error"],
  disabled: ["Cloud sync disabled", "Development data stays on this device.", "Local only", "paused"]
};

function safeText(value, fallback = "") {
  return value === undefined || value === null ? fallback : String(value);
}

export class MaliMaliSyncPlugin {
  constructor(options = {}) {
    this.options = { ...DEFAULTS, ...options };
    this.state = {
      network: "checking",
      connection: "connecting",
      operation: "idle",
      connectionMessage: "",
      percent: 0,
      processed: 0,
      total: 0,
      stage: "Idle",
      message: "",
      startedAt: null,
      lastSync: null,
      pendingUploads: 0,
      pendingDownloads: 0,
      successful: 0,
      failed: 0,
      events: [],
      deviceName: this.options.deviceName
    };
    this.root = null;
    this._boundHostState = (event) => this._handleHostState(event);
  }

  mount(target = this.options.mountTo) {
    const host = typeof target === "string" ? document.querySelector(target) : target;
    if (!host) throw new Error(`MaliMaliSyncPlugin: mount target not found: ${target}`);
    this.unmount();
    this.root = document.createElement("section");
    this.root.className = "mm-sync-plugin";
    this.root.innerHTML = this._template();
    host.appendChild(this.root);
    this._cache();
    this._bind();
    document.addEventListener("malimali:sync-state", this._boundHostState);
    const heading = this.root.querySelector(".mm-sync-heading h2");
    if (heading) heading.textContent = this.options.title;
    this._render();
    this._renderEvents();
    return this;
  }

  unmount() {
    document.removeEventListener("malimali:sync-state", this._boundHostState);
    if (this.root?.parentNode) this.root.parentNode.removeChild(this.root);
    this.root = null;
    this.el = null;
  }

  destroy() { this.unmount(); }

  setConnection(connection, details = {}) {
    if (!CONNECTION[connection]) throw new Error(`Unknown connection state: ${connection}`);
    const changed = this.state.connection !== connection;
    this.state.connection = connection;
    if (details.message !== undefined) this.state.connectionMessage = details.message;
    else if (changed) this.state.connectionMessage = "";
    if (changed || details.eventMessage) {
      if (connection === "offline") this.addEvent(details.eventMessage || "Network unavailable. Local changes remain queued.", "offline");
      else if (connection === "error") this.addEvent(details.eventMessage || "Could not connect to the sync service.", "error");
      else if (connection === "disabled") this.addEvent(details.eventMessage || "Cloud sync is disabled for this environment.", "warning");
      else if (connection === "connecting") this.addEvent(details.eventMessage || "Checking the sync service connection.", "info");
      else this.addEvent(details.eventMessage || "Connection to the sync service is available.", "success");
    }
    this._render();
    return this;
  }

  setOperation(operation, details = {}) {
    if (!OPERATION_LABELS[operation]) throw new Error(`Unknown operation state: ${operation}`);
    Object.assign(this.state, details, { operation });
    if (details.message !== undefined) this.state.message = details.message;
    if (details.stage !== undefined) this.state.stage = details.stage;
    if (operation === "idle") this.state.startedAt = null;
    if (["preparing", "checking", "authenticating", "downloading", "uploading", "processing", "validating", "verifying"].includes(operation) && !this.state.startedAt) {
      this.state.startedAt = this._time();
    }
    if (operation === "failed") {
      this.state.failed = Math.max(1, this.state.failed);
    }
    if (operation === "completed") {
      this.state.percent = this.state.total > 0 ? 100 : 0;
      this.state.processed = this.state.total > 0 ? this.state.total : 0;
      this.state.lastSync = this._dateTime();
      this.state.message = details.message || "Synchronization completed successfully.";
    }
    const eventType = ({
      downloading: "download", uploading: "upload", completed: "success",
      failed: "error", retrying: "retry", paused: "warning",
      conflict: "error", blocked: "warning", verifying: "verified"
    })[operation] || "info";
    this.addEvent(details.eventMessage || OPERATION_LABELS[operation][1], eventType);
    this._render();
    return this;
  }

  updateProgress({ percent, processed, total, stage, message } = {}) {
    if (percent !== undefined) this.state.percent = Math.max(0, Math.min(100, Number(percent) || 0));
    if (processed !== undefined) this.state.processed = Math.max(0, Number(processed) || 0);
    if (total !== undefined) this.state.total = Math.max(0, Number(total) || 0);
    if (stage !== undefined) this.state.stage = stage;
    if (message !== undefined) this.state.message = message;
    this._render();
    return this;
  }

  updateCounts(counts = {}) {
    ["pendingUploads", "pendingDownloads", "successful", "failed"].forEach(key => {
      if (counts[key] !== undefined) this.state[key] = Math.max(0, Number(counts[key]) || 0);
    });
    this._render();
    return this;
  }

  addEvent(message, type = "info", timestamp = this._time()) {
    const iconMap = {
      success: "completed", download: "downloading", upload: "uploading",
      error: "sync-error", warning: "pending", retry: "retrying",
      offline: "not-connected", verified: "verified", info: "processing"
    };
    this.state.events.unshift({
      message: safeText(message),
      type,
      timestamp,
      icon: iconMap[type] || "processing"
    });
    this.state.events = this.state.events.slice(0, 200);
    this._renderEvents();
    return this;
  }

  clearEvents() {
    this.state.events = [];
    this._renderEvents();
    if (typeof this.options.onClearLogs === "function") this.options.onClearLogs();
    return this;
  }

  getState() {
    return { ...this.state, events: this.state.events.map(event => ({ ...event })) };
  }

  _handleHostState(event) {
    const detail = event.detail || {};
    if (detail.network) this.state.network = detail.network;
    if (detail.lastSync) this.state.lastSync = detail.lastSync;
    if (detail.connection) {
      this.setConnection(detail.connection, {
        message: detail.connectionMessage,
        eventMessage: detail.connectionEvent
      });
    }
    if (detail.operation && detail.operation !== this.state.operation) {
      this.setOperation(detail.operation, {
        stage: detail.stage,
        message: detail.message,
        eventMessage: detail.eventMessage
      });
    } else if (detail.message !== undefined) {
      this.state.message = detail.message;
      this._render();
    }
    if (detail.progress) this.updateProgress(detail.progress);
    if (detail.counts) this.updateCounts(detail.counts);
  }

  _time() {
    return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date());
  }
  _dateTime() {
    return new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());
  }
  _icon(name) { return `${this.options.iconPath}${name}.svg`; }

  _template() {
    const title = safeText(this.options.title, DEFAULTS.title);
    return `
      <div class="mm-sync-card">
        <header class="mm-sync-header">
          <div class="mm-sync-brand"><img src="${this._icon("connected")}" alt=""></div>
          <div class="mm-sync-heading"><h2>${title}</h2><p>Device synchronization status</p></div>
          <div class="mm-sync-actions">
            <button type="button" class="mm-btn mm-btn-header" data-action="clear">Clear logs</button>
            <button type="button" class="mm-icon-btn" data-action="close" aria-label="Close sync panel">×</button>
          </div>
        </header>
        <div class="mm-sync-status-bar" role="status" aria-live="polite">
          <span class="mm-sync-status-indicator" aria-hidden="true"></span>
          <span class="mm-sync-network-pill" data-el="networkPill"></span>
          <div class="mm-sync-status-copy">
            <strong data-el="statusBarTitle"></strong>
            <span data-el="statusBarMessage"></span>
          </div>
          <span class="mm-sync-status-queue" data-el="statusBarQueue"></span>
        </div>
        <div class="mm-sync-content">
          <div class="mm-connection" aria-live="polite">
            <img data-el="connectionIcon" alt="">
            <div class="mm-connection-copy"><strong data-el="connectionTitle"></strong><span data-el="connectionMessage"></span><small data-el="lastSync"></small></div>
            <span class="mm-pill" data-el="connectionPill"></span>
          </div>
          <div class="mm-status-grid" aria-label="Sync status types">
            ${this._statusCard("connected", "Connected", "Ready to sync")}
            ${this._statusCard("downloading", "Downloading", "Receiving data")}
            ${this._statusCard("uploading", "Uploading", "Sending data")}
            ${this._statusCard("not-connected", "Not connected", "No internet", "offline")}
            ${this._statusCard("sync-error", "Sync error", "Action required", "error")}
              ${this._statusCard("paused", "Local only", "Cloud sync disabled", "disabled")}
          </div>
          <div class="mm-progress-card">
            <div class="mm-progress-ring" data-el="ring"><span data-el="percent">0%</span></div>
            <div class="mm-progress-main">
              <div class="mm-progress-top"><div><h3 data-el="progressTitle">Ready to synchronize</h3><p data-el="progressMessage"></p></div><span class="mm-started" data-el="started"></span></div>
              <div class="mm-track"><span data-el="bar"></span></div>
              <div class="mm-progress-meta"><span data-el="count"></span><span data-el="stage"></span></div>
            </div>
          </div>
          <div class="mm-lower">
            ${this.options.showEvents ? `<section class="mm-events"><div class="mm-section-head"><h3>Sync Events</h3><button class="mm-btn mm-btn-outline" data-action="logs">View logs</button></div><div class="mm-event-list" data-el="events"></div></section>` : ""}
            ${this.options.showDetails ? `<aside class="mm-details"><h3>Sync details</h3><dl>
              <div><dt>Device</dt><dd data-el="device"></dd></div>
              <div><dt>Pending uploads</dt><dd data-el="uploads"></dd></div>
              <div><dt>Pending downloads</dt><dd data-el="downloads"></dd></div>
              <div><dt>Successful</dt><dd class="mm-good" data-el="success"></dd></div>
              <div><dt>Failed</dt><dd class="mm-bad" data-el="failed"></dd></div>
            </dl><div class="mm-detail-actions"><button class="mm-btn mm-btn-primary" data-action="sync">Sync now</button><button class="mm-btn mm-btn-secondary" data-action="retry">Retry failed</button></div><p>Local changes remain available while offline.</p></aside>` : ""}
          </div>
        </div>
        <footer class="mm-sync-footer"><span data-el="footer">Monitoring connection</span><span data-el="updated"></span></footer>
      </div>
      <dialog class="mm-log-dialog"><div class="mm-dialog-head"><h3>Synchronization logs</h3><button type="button" class="mm-icon-btn" data-action="close-dialog">×</button></div><div class="mm-dialog-events" data-el="allEvents"></div></dialog>`;
  }

  _statusCard(iconName, title, subtitle, key = iconName) {
    return `<article class="mm-status-card" data-status="${key}"><img src="${this._icon(iconName)}" alt=""><strong>${title}</strong><span>${subtitle}</span></article>`;
  }

  _cache() {
    this.el = {};
    this.root.querySelectorAll("[data-el]").forEach(node => { this.el[node.dataset.el] = node; });
  }

  _bind() {
    this.root.addEventListener("click", event => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const action = button.dataset.action;
      if (action === "clear") this.clearEvents();
      if (action === "sync" && typeof this.options.onSyncNow === "function") this.options.onSyncNow(this);
      if (action === "retry" && typeof this.options.onRetry === "function") this.options.onRetry(this);
      if (action === "close") {
        if (typeof this.options.onClose === "function") this.options.onClose(this);
        else this.unmount();
      }
      if (action === "logs") this.root.querySelector(".mm-log-dialog")?.showModal();
      if (action === "close-dialog") this.root.querySelector(".mm-log-dialog")?.close();
    });
  }

  _render() {
    if (!this.root || !this.el) return;
    const s = this.state;
    const c = CONNECTION[s.connection] || CONNECTION.error;
    const op = OPERATION_LABELS[s.operation] || OPERATION_LABELS.idle;
    const activeOperations = [
      "preparing",
      "checking",
      "authenticating",
      "downloading",
      "uploading",
      "processing",
      "validating",
      "verifying",
      "retrying",
    ];
    const statusTitle =
      s.network === "offline"
        ? "Working locally"
        : s.connection === "disabled"
        ? "Local only"
        : s.connection === "offline"
          ? "Offline"
          : s.connection === "error" || s.operation === "failed"
            ? "Sync needs attention"
            : s.operation === "completed"
              ? "Synced"
              : activeOperations.includes(s.operation)
                ? op[0]
                : s.connection === "connecting"
                  ? "Checking connection"
                  : "Connected";
    this.el.statusBarTitle.textContent = statusTitle;
    this.el.networkPill.textContent =
      s.network === "offline"
        ? "Offline"
        : s.network === "online"
          ? "Online"
          : "Checking";
    this.el.statusBarMessage.textContent =
      s.connectionMessage || s.message || c[1];
    const pendingCount = s.pendingUploads + s.pendingDownloads;
    this.el.statusBarQueue.textContent = pendingCount
      ? `${pendingCount} pending`
      : "Queue clear";
    this.el.connectionIcon.src = this._icon(c[3]);
    this.el.connectionTitle.textContent = c[0];
    this.el.connectionMessage.textContent = s.connectionMessage || c[1];
    this.el.connectionPill.textContent = c[2];
    this.el.lastSync.textContent = s.lastSync ? `Last successful sync: ${s.lastSync}` : "Last successful sync: Not yet synced";
    this.el.progressTitle.textContent = op[0];
    this.el.progressMessage.textContent = s.message || op[1];
    const hasProgress =
      Number(s.total) > 0 &&
      activeOperations.includes(s.operation) &&
      s.network !== "offline" &&
      !["offline", "disabled", "error"].includes(s.connection);
    const pct = Math.max(0, Math.min(100, Number(s.percent) || 0));
    this.el.percent.textContent = hasProgress ? `${pct}%` : "—";
    this.el.ring.classList.toggle("mm-progress-unknown", !hasProgress);
    this.el.ring.style.setProperty("--mm-progress", pct);
    this.el.bar.style.width = hasProgress ? `${pct}%` : "0%";
    this.el.count.textContent = hasProgress
      ? `${s.processed} of ${s.total} items processed`
      : "Progress available when totals are known";
    this.el.stage.textContent = s.stage || s.operation;
    this.el.started.textContent = s.startedAt ? `Started: ${s.startedAt}` : "Not started";
    if (this.el.device) this.el.device.textContent = s.deviceName;
    if (this.el.uploads) this.el.uploads.textContent = s.pendingUploads;
    if (this.el.downloads) this.el.downloads.textContent = s.pendingDownloads;
    if (this.el.success) this.el.success.textContent = s.successful;
    if (this.el.failed) this.el.failed.textContent = s.failed;
    if (this.el.footer) this.el.footer.textContent = c[2] === "Online" ? "Connected and ready" : c[2] === "Offline" ? "Working offline" : c[2] === "Local only" ? "Cloud sync is disabled for this environment" : c[2] === "Checking" ? "Checking Firebase connection" : "Sync needs attention";
    if (this.el.updated) this.el.updated.textContent = `Updated ${this._time()}`;
    this.root.dataset.connection = s.connection;
    this.root.dataset.operation = s.operation;
    this.root.dataset.network = s.network;
    this.root.querySelectorAll(".mm-status-card").forEach(card => card.classList.toggle("mm-active",
      card.dataset.status === (s.operation === "failed" || s.connection === "error" ? "error" : s.connection === "disabled" ? "disabled" : s.connection === "offline" ? "offline" :
        ["downloading", "uploading"].includes(s.operation) ? s.operation : "connected")));
    const syncButton = this.root.querySelector('[data-action="sync"]');
    const retryButton = this.root.querySelector('[data-action="retry"]');
    if (syncButton) syncButton.disabled = ["offline", "disabled"].includes(s.connection) || ["downloading","uploading","processing","validating","verifying","retrying"].includes(s.operation);
    if (retryButton) retryButton.disabled = !s.failed || ["offline", "disabled"].includes(s.connection);
  }

  _renderEvents() {
    if (!this.root) return;
    const makeRows = (events, target) => {
      if (!target) return;
      target.replaceChildren();
      if (!events.length) {
        const empty = document.createElement("p");
        empty.className = "mm-empty";
        empty.textContent = "No sync events yet. Synchronization activity will appear here.";
        target.appendChild(empty);
        return;
      }
      events.forEach(event => {
        const row = document.createElement("div"); row.className = "mm-event-row";
        const img = document.createElement("img"); img.src = this._icon(event.icon); img.alt = "";
        const time = document.createElement("time"); time.textContent = event.timestamp;
        const message = document.createElement("span"); message.textContent = event.message;
        row.append(img, time, message); target.appendChild(row);
      });
    };
    makeRows(this.state.events.slice(0, this.options.maxVisibleEvents), this.el.events);
    makeRows(this.state.events, this.el.allEvents);
  }
}
