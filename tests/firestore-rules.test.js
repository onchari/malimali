// What the cloud lets in, for the owner's phone, a staff phone and strangers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { readRules } = require("./helpers/rules.js");

const root = path.join(__dirname, "..");
const file = fs.readFileSync(path.join(root, "firestore.rules"), "utf8");
const OWNER = "owner@shop.test";
const STAFF = "staff@shop.test";
const filled = (owner, staff, prefix = "") => readRules(file.replace("return '';", `return '${prefix}';`).replace("'CHANGE-ME-OWNER@example.com'", `'${owner}'`).replace("'CHANGE-ME-STAFF@example.com'", `'${staff}'`));
const allowed = filled(OWNER, STAFF);
const inStaging = filled(OWNER, STAFF, "stage_");

const NOW = 5000;
const stamp = { _serverSyncAt: NOW, _syncClient: "phone-1", _hlc: { wall: 1, counter: 0, clientId: "phone-1" } };
const write = (email, collection, id, after, before = null) =>
  allowed({ email, collection, id, before, after: { ...stamp, fbId: id, ...after }, action: before ? "update" : "create", time: NOW });
const setting = (value) => ({ json: JSON.stringify(value) });
const pin = (hash) => ({ salt: "ab", rounds: 200000, hash, at: "2026-12-30" });

test("strangers get nothing, whoever they say they are", () => {
  for (const who of [{}, { email: "thief@shop.test" }, { email: OWNER, provider: "anonymous" }, { email: OWNER, provider: "google.com" }])
    for (const action of ["read", "create", "update", "delete"])
      assert.equal(allowed({ ...who, action, collection: "sales", before: {}, after: stamp, time: NOW }), false, JSON.stringify([who, action]));
});

test("before the emails are filled in, nobody gets in", () => {
  const empty = readRules(file);
  for (const email of [OWNER, STAFF, "change-me-owner@example.com"]) assert.equal(empty({ email, action: "read", collection: "sales" }), false);
});

test("the rules name every collection that the app syncs, and no other", () => {
  const code = fs.readFileSync(path.join(root, "js/sync/state.js"), "utf8") + fs.readFileSync(path.join(root, "js/core/config.js"), "utf8") + fs.readFileSync(path.join(root, "js/db/schema.js"), "utf8");
  const listed = /_SYNCABLE_STORES[^=]*= (?:Object\.freeze\()?(\[[^\]]+\])/.exec(code);
  assert.ok(listed, "_SYNCABLE_STORES was not found");
  const stores = [...listed[1].matchAll(/"(\w+)"/g)].map(([, name]) => name);
  assert.equal(stores.length, 11);
  for (const email of [OWNER, STAFF])
    for (const store of stores) {
      assert.equal(allowed({ email, action: "read", collection: store }), true, store);
      assert.equal(write(email, store, "x", { name: "Tea" }), true, store);
      assert.equal(allowed({ email, action: "read", collection: "stage_" + store }), false, "Staging in the live project");
      assert.equal(inStaging({ email, action: "read", collection: "stage_" + store }), true, "Staging in its own project");
      assert.equal(inStaging({ email, action: "read", collection: store }), false, "the live app in the Staging project");
    }
  for (const name of ["dev_sales", "users", "stage_", "Sales", "sales2", "xsales"]) assert.equal(allowed({ email: OWNER, action: "read", collection: name }), false, name);
});

test("a record needs the server's time and the phone's stamp", () => {
  const save = (after) => allowed({ email: OWNER, action: "create", collection: "items", after, time: NOW });
  assert.equal(save(stamp), true);
  assert.equal(save({ ...stamp, _syncDeleted: true }), true);
  for (const bad of [{ _serverSyncAt: NOW - 1 }, { _syncClient: 5 }, { _hlc: {} }, { _hlc: { wall: "1" } }, { _syncDeleted: "yes" }]) assert.equal(save({ ...stamp, ...bad }), false, JSON.stringify(bad));
  for (const field of Object.keys(stamp)) {
    const { [field]: _left, ...rest } = stamp;
    assert.equal(save(rest), false, field);
  }
});

