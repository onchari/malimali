const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const syncEngineSource = fs.readFileSync(
  path.resolve(
    __dirname,
    "..",
    "plugins",
    "sync-core",
    "src",
    "sync-engine.js",
  ),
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

function createValidator(stores) {
  const context = vm.createContext({
    _PRODUCTION_JSON_BACKUP_FORMAT: "malimali-production-firestore-backup",
    window: { _fbImports: {} },
  });
  vm.runInContext(
    [
      extractFunction(syncEngineSource, "_decodeProductionBackupValue"),
      extractFunction(syncEngineSource, "validateProductionJsonBackup"),
    ].join("\n"),
    context,
  );
  return (backup) =>
    context.validateProductionJsonBackup(backup, stores, "mandela-generals");
}

function makeBackup() {
  return {
    format: "malimali-production-firestore-backup",
    formatVersion: 1,
    environment: "production",
    projectId: "mandela-generals",
    createdAt: "2026-12-15T00:00:00.000Z",
    collections: {
      items: [{ id: "item-1", data: { name: "Soap", qty: 3 } }],
      sales: [],
    },
  };
}

test("validates a production backup and preserves collection records", () => {
  const validate = createValidator(["items", "sales"]);
  const backup = validate(makeBackup());
  assert.equal(backup.collections.items[0].id, "item-1");
  assert.equal(backup.collections.items[0].data.name, "Soap");
});

test("rejects backups for another environment or an incomplete collection set", () => {
  const validate = createValidator(["items", "sales"]);
  const wrongEnvironment = makeBackup();
  wrongEnvironment.environment = "staging";
  assert.throws(() => validate(wrongEnvironment), /not a backup for this Production/);

  const incomplete = makeBackup();
  delete incomplete.collections.sales;
  assert.throws(() => validate(incomplete), /expected collections/);
});

test("rejects invalid and duplicate Firestore document IDs", () => {
  const validate = createValidator(["items", "sales"]);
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
