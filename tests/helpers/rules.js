// Runs firestore.rules in Node, without the Firebase emulator. It knows only
// what our rules use: functions, `is`, `in`, get(), size(), split() and
// matches(). As in Firestore, reading a field that is missing refuses access.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const TYPES = { string: "string", number: "number", bool: "boolean" };

const wrap = (value) => {
  if (Array.isArray(value) || value === null || typeof value !== "object") return value;
  return new Proxy(value, {
    get(map, key) {
      if (key === "get") return (name, other) => (Object.hasOwn(map, name) ? wrap(map[name]) : other);
      if (typeof key === "string" && !Object.hasOwn(map, key)) throw new Error("Missing field: " + key);
      return wrap(map[key]);
    },
  });
};

function toJavaScript(rules) {
  const code = rules.replace(/^\s*\/\/.*$/gm, "");
  const functions = [...code.matchAll(/function (\w+)\(([^)]*)\) \{\s*return ([^;]+);\s*\}/g)];
  if (functions.length !== (code.match(/\bfunction\b/g) || []).length) throw new Error("A function could not be read");
  const expression = (text) =>
    text
      .replace(/([\w.]+(?:\([^()]*\))?) is (\w+)/g, (_, value, type) => `(typeof ${value} === "${TYPES[type]}")`)
      .replace(/([\w.]+) in (\[[^\]]*\]|\w+)/g, "$2.includes($1)")
      .replace(/ == /g, " === ");
  const allow = [...code.matchAll(/allow ([\w, ]+): if ([^;]+);/g)];
  if (allow.length !== (code.match(/\ballow\b/g) || []).length) throw new Error("A rule could not be read");
  const rulesFor = (action) => allow.filter(([, actions]) => actions.split(", ").some((name) => name === action || (name === "write" && action !== "read"))).map(([, , text]) => "(" + expression(text) + ")");
  return (
    functions.map(([, name, values, text]) => `function ${name}(${values}) { return ${expression(text)}; }`).join("\n") +
    "\n({" + ["read", "create", "update", "delete"].map((action) => `${action}: (collection, document) => ${rulesFor(action).join(" || ") || "false"}`).join(",\n") + "})"
  );
}

/** rules: the text of the file. Returns allowed({ email, provider, action, collection, id, before, after }). */
exports.readRules = (rules = fs.readFileSync(path.join(__dirname, "../../firestore.rules"), "utf8")) => {
  const code = toJavaScript(rules);
  return ({ email = null, provider = "password", action, collection, id = "x", before = null, after = null, time = 1 }) => {
    const context = vm.createContext({
      request: wrap({ auth: email && { token: { email, firebase: { sign_in_provider: provider } } }, time, resource: after && { data: after } }),
      resource: before && wrap({ data: before }),
    });
    vm.runInContext(
      `const split = String.prototype.split;
       Object.assign(String.prototype, {
         size() { return this.length; },
         matches(re) { return new RegExp("^(?:" + re + ")$").test(this); },
         split(re) { return split.call(this, new RegExp(re)); },
       });
       Array.prototype.size = function () { return this.length; };`,
      context,
    );
    try {
      return vm.runInContext(code, context)[action](collection, id) === true;
    } catch (error) {
      if (/^Missing field|undefined|null/.test(error.message)) return false;
      throw error;
    }
  };
};
