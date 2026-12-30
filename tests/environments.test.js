// Production, Staging and Development must not reach each other's records.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { jsRoot, readModule } = require("./helpers/module-source.js");

const HOST = "shop.github.io";
const TEST_PROJECT = { projectId: "mandela-staging", apiKey: "test-key" };

/** The app opened at an address, on a phone whose storage is `saved`. */
function open(pathname, saved = {}, { hostname = HOST, staging } = {}) {
  const localStorage = {
    getItem: (key) => saved[key] ?? null,
    setItem: (key, value) => void (saved[key] = String(value)),
    removeItem: (key) => void delete saved[key],
    key: (index) => Object.keys(saved)[index] ?? null,
    get length() {
      return Object.keys(saved).length;
    },
  };
  const context = vm.createContext({ location: { hostname, pathname }, localStorage, KEY_FIREBASE_ENV: "mg_firebase_env" });
  const environments = /^const FIREBASE_ENVIRONMENTS = [^]*?^const hasCloud = [^\n]*/m.exec(readModule("sync/environment.js"))[0];
  let projects = readModule("core/firebase-projects.js");
  if (staging) projects = projects.replace(/const STAGING_PROJECT = [^]*?\}\);/, `const STAGING_PROJECT = ${JSON.stringify(staging)};`);
  vm.runInContext([projects, readModule("core/app-environment.js"), readModule("core/phone-storage.js"), environments].join("\n"), context);
  const run = (code) => vm.runInContext(code, context);
  return { env: run("getFirebaseEnv()"), project: run("cloudProject()")?.projectId ?? null, hasCloud: run("hasCloud()"), storage: run("phoneStorage"), saved };
}

test("only the live app uses the live project", () => {
  assert.equal(open("/shop/").project, "mandela-generals");
  const places = [
    ["/shop/staging/", {}],
    ["/shop/staging/index.html", { mg_firebase_env: "production" }],
    ["/shop/staging", {}],
    ["/shop/", { mg_firebase_env: "staging" }],
    ["/shop/", { mg_firebase_env: "development" }],
    ["/", {}, { hostname: "staging.shop.test" }],
    ["/", { mg_firebase_env: "production" }, { hostname: "localhost" }],
    ["/", { mg_firebase_env: "staging" }, { hostname: "192.168.1.5" }],
  ];
  for (const [address, saved, more] of places)
    for (const staging of [undefined, TEST_PROJECT, { projectId: "mandela-generals", apiKey: "k" }]) {
      const app = open(address, { ...saved }, { ...more, staging });
      const name = JSON.stringify([address, saved, more, staging]);
      assert.notEqual(app.env, "production", name);
      assert.notEqual(app.project, "mandela-generals", name);
      assert.equal(app.project, staging === TEST_PROJECT && app.env === "staging" ? "mandela-staging" : null, name);
      assert.equal(app.hasCloud, app.project !== null, name);
    }
});

test("the live app and the Staging site keep separate settings on one phone", () => {
  const phone = {};
  const live = open("/shop/", phone).storage;
  live.setItem("mg_business", "Mandela");
  live.setItem("item_photo_5", "live photo");
  const staging = open("/shop/staging/", phone).storage;
  assert.equal(staging.getItem("mg_business"), null);
  assert.equal(staging.length, 0);
  staging.setItem("mg_business", "Test shop");
  staging.setItem("item_photo_5", "test photo");
  assert.equal(staging.key(0), "mg_business");
  assert.equal(live.getItem("mg_business"), "Mandela");
  assert.equal(live.length, 2);

  staging.clear();
  assert.equal(staging.length, 0);
  assert.equal(live.getItem("item_photo_5"), "live photo", "emptying Staging leaves the shop alone");

  staging.setItem("mg_business", "Test shop");
  phone.mg_firebase_env = "production";
  live.clear();
  assert.equal(live.length, 0);
  assert.equal(staging.getItem("mg_business"), "Test shop");
  assert.equal(phone.mg_firebase_env, "production");
});

test("no module uses the shared browser storage directly", () => {
  // The theme is the same everywhere. Cloud use is counted per address.
  const allowed = ["core/app-environment.js", "core/phone-storage.js", "sync/environment.js", "sync/usage.js", "ui/theme.js"];
  for (const file of fs.readdirSync(jsRoot, { recursive: true }).map(String).filter((name) => name.endsWith(".js"))) {
    const source = fs.readFileSync(path.join(jsRoot, file), "utf8");
    if (allowed.includes(file.split(path.sep).join("/")) || !/\blocalStorage\./.test(source)) continue;
    assert.match(source, /import \{ phoneStorage as localStorage/, file);
  }
});

test("the service worker and the app name the same live project", () => {
  const worker = fs.readFileSync(path.join(jsRoot, "../sw.js"), "utf8");
  const live = /BACKGROUND_FIREBASE_CONFIG = \{\s*apiKey: "([^"]+)",\s*projectId: "([^"]+)"/.exec(worker);
  const app = readModule("core/firebase-projects.js");
  assert.equal(live[1], /apiKey: "([^"]+)"/.exec(app)[1]);
  assert.equal(live[2], /projectId: "([^"]+)"/.exec(app)[1]);
});

test("nothing copies records between Production and Staging", () => {
  for (const file of fs.readdirSync(jsRoot, { recursive: true }).map(String).filter((name) => name.endsWith(".js")))
    if (!file.endsWith("environment.js")) assert.doesNotMatch(fs.readFileSync(path.join(jsRoot, file), "utf8"), /"stage_/, file);
});
