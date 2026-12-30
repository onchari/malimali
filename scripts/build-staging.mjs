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

function addBuildQuery(value) {
  return value + (value.includes("?") ? "&" : "?") + "build=" + id;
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
const projectSource = readFileSync(
  path.join(target, "js/core/firebase-projects.js"),
  "utf8",
);
const projectIds = Array.from(
  projectSource.matchAll(/projectId:\s*"([^"]*)"/g),
  (match) => match[1],
);
const apiKeys = Array.from(
  projectSource.matchAll(/apiKey:\s*"([^"]*)"/g),
  (match) => match[1],
);
const hasDedicatedStagingProject = Boolean(
  projectIds[1] && apiKeys[1] && projectIds[1] !== projectIds[0],
);
if (!hasDedicatedStagingProject) {
  replaceOnce(
    "index.html",
    /connect-src[^;"]+/,
    "connect-src 'self' https://generativelanguage.googleapis.com",
  );
}
for (const file of readdirSync(target, { recursive: true })) {
  const relative = String(file);
  const fullPath = path.join(target, relative);
  if (relative.endsWith(".js")) {
    const source = readFileSync(fullPath, "utf8");
    const stamped = source.replace(
      /((?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'])(\.{1,2}\/[^"']+\.js)(["'])/g,
      (_match, before, specifier, after) =>
        before + addBuildQuery(specifier) + after,
    ).replace(
      /(\bfetchFragment\(\s*["'])([^"']+\.html)(["'])/g,
      (_match, before, fragment, after) =>
        before + addBuildQuery(fragment) + after,
    );
    if (stamped !== source) writeFileSync(fullPath, stamped);
  } else if (relative.endsWith(".html")) {
    const source = readFileSync(fullPath, "utf8");
    const stamped = source.replace(
      /(\b(?:src|href)=["'])(?!https?:|data:|#)([^"']+\.(?:js|css))(["'])/g,
      (_match, before, asset, after) =>
        before + addBuildQuery(asset) + after,
    );
    if (stamped !== source) writeFileSync(fullPath, stamped);
  }
}
replaceOnce(
  "index.html",
  /<meta name="theme-color"/,
  `<meta name="mgs-staging-build" content="${id}" />\n    <meta name="theme-color"`,
);
replaceOnce("sw.js", /CACHE_VERSION = "[^"]+"/, `CACHE_VERSION = "staging-${id}"`);
console.log("Staging build " + id + " written to " + target);
