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
  const parametersEnd = source.indexOf(")", match.index);
  const openingBrace = source.indexOf("{", parametersEnd);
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

class TestTimestamp {
  constructor(seconds, nanoseconds) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
}

function createBackupTools(stores) {
  const context = vm.createContext({
    _STAGING2_JSON_BACKUP_FORMAT: "malimali-staging2-firestore-backup",
    window: { _fbImports: { Timestamp: TestTimestamp } },
    TestTimestamp,
  });
  vm.runInContext(
    [
      extractFunction(appSource, "_encodeStaging2BackupValue"),
      extractFunction(appSource, "_decodeStaging2BackupValue"),
      extractFunction(appSource, "validateStaging2JsonBackup"),
    ].join("\n"),
    context,
  );
  return {
    encode: (value) => context._encodeStaging2BackupValue(value),
    validate: (backup) =>
      context.validateStaging2JsonBackup(backup, stores, "mandela-generals"),
    context,
  };
}

function makeBackup() {
  return {
    format: "malimali-staging2-firestore-backup",
    formatVersion: 1,
    environment: "staging2",
    projectId: "mandela-generals",
    createdAt: "2026-12-15T00:00:00.000Z",
    collections: {
      items: [{ id: "item-1", data: { name: "Soap", qty: 3 } }],
      sales: [],
    },
  };
}

test("encodes and restores dates, Firestore timestamps, and non-finite numbers", () => {
  const { encode, validate, context } = createBackupTools(["items", "sales"]);
  const record = vm.runInContext(
    '({ name: "Soap", createdAt: new Date("2026-12-15T00:00:00.000Z"), ' +
      "syncAt: new TestTimestamp(123, 456), values: [Infinity, -Infinity, NaN] })",
    context,
  );
  const encoded = JSON.parse(JSON.stringify(encode(record)));
  const backup = makeBackup();
  backup.collections.items[0].data = encoded;

  const decoded = validate(backup).collections.items[0].data;
  assert.equal(decoded.createdAt.toISOString(), "2026-12-15T00:00:00.000Z");
  assert.ok(decoded.syncAt instanceof TestTimestamp);
  assert.equal(decoded.syncAt.seconds, 123);
  assert.deepEqual(Array.from(decoded.values), [Infinity, -Infinity, NaN]);
});

test("rejects backups for another environment, project, or collection set", () => {
  const { validate } = createBackupTools(["items", "sales"]);
  const wrongEnvironment = makeBackup();
  wrongEnvironment.environment = "production";
  assert.throws(() => validate(wrongEnvironment), /not a backup for this Staging 2/);

  const wrongProject = makeBackup();
  wrongProject.projectId = "another-project";
  assert.throws(() => validate(wrongProject), /not a backup for this Staging 2/);

  const incomplete = makeBackup();
  delete incomplete.collections.sales;
  assert.throws(() => validate(incomplete), /expected collections/);
});

test("allows backup operations only when Staging 2 Firebase is online", () => {
  const guardSource = extractFunction(appSource, "_requireStaging2Firebase");
  function checkGuard(environment, online) {
    const context = vm.createContext({
      getFirebaseEnv: () => environment,
      navigator: { onLine: online },
      fbReady: true,
      fbDb: {},
      window: { _fbImports: {} },
    });
    vm.runInContext(guardSource, context);
    return () => context._requireStaging2Firebase();
  }

  assert.doesNotThrow(checkGuard("staging2", true));
  assert.throws(checkGuard("production", true), /only in Staging 2/);
  assert.throws(checkGuard("staging2", false), /Connect to Staging 2 Firebase/);
});

test("rejects invalid and duplicate Firestore document IDs", () => {
  const { validate } = createBackupTools(["items", "sales"]);
  const invalidId = makeBackup();
  invalidId.collections.items[0].id = "nested/document";
  assert.throws(() => validate(invalidId), /invalid record/);

  const duplicateIds = makeBackup();
  duplicateIds.collections.items.push({
    id: "item-1",
    data: { name: "Duplicate" },
  });
  assert.throws(() => validate(duplicateIds), /duplicate IDs/);
});
