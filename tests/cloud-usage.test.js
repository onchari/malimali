// Syncing must stay cheap: these tests hold the number of cloud reads and
// writes down, and keep the count the app shows honest.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { readModule } = require("./helpers/module-source.js");
const { createFirestore } = require("./sync-bench/mock-firestore.js");

const storage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
};
const usage = (now = { at: Date.parse("2026-12-27T09:00:00Z") }) => {
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now.at])); }
    static now() { return now.at; }
  }
  const context = vm.createContext({ localStorage: storage(), location: { pathname: "/" }, Date: Clock });
  vm.runInContext(readModule("sync/usage.js"), context);
  return context;
};
const change = (type) => ({ type, doc: {} });

test("reads and writes are counted the way Firestore charges for them", async () => {
  const app = usage();
  const cloud = createFirestore();
  const { api } = cloud;
  cloud.load({ items: Array.from({ length: 3 }, (_, i) => ({ id: "i" + i, data: { n: i } })) });
  let deliver;
  const sdk = app.countCloudUse({
    ...api,
    getCountFromServer: async () => ({ data: () => ({ count: 2400 }) }),
    onSnapshot: (_target, _options, next) => ((deliver = next), () => {}),
  });
  await sdk.getDocs(api.collection({}, "items"));
  await sdk.getDocs(api.collection({}, "empty"));
  assert.equal(app.cloudUsageToday().reads, 4); // 3 records, and 1 for an empty answer
  await sdk.getCountFromServer();
  assert.equal(app.cloudUsageToday().reads, 7);

  sdk.onSnapshot({}, {}, () => {});
  const snapshot = (changes, fromCache = false) => ({ metadata: { fromCache }, docChanges: () => changes });
  deliver(snapshot([], true));
  assert.equal(app.cloudUsageToday().reads, 7);
  deliver(snapshot([]));
  deliver(snapshot([]));
  assert.equal(app.cloudUsageToday().reads, 8); // staying connected is free
  deliver(snapshot([change("added"), change("modified"), change("removed")]));
  assert.equal(app.cloudUsageToday().reads, 10);

  await sdk.runTransaction({}, async (transaction) => {
    await transaction.get(api.doc({}, "items", "i1"));
    transaction.set(api.doc({}, "items", "i1"), { n: 9 });
  });
  const batch = sdk.writeBatch({});
  batch.set(api.doc({}, "items", "i4"), {});
  batch.delete(api.doc({}, "items", "i4"));
  await batch.commit();
  const { reads, writes } = app.cloudUsageToday();
  assert.deepEqual([reads, writes], [11, 3]);
});

test("counts start again each day and the daily limit pauses syncing for an hour", () => {
  const now = { at: Date.parse("2026-12-27T20:30:00Z") }; // 23:30 in Nairobi
  const app = usage(now);
  app.noteCloudUse("sent", 5);
  assert.equal(app.cloudUsageToday().sent, 5);
  assert.equal(app.pauseIfOverLimit({ code: "unavailable" }), false);
  assert.equal(app.pauseIfOverLimit({ code: "resource-exhausted" }), true);
  assert.ok(app.cloudLimitUntil() > now.at);
  now.at += 61 * 60 * 1000;
  assert.equal(app.cloudLimitUntil(), 0);
  assert.equal(app.cloudUsageToday().sent, 0);
});

test("the regular check does nothing in the cloud while live updates work", async () => {
  const timers = [];
  const calls = [];
  const state = { live: true, queue: [] };
  const window = {};
  const context = vm.createContext({
    window,
    document: { visibilityState: "visible" },
    navigator: { onLine: true },
    fbReady: true,
    fbDb: {},
    SYNC_PULL_ORDER: [],
    setInterval: (run, every) => timers.push([run, every]),
    clearInterval() {},
    cloudLimitUntil: () => 0,
    dbAll: async () => state.queue,
    isLive: () => state.live,
    markSynced() {},
    getFirebaseEnv: () => "production",
    _settleCursors: async () => {},
    announcePhone: async () => {},
    updateSyncDot() {},
    scheduleSync: () => calls.push("upload"),
    catchUp: async () => calls.push("download"),
    console,
  });
  const source = readModule("sync/triggers.js");
  const part = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
  vm.runInContext("const FALLBACK_LONGEST = 6;" + part("/** Changes on this phone that", "/** Push only"), context);
  context.startSyncTimers();
  const [heartbeat, fallback] = timers.map(([run]) => run);
  for (let i = 0; i < 60; i++) await heartbeat();
  for (let i = 0; i < 12; i++) await fallback();
  assert.deepEqual(calls, []);

  state.queue = [{ status: "pending", nextAttemptAt: Date.now() + 60000 }];
  await heartbeat();
  assert.deepEqual(calls, []); // it is waiting out a failure
  state.queue = [{ status: "pending" }];
  await heartbeat();
  assert.deepEqual(calls, ["upload"]);

  state.live = false;
  for (let i = 0; i < 12; i++) await fallback();
  assert.ok(calls.filter((call) => call === "download").length <= 4, "checks must become less frequent");
});

test("a background upload leaves a detail changed on another phone to the app", () => {
  const source = fs.readFileSync(path.join(__dirname, "../sw.js"), "utf8").replace(/\r\n/g, "\n");
  const context = vm.createContext({});
  for (const name of ["compareBackgroundHlc", "hasUnseenFields"])
    vm.runInContext(new RegExp("function " + name + "\\([\\s\\S]*?\\n}\\n").exec(source)[0], context);
  const at = (wall) => ({ wall, counter: 0, clientId: "" });
  const cloud = (times) => ({
    fields: { fieldTimes: { stringValue: JSON.stringify(times) }, fieldTimesFor: { stringValue: "m" }, _syncMutationId: { stringValue: "m" } },
  });
  const mine = { fieldTimes: JSON.stringify({ base: at(1), name: at(5) }) };
  assert.equal(context.hasUnseenFields(mine, cloud({ base: at(1), sellPrice: at(4) })), true);
  assert.equal(context.hasUnseenFields(mine, cloud({ base: at(1), name: at(3) })), false);
});

test("a sale saved while downloads are being stored is still uploaded", () => {
  // Once, one shared switch kept downloads out of the upload queue. A sale saved
  // while it was on never reached the cloud. Each quiet write must say so itself.
  const { readModules } = require("./helpers/module-source.js");
  assert.doesNotMatch(readModules(), /syncWriteContext/i);
  assert.match(readModule("db/commit.js"), /const syncable = _appDbReady && _syncOutboxEnabled\(\);/);
  for (const [file, name] of [["records", "quiet"], ["sales", "quiet"], ["customers", "quiet"], ["finance", "quiet"]])
    assert.doesNotMatch(readModules(file), new RegExp("\\b" + name + "(Put|Add|Delete)\\("), file);
});
