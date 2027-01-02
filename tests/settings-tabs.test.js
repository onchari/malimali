const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { readModules } = require("./helpers/module-source.js");

const root = path.resolve(__dirname, "..");
const appSource = readModules();

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Expected function ${name} to exist`);
  const openingBrace = source.indexOf("{", source.indexOf(") {", start));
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
      return source.slice(start, index + 1);
    }
  }
  throw new Error(`Could not find the end of ${name}`);
}

function createSettingsContext() {
  const tabs = ["general", "team", "stock", "plugins", "sync-logs", "system"];
  const elements = new Map();
  elements.set("app-version", { textContent: "" });
  for (const name of tabs) {
    elements.set(`settings-tab-${name}`, {
      attributes: {},
      setAttribute(key, value) {
        this.attributes[key] = value;
      },
      focus() {
        this.focused = true;
      },
    });
    elements.set(`settings-panel-${name}`, { hidden: false });
  }

  const context = vm.createContext({
    SETTINGS_TABS: tabs,
    APP_VERSION: "2.6.0",
    _activeSettingsTab: "general",
    document: { getElementById: (id) => elements.get(id) || null },
    renderSyncOverview() {},
    renderArchived() {},
    renderStaff() {},
    renderErrorLog() {},
    renderSyncHistory() {},
    renderBundledPluginManager() {
      context.pluginRenders += 1;
    },
    updateSyncDot() {
      context.syncDotUpdates += 1;
    },
    updateFirebaseEnvUI() {},
    updateUpgradeStepUI() {},
    pluginRenders: 0,
    syncDotUpdates: 0,
  });
  vm.runInContext(
    extractFunction(appSource, "showSettingsTab"),
    context,
  );
  vm.runInContext(
    extractFunction(appSource, "handleSettingsTabKey"),
    context,
  );
  vm.runInContext(
    extractFunction(appSource, "tidySettingsPage"),
    context,
  );
  return { context, elements };
}

test("settings tabs select the matching panel and expose the selected tab", () => {
  const { context, elements } = createSettingsContext();

  context.showSettingsTab("stock");
  assert.equal(elements.get("settings-panel-general").hidden, true);
  assert.equal(elements.get("settings-panel-stock").hidden, false);
  assert.equal(elements.get("settings-panel-plugins").hidden, true);
  assert.equal(
    elements.get("settings-tab-stock").attributes["aria-selected"],
    "true",
  );
  assert.equal(elements.get("settings-tab-stock").tabIndex, 0);

  context.showSettingsTab("plugins");
  assert.equal(elements.get("settings-panel-stock").hidden, true);
  assert.equal(elements.get("settings-panel-plugins").hidden, false);
  assert.equal(context.pluginRenders, 1);
  assert.equal(context.syncDotUpdates, 1);
});

test("settings About shows the current app version", () => {
  const { context, elements } = createSettingsContext();

  context.tidySettingsPage();

  assert.equal(elements.get("app-version").textContent, "2.6.0");
});

test("settings tab arrow keys cycle through every section", () => {
  const { context, elements } = createSettingsContext();
  const press = (key) => {
    let prevented = false;
    context.handleSettingsTabKey({
      key,
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
  };

  press("ArrowRight");
  assert.equal(context._activeSettingsTab, "team");
  assert.equal(elements.get("settings-tab-team").focused, true);
  press("ArrowRight");
  assert.equal(context._activeSettingsTab, "stock");
  press("ArrowRight");
  assert.equal(context._activeSettingsTab, "plugins");
  press("ArrowRight");
  assert.equal(context._activeSettingsTab, "sync-logs");
  press("ArrowRight");
  assert.equal(context._activeSettingsTab, "system");
  press("ArrowRight");
  assert.equal(context._activeSettingsTab, "general");
  press("End");
  assert.equal(context._activeSettingsTab, "system");
});

test("settings groups keep staff, stock, sync, and system controls together", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const panel = (id, nextId) => {
    const start = html.indexOf(`id="settings-panel-${id}"`);
    const end = html.indexOf(`id="settings-panel-${nextId}"`, start + 1);
    assert.ok(start >= 0 && end > start, `${id} panel is ordered before ${nextId}`);
    return html.slice(start, end);
  };
  assert.match(panel("team", "system"), /id="staff-list"/);
  assert.match(panel("stock", "plugins"), /id="categories-list"/);
  assert.match(panel("plugins", "sync-logs"), /id="cloud-account-form"/);
  assert.match(panel("plugins", "sync-logs"), /id="firebase-setup-card"/);
  assert.match(panel("plugins", "sync-logs"), /id="plugin-manager-card"/);
  assert.match(panel("system", "stock"), /id="upgrade-guide-card"/);
  assert.match(panel("system", "stock"), /id="danger-zone-card"/);
  assert.match(panel("system", "stock"), /id="error-log"/);
});

test("stock controls remain in Settings while stock check is in Inventory", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const inventory = fs.readFileSync(
    path.join(root, "Inventory", "inventory.html"),
    "utf8",
  );
  const stockStart = html.indexOf('id="settings-panel-stock"');
  const pluginsStart = html.indexOf('id="settings-panel-plugins"', stockStart);
  const generalStart = html.indexOf('id="settings-panel-general"');
  assert.ok(stockStart > generalStart);
  assert.ok(pluginsStart > stockStart);

  const generalPanel = html.slice(generalStart, stockStart);
  const stockPanel = html.slice(stockStart, pluginsStart);
  for (const id of [
    "units-chip-list",
    "unit-add-abbr",
    "supplier-setting-input",
    "wishlist-suppliers-list",
    "categories-list",
    "new-type-name",
    "new-type-footwear",
    "production-items-untracked-wrap",
  ]) {
    assert.ok(stockPanel.includes(`id="${id}"`), `${id} belongs in Stock`);
    assert.ok(!generalPanel.includes(`id="${id}"`), `${id} moved from General`);
  }
  assert.match(stockPanel, /Footwear sizes/);
  assert.doesNotMatch(stockPanel, /Start a stock check/);
  assert.match(inventory, /Start a stock check/);
});
