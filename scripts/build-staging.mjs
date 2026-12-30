// Builds the Staging site from the same source as Production.
//   node scripts/build-staging.mjs <output folder> <build id>
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { appFiles, root } from "./app-files.mjs";

const [output, buildId = "local"] = process.argv.slice(2);
if (!output) {
  console.error("Usage: node scripts/build-staging.mjs <output folder> <build id>");
  process.exit(1);
}
const target = path.resolve(output);
if (root === target || root.startsWith(target + path.sep))
  throw new Error("The output folder must not contain the project");

function replaceOnce(file, pattern, replacement) {
  const text = readFileSync(path.join(target, file), "utf8");
  if (!pattern.test(text)) throw new Error("Expected marker not found in " + file);
  writeFileSync(path.join(target, file), text.replace(pattern, replacement));
}

rmSync(target, { recursive: true, force: true });
// Staging can also be filled with sample data, which the shop's phones never load.
const sampleData = readdirSync(path.join(root, "js/dev")).map((file) => "./js/dev/" + file);
for (const file of [...appFiles().slice(1), ...sampleData, "sw.js", "version.json"]) {
  mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
  cpSync(path.join(root, file), path.join(target, file));
}
cpSync(
  path.join(root, "staging/manifest.json"),
  path.join(target, "manifest.json"),
);

const id = buildId.replace(/[^\w.-]/g, "").slice(0, 12);
replaceOnce(
  "index.html",
  /<meta name="theme-color"/,
  `<meta name="mgs-staging-build" content="${id}" />\n    <meta name="theme-color"`,
);
replaceOnce("sw.js", /CACHE_VERSION = "[^"]+"/, `CACHE_VERSION = "staging-${id}"`);
console.log("Staging build " + id + " written to " + target);