test("only the owner's phone removes records for good; staff phones mark them as deleted", () => {
  assert.equal(allowed({ email: OWNER, action: "delete", collection: "sales", before: {} }), true);
  assert.equal(allowed({ email: STAFF, action: "delete", collection: "sales", before: {} }), false);
  assert.equal(write(STAFF, "sales", "s1", { _syncDeleted: true }, { revenue: 5 }), true);
});

test("staff phones cannot change staff, permissions, limits or business details", () => {
  for (const id of ["set_permissions", "set_business", "set_rec:staff:asha", "set_rec:limits:discount", "set_rec:limits:money", "set_rec:limits:lock"])
    for (const collection of ["app_settings"]) {
      const before = { ...stamp, ...setting({ clerk: ["sell"] }) };
      assert.equal(write(STAFF, collection, id, setting({ clerk: ["money"] }), before), false, id);
      assert.equal(write(STAFF, collection, id, { _syncDeleted: true }, before), false, id + " deleted");
      assert.equal(write(STAFF, collection, id, setting({ clerk: ["sell"] })), false, id + " new");
      assert.equal(write(STAFF, collection, id, setting({ clerk: ["sell"] }), before), true, id + " sent again");
      assert.equal(write(OWNER, collection, id, setting({ clerk: ["money"] }), before), true, id + " by the owner");
    }
  for (const id of ["set_units", "set_photo:itm_1", "set_rec:held:1", "set_rec:purchase:1", "set_rec:staffroom:1"]) assert.equal(write(STAFF, "app_settings", id, setting([1])), true, id);
});

test("a staff phone changes staff PINs, but never the super user's", () => {
  const save = (email, before, after) => write(email, "app_settings", "set_pins", after && setting(after), before && { ...stamp, ...setting(before) });
  const pins = { onchari: pin("aa"), vanice: pin("bb") };
  assert.equal(save(STAFF, pins, { ...pins, vanice: pin("cc") }), true);
  assert.equal(save(STAFF, pins, { ...pins, trevor: pin("dd") }), true);
  assert.equal(save(STAFF, pins, { trevor: pin("dd"), vanice: pin("bb"), onchari: pin("aa") }), true, "another order");
  assert.equal(save(STAFF, pins, { ...pins, onchari: pin("ee") }), false);
  assert.equal(save(STAFF, pins, { vanice: pin("bb") }), false, "left out");
  assert.equal(save(STAFF, pins, null), false, "deleted");
  assert.equal(save(STAFF, null, { vanice: pin("bb") }), true, "first PIN of the shop");
  assert.equal(save(STAFF, null, pins), false, "first PIN of the super user");
  assert.equal(save(STAFF, { vanice: pin("bb") }, pins), false);
  assert.equal(save(OWNER, pins, { ...pins, onchari: pin("ee") }), true);
});

test("the super user's PIN cannot be hidden from the check", () => {
  const before = setting({ onchari: pin("aa") });
  const old = before.json.slice(1, -1);
  const mine = JSON.stringify(pin("ee"));
  const save = (json, more) => write(STAFF, "app_settings", "set_pins", { json, ...more }, { ...stamp, ...before });
  assert.equal(save(`{${old}}`), true);
  for (const json of [`{${old},"onchari":${mine}}`, `{${old},"onchari" :${mine}}`, `{${old},"\\u006fnchari":${mine}}`, `{${old},\n"onchari"\t:${mine}}`]) {
    assert.equal(JSON.parse(json).onchari.hash, "ee", "the app would read the new PIN");
    assert.equal(save(json), false, json);
  }
  assert.equal(save(`{${old}}`, { fbId: "set_permissions" }), false);
  assert.equal(write(STAFF, "app_settings", "set_other", { ...setting({}), fbId: "set_pins" }), false);
});

test("with one account for all phones, every phone is the owner's", () => {
  const one = filled(OWNER, OWNER);
  const save = { email: OWNER, collection: "app_settings", id: "set_permissions", action: "create", after: { ...stamp, ...setting({}) }, time: NOW };
  assert.equal(one(save), true);
  assert.equal(one({ ...save, action: "delete", before: {} }), true);
});

test("the super user named in the rules is the one in the app", () => {
  const name = /superUsername\(\) \{\s*return '(\w+)'/.exec(file)[1];
  assert.match(fs.readFileSync(path.join(root, "js/auth/users.js"), "utf8"), new RegExp(`username: "${name}",[^}]*role: "super"`));
});
