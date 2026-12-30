// Prepares a release: sets the version, cache name and offline file list, then
// runs the tests. If one fails, the files are put back.
//   node scripts/release.mjs 1.5    new version
//   node scripts/release.mjs        same version, new cache (for a hotfix)
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { appFiles, root } from "./app-files.mjs";

const version = process.argv[2];
if (version && !/^\d+(\.\d+)+$/.test(version)) {
  console.error("Use a version such as 1.5");
  process.exit(1);
}

const changed = ["js/core/config.js", "version.json", "sw.js"].map((file) => path.join(root, file));
const before = changed.map((file) => readFileSync(file));

function edit(file, pattern, replacement) {
  const target = path.join(root, file);
  const text = readFileSync(target, "utf8");
  if (!pattern.test(text)) throw new Error("Version marker not found in " + file);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(
    target,
    text.replace(pattern, () => replacement.replaceAll("\n", eol)),
  );
}

if (version) {
  edit("js/core/config.js", /APP_VERSION = "[^"]+"/, `APP_VERSION = "${version}"`);
  edit("version.json", /"version": "[^"]+"/, `"version": "${version}"`);
}

const current = /CACHE_VERSION = "([^"]+)"/.exec(
  readFileSync(path.join(root, "sw.js"), "utf8"),
)[1];
const now = new Date();
const today = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, "0"),
  String(now.getDate()).padStart(2, "0"),
].join(".");
const build = current.startsWith(today + ".")
  ? Number(current.split(".").at(-1)) + 1
  : 1;
const cache = today + "." + String(build).padStart(2, "0");
edit("sw.js", /CACHE_VERSION = "[^"]+"/, `CACHE_VERSION = "${cache}"`);

const files = appFiles();
edit(
  "sw.js",
  /const APP_FILES = \[[^\]]*\];/,
  "const APP_FILES = [\n" + files.map((f) => `  "${f}",\n`).join("") + "];",
);
const tests = spawnSync("npm", ["test"], { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
if (tests.status !== 0) {
  changed.forEach((file, i) => writeFileSync(file, before[i]));
  console.error(String(tests.stdout).match(/^\s*not ok .*$/gm)?.join("\n") || tests.stderr);
  console.error("The tests failed, so nothing was released. The app must not be published like this.");
  process.exit(1);
}
console.log(
  (version ? "Version " + version + ", cache " : "Cache ") +
    cache + ", " + files.length + " offline files. All tests pass. Ready to commit.",
);
