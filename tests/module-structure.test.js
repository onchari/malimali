const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { jsRoot, moduleFiles, readModule } = require("./helpers/module-source.js");

const root = path.resolve(__dirname, "..");
const read = (file) =>
  fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
const modules = moduleFiles().map((file) => file.split(path.sep).join("/"));
const sources = new Map(modules.map((file) => [file, read("js/" + file)]));

const exportsOf = (source) =>
  new Set(
    Array.from(
      source.matchAll(/^export (?:async )?(?:function|const|let|var|class) ([\w$]+)/gm),
      (match) => match[1],
    ),
  );
const importsOf = (source) =>
  Array.from(
    source.matchAll(/^import (?:\{([^}]*)\} from )?"(\.[^"]+)";/gm),
    (match) => ({
      names: (match[1] || "").split(",").map((name) => name.trim().split(" as ")[0]).filter(Boolean),
      from: match[2],
    }),
  );

test("every import points to a module that exports the name", () => {
  for (const [file, source] of sources) {
    for (const { names, from } of importsOf(source)) {
      const target = path.posix.join(path.posix.dirname(file), from);
      assert.ok(sources.has(target), `${file} imports missing file ${target}`);
      const available = exportsOf(sources.get(target));
      for (const name of names)
        assert.ok(available.has(name), `${target} does not export ${name} (${file})`);
    }
  }
});

test("the entry point only loads things that exist", () => {
  const main = sources.get("main.js");
  for (const [, from] of main.matchAll(/import\(\s*"\.\/([^"]+)"/g))
    assert.ok(sources.has(from), `main.js loads missing file ${from}`);
  assert.ok(
    exportsOf(sources.get("settings/plugin-manager.js")).has("initializeBundledPlugins"),
  );
});

test("each top-level name has one owning module", () => {
  const owners = new Map();
  for (const [file] of sources) {
    for (const match of readModule(file).matchAll(
      /^(?:async )?(?:function|const|let|var|class) ([\w$]+)/gm,
    )) {
      assert.equal(owners.get(match[1]), undefined, `${match[1]} in ${file}`);
      owners.set(match[1], file);
    }
  }
});

test("features.js loads every feature module", () => {
  const loaded = new Set(
    importsOf(sources.get("app/features.js")).map(({ from }) =>
      path.posix.join("app", from),
    ),
  );
  // Entry points, and the shell that runs before any feature.
  const separate = ["main.js", "app/features.js", "app/shell.js", "ui/actions.js", "sync/firebase-sdk.js"];
  assert.deepEqual(
    modules.filter((file) => !loaded.has(file) && !separate.includes(file) && !file.startsWith("dev/")),
    [],
  );
});

const windowNames = () => {
  const provided = new Set();
  for (const source of sources.values())
    for (const match of source.matchAll(/^window\.([\w$]+) = /gm)) provided.add(match[1]);
  for (const source of sources.values())
    for (const [, body] of source.matchAll(/^Object\.assign\(window, \{\n(.*?)^\}\);/gms))
      for (const [, name] of body.matchAll(/^  (?:async )?"?([\w-]+)"?(?:,|\(|:)/gm)) provided.add(name);
  return provided;
};

test("every action in the HTML is a function on window, called with plain values", async () => {
  const provided = windowNames();
  for (const file of ["index.html", "Inventory/inventory.html", "Inventory/stocklist.html", "Sales/sales.html"])
    for (const [, action] of read(file).matchAll(/\sdata-(?:click|change|input|keydown|focus|submit|enter|row)="([^"]*)"/g)) {
      for (const [, name] of action.matchAll(/(?<![.\w$'])([\w$]+)\s*\(/g))
        if (name !== "stopPropagation" && name !== "preventDefault") assert.ok(provided.has(name), `${file}: ${name}()`);
      assert.doesNotMatch(action, /=|\?|\bif\b|document\./, `${file}: ${action}`);
    }
});

test("no code is written in the HTML, and the security policy forbids it", () => {
  const inline = /\son(?:click|change|input|key\w+|submit|focus|blur|load|error)=\\?["'$]/;
  for (const file of ["index.html", "Inventory/inventory.html", "Inventory/stocklist.html", "Sales/sales.html"])
    assert.doesNotMatch(read(file), inline, file);
  for (const [file, source] of sources) assert.doesNotMatch(source, inline, file);
  const page = read("index.html");
  assert.match(page, /script-src 'self' https:/);
  assert.doesNotMatch(page, /<script>/);
});

test("values reach inline handlers only through jsArg", () => {
  for (const [file, source] of sources) {
    assert.doesNotMatch(source, /\\?'\$\{escapeHtml\(/, file + ": use ${jsArg(value)} without quotes");
    assert.doesNotMatch(source, /\(\\'' \+\s*escapeHtml\(/, file + ": use jsArg(value) without quotes");
  }
});

test("the service worker precaches exactly the files the app uses", async () => {
  const { appFiles } = await import("../scripts/app-files.mjs");
  const listed = /const APP_FILES = \[([^\]]*)\]/.exec(read("sw.js"))[1];
  assert.deepEqual(
    Array.from(listed.matchAll(/"([^"]+)"/g), (match) => match[1]),
    appFiles(),
    "Run: node scripts/release.mjs",
  );
  assert.ok(appFiles().includes("./js/main.js"));
});

test("version.json matches the app version", () => {
  const { version } = JSON.parse(read("version.json"));
  assert.match(sources.get("core/config.js"), new RegExp(`APP_VERSION = "${version}"`));
});

test("users are stored without readable PINs", () => {
  assert.doesNotMatch(sources.get("auth/users.js"), /\bpin\s*:/);
});

test("customer indexes are created in the same upgrade as their stores", () => {
  const schema = sources.get("db/schema.js");
  assert.ok(
    schema.indexOf('createObjectStore("customers"') < schema.indexOf('["customers", "dedupKey"]'),
  );
});
