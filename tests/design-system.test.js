// Keeps the whole app on one set of colours, type sizes and components.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const list = (folder, pattern) =>
  fs
    .readdirSync(path.join(root, folder), { recursive: true })
    .map((file) => path.join(folder, String(file)))
    .filter((file) => pattern.test(file));

const tokens = read("styles/tokens.css");
const styles = ["app.css", ...list("styles", /\.css$/), ...list("Inventory", /\.css$/), ...list("Sales", /\.css$/), ...list("Sync_UI_plugin/src", /\.css$/)].filter(
  (file) => !file.endsWith("tokens.css"),
);
// Category colours are the shop's own data, and the seed data is for testing.
const screens = ["index.html", ...list("Inventory", /\.html$/), ...list("Sales", /\.html$/), ...list("js", /\.js$/)].filter(
  (file) => !/js\/dev\/|category-(store|settings|tree)\.js$|theme\.js$/.test(file.split(path.sep).join("/")),
);
const withoutPrint = (css) => css.replace(/@media print \{[\s\S]*?\n\}/g, "").replace(/url\("data:[^"]*"\)/g, "");

test("colours are written only in styles/tokens.css", () => {
  for (const file of styles)
    assert.deepEqual(withoutPrint(read(file)).match(/#[0-9a-f]{3,8}\b(?=[^{}]*[;}])|rgba?\([^)]*\)/gi) || [], [], file);
  for (const file of screens)
    for (const [, style] of read(file).matchAll(/style="([^"]*)"/g))
      assert.doesNotMatch(style, /#[0-9a-f]{3,8}\b|rgba?\(/i, file);
});

test("every design token that is used exists", () => {
  const defined = new Set(Array.from(tokens.matchAll(/^\s*(--[\w-]+):|(?<=[{;] )(--[\w-]+):/gm), (match) => match[1] || match[2]));
  const local = new Set();
  const files = [...styles, ...screens];
  for (const file of files) for (const [, name] of read(file).matchAll(/(--[\w-]+)\s*:/g)) local.add(name);
  const icons = /^--fa-/;
  for (const file of files)
    for (const [, name] of read(file).matchAll(/var\((--[\w-]+)\)/g))
      assert.ok(defined.has(name) || local.has(name) || icons.test(name), `${file} uses ${name}`);
});

test("the dark theme sets every colour the light theme has", () => {
  const colours = (block) => new Set(Array.from(block.matchAll(/(--[\w-]+):\s*(?:#|rgb)/g), (match) => match[1]));
  const light = colours(tokens.slice(tokens.indexOf(":root {"), tokens.indexOf("--font:")));
  const dark = colours(tokens.slice(tokens.indexOf('[data-theme="dark"]')));
  assert.deepEqual([...light].filter((name) => !dark.has(name)), []);
});

test("text and its background are readable in both themes", () => {
  const themes = [tokens.slice(tokens.indexOf(":root {"), tokens.indexOf("--font:")), tokens.slice(tokens.indexOf('[data-theme="dark"]'))];
  const pairs = [
    ["on-surface", "surface"], ["on-surface", "background"], ["on-surface-variant", "surface"], ["on-surface-variant", "surface-container"],
    ["on-surface-variant", "surface-high"], ["on-primary", "primary"], ["on-primary-container", "primary-container"], ["primary", "surface"],
    ["error", "surface"], ["on-error", "error"], ["on-error-container", "error-container"], ["warning", "surface"],
    ["on-warning-container", "warning-container"], ["info", "surface"], ["on-info-container", "info-container"], ["inverse-on-surface", "inverse-surface"],
  ];
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const theme of themes)
    for (const [text, back] of pairs) {
      const value = (name) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(theme)[1];
      const [a, b] = [luminance(value(text)), luminance(value(back))].sort((x, y) => y - x);
      assert.ok((a + 0.05) / (b + 0.05) >= 4.5, `${text} on ${back}: ${((a + 0.05) / (b + 0.05)).toFixed(2)}`);
    }
});
