const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appSource = fs.readFileSync(
  path.resolve(__dirname, "..", "app.js"),
  "utf8",
);

function extractFunction(source, name) {
  const match = new RegExp(`function\\s+${name}\\s*\\(`).exec(source);
  assert.ok(match, `Expected function ${name} to exist`);
  const openingBrace = source.indexOf("{", source.indexOf(") {", match.index));
  assert.notEqual(openingBrace, -1);
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = openingBrace; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}" && --depth === 0) {
      return source.slice(match.index, index + 1);
    }
  }
  throw new Error(`Could not find the end of ${name}`);
}

function element() {
  return {
    hidden: false,
    dataset: {},
    style: {},
    attributes: {},
    textContent: "",
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
  };
}

function createGlobalStatusContext(state) {
  const ids = [
    "sync-status-bar",
    "sync-status-network",
    "sync-status-title",
    "sync-status-detail",
    "sync-status-icon",
    "sync-status-progress",
    "sync-status-operation",
    "sync-status-percent",
    "sync-status-progress-track",
    "sync-status-progress-fill",
    "sync-status-pending",
    "sync-status-last",
  ];
  const nodes = Object.fromEntries(ids.map((id) => [id, element()]));
  const context = vm.createContext({
    _globalSyncBarState: state,
    _relativeSyncTime: () => "just now",
    document: { getElementById: (id) => nodes[id] || null },
  });
  vm.runInContext(
    extractFunction(appSource, "_renderGlobalSyncStatus"),
    context,
  );
  return { context, nodes };
}

test("global progress stays visible across phases and matches the reported percent", () => {
  const { context, nodes } = createGlobalStatusContext({
    network: "online",
    connection: "connected",
    operation: "uploading",
    progress: { percent: 42, processed: 21, total: 50, stage: "Upload" },
    counts: { pendingUploads: 29, pendingDownloads: 0, failed: 0 },
    lastSuccessfulSync: 0,
  });

  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);
  assert.equal(nodes["sync-status-progress-fill"].style.width, "42%");
  assert.equal(nodes["sync-status-percent"].textContent, "42%");
  assert.equal(
    nodes["sync-status-progress-track"].attributes["aria-valuenow"],
    "42",
  );

  context._globalSyncBarState.operation = "completed";
  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);

  context._globalSyncBarState.operation = "downloading";
  context._globalSyncBarState.progress = {
    percent: 0,
    processed: 0,
    total: 15,
    stage: "Download",
  };
  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);
  assert.equal(nodes["sync-status-progress-fill"].style.width, "0%");
  assert.equal(nodes["sync-status-percent"].textContent, "0%");
});

test("preparing progress uses an indeterminate bar until totals are known", () => {
  const { context, nodes } = createGlobalStatusContext({
    network: "online",
    connection: "connected",
    operation: "preparing",
    progress: { processed: 0, total: 0, stage: "Preparing" },
    counts: { pendingUploads: 0, pendingDownloads: 0, failed: 0 },
    lastSuccessfulSync: 0,
  });

  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);
  assert.equal(
    nodes["sync-status-progress-track"].dataset.indeterminate,
    "true",
  );
});

test("starting a new phase cancels the delayed progress clear", () => {
  const track = element();
  const progress = element();
  progress.querySelector = () => track;
  const nodes = {
    "sync-progress": progress,
    "sync-progress-fill": element(),
    "sync-progress-label": element(),
    "sync-progress-count": element(),
    "sync-progress-percent": element(),
  };
  let clearedTimer = null;
  const context = vm.createContext({
    _syncProgressClearTimer: 17,
    _syncState: { phase: "push" },
    _broadcastSyncStatus() {},
    _publishSyncPluginState() {},
    clearTimeout(timer) {
      clearedTimer = timer;
    },
    document: { getElementById: (id) => nodes[id] || null },
  });
  vm.runInContext(extractFunction(appSource, "_setSyncProgress"), context);

  context._setSyncProgress("pull", 1, 4);

  assert.equal(clearedTimer, 17);
  assert.equal(context._syncProgressClearTimer, null);
  assert.equal(nodes["sync-progress-fill"].style.width, "25%");
});

test("pull resume checkpoints and collection cursors are implemented in every environment", () => {
  for (const [name, source] of [
    ["production", appSource],
    [
      "staging",
      fs.readFileSync(path.resolve(__dirname, "..", "staging", "app.js"), "utf8"),
    ],
  ]) {
    assert.match(source, /function _syncResumeKey/, name);
    assert.match(source, /function _syncPullCheckpointKey/, name);
    assert.match(source, /checkpointPrefix/, name);
    assert.match(source, /collectionCursor|cursorKey.*value|maxCursor/, name);
  }
});

test("interrupted sync reconciliation, realtime locking, and atomic acknowledgement are present", () => {
  for (const [name, source] of [
    ["production", appSource],
    [
      "staging",
      fs.readFileSync(path.resolve(__dirname, "..", "staging", "app.js"), "utf8"),
    ],
  ]) {
    assert.match(source, /async function _reconcileInterruptedSync/, name);
    assert.match(source, /resetProcessing/, name);
    assert.match(source, /await _reconcileInterruptedSync\(\)/, name);
    assert.match(source, /await _withSyncLock\(async \(\) =>/, name);
  }

  const swSource = fs.readFileSync(
    path.resolve(__dirname, "..", "sw.js"),
    "utf8",
  );
  assert.match(swSource, /function renewBackgroundSyncLease/);
  assert.match(swSource, /function completeBackgroundSyncEntry/);
  assert.match(swSource, /compareBackgroundHlc/);
  assert.match(swSource, /staleBefore/);
  assert.match(swSource, /leaseRenewTimer/);
});
