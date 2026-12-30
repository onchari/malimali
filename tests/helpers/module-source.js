// Reads app modules as plain script text, so tests can run single functions in
// a vm context with their own stand-ins for everything the function imports.
const fs = require("node:fs");
const path = require("node:path");

const vm = require("node:vm");

// Small helpers that most functions use. A test can still pass its own.
const createContext = vm.createContext;
vm.createContext = (sandbox = {}, ...rest) => {
  const defaults = {
    once: (action) => action,
    money: (value) => Math.round(Number(value) * 100) / 100,
    requirePermission: () => true,
    can: () => true,
    activeItems: async () => (sandbox.dbAll ? sandbox.dbAll("items") : []),
    recomputeDerivedQtyForItem: async () => 0,
    dbGet: async () => undefined,
    isLedgerEntryReversed: () => false,
    _historySaleDate: (sale) => sale.businessDate || String(sale.date || "").slice(0, 10) || null,
    _withCurrentSales: (day) => day,
    renderCustomers() {},
    renderStaff() {},
    renderArchived() {},
    stockElsewhere: async () => 0,
    isRealDate: (text) => /^\d{4}-\d{2}-\d{2}$/.test(text),
    keptInMemory: () => false,
    kenyaDate: (moment) => {
      const time = typeof moment === "number" ? moment : Date.parse(moment || "");
      return Number.isFinite(time) ? new Date(time + 3 * 3600000).toISOString().slice(0, 10) : "";
    },
    renderErrorLog() {},
    confirmByTyping: async () => true,
    askYesNo: async () => true,
    // The real rule is tested in sale-rules.test.js.
    countSales: (lines) => lines.filter((sale) => !sale.refundOf).length,
  };
  for (const [name, value] of Object.entries(defaults))
    if (!(name in sandbox)) sandbox[name] = value;
  return createContext(sandbox, ...rest);
};

const jsRoot = path.resolve(__dirname, "../../js");

function moduleFiles(folder = "") {
  return fs
    .readdirSync(path.join(jsRoot, folder), { recursive: true })
    .map((file) => path.join(folder, String(file)))
    .filter((file) => file.endsWith(".js"))
    .sort();
}

// Modules change each other's variables through setters: setDb(x). Turn those
// calls back into assignments, because tests define plain variables.
function inlineSetters(source, setters) {
  for (const [setter, variable] of setters) {
    const call = new RegExp(`(?<![\\w$.]|function )${setter.replace("$", "\\$")}\\(`);
    let match;
    while ((match = call.exec(source))) {
      const open = match.index + match[0].length;
      let depth = 1;
      let end = open;
      while (depth > 0) {
        if (source[end] === "(") depth += 1;
        else if (source[end] === ")") depth -= 1;
        end += 1;
      }
      const value = source.slice(open, end - 1).trim().replace(/,$/, "");
      source =
        source.slice(0, match.index) + `${variable} = ${value}` + source.slice(end);
    }
  }
  return source;
}

const SETTER =
  /^export function (set\w+)\(value\) \{\n  ([\w$]+) = value;\n  return value;\n\}\n?/gm;
let allSetters;

function readModule(file) {
  if (!allSetters) {
    allSetters = moduleFiles().flatMap((name) =>
      Array.from(
        fs.readFileSync(path.join(jsRoot, name), "utf8").replace(/\r\n/g, "\n").matchAll(SETTER),
        (match) => [match[1], match[2]],
      ),
    );
  }
  const source = fs
    .readFileSync(path.join(jsRoot, file), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(SETTER, "")
    .replace(/^import (?:[^"]*? from )?"[^"]+";\n/gm, "")
    .replace(/^export /gm, "");
  return inlineSetters(source, allSetters);
}

/** Source of every module in the given js/ folders, or of the whole app. */
function readModules(...folders) {
  return (folders.length ? folders : [""])
    .flatMap(moduleFiles)
    .map(readModule)
    .join("\n");
}

module.exports = { jsRoot, moduleFiles, readModule, readModules };
