const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appPath = path.join(
  root,
  "staging3",
  "Sync_Core_plugin",
  "src",
  "sync-engine.js",
);
const engineSource = fs.readFileSync(appPath, "utf8");
const workerSource = fs.readFileSync(path.join(root, "staging3", "sw.js"), "utf8");

function extractFunction(source, name) {
  const match = new RegExp(`function\\s+${name}\\s*\\(`).exec(source);
  assert.ok(match, `Expected ${name} to exist`);
  const openingBrace = source.indexOf("{", match.index);
  let depth = 0;
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, index + 1);
    }
  }
  throw new Error(`Could not find the end of ${name}`);
}

function envFor(pathname, stored = null) {
  const context = vm.createContext({
    location: { hostname: "onchari.github.io", pathname },
    KEY_FIREBASE_ENV: "mg_firebase_env",
    isLocalHost: () => false,
    localStorage: { getItem: () => stored, removeItem() {} },
  });
  vm.runInContext(extractFunction(engineSource, "getFirebaseEnv"), context);
  return context.getFirebaseEnv();
}

test("the published staging3 path is forced into local-only Development mode", () => {
  assert.equal(envFor("/malimali/staging3/"), "development");
  assert.equal(
    envFor("/malimali/staging3/index.html", "production"),
    "development",
  );
  assert.equal(envFor("/malimali/"), "production");
  assert.equal(envFor("/malimali/staging/"), "staging");
  assert.match(
    extractFunction(engineSource, "initFirebase"),
    /if \(getFirebaseEnv\(\) === "development"\)[\s\S]*?return;/,
  );
});

test("the dev replica has an isolated service-worker cache", () => {
  assert.match(workerSource, /const CACHE_PREFIX = "mandela-staging3-";/);
  assert.match(fs.readFileSync(path.join(root, "staging3", "index.html"), "utf8"), /Dev Replica/);
});
