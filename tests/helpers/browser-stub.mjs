// The few browser objects that app modules touch while they load, so tests can
// import the real modules in Node. Nothing is drawn and nothing is stored.
import { webcrypto } from "node:crypto";

const element = () =>
  new Proxy(function () {}, {
    get: (_, name) =>
      name === Symbol.toPrimitive ? () => "" : name === Symbol.iterator ? () => [][Symbol.iterator]() : name === "length" ? 0 : name === "dataset" || name === "style" ? {} : element(),
    set: () => true,
    apply: () => undefined,
  });

const storage = new Map();
const globals = {
  window: globalThis,
  document: Object.assign(new EventTarget(), {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: element,
    documentElement: { dataset: {}, style: {} },
    body: element(),
    readyState: "loading",
    hidden: false,
  }),
  location: { hostname: "localhost", pathname: "/", href: "http://localhost/", search: "" },
  localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => void storage.set(key, String(value)),
    removeItem: (key) => void storage.delete(key),
    clear: () => storage.clear(),
    key: (index) => [...storage.keys()][index] ?? null,
    get length() {
      return storage.size;
    },
  },
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  history: { pushState() {}, replaceState() {}, back() {} },
  MutationObserver: class {
    observe() {}
  },
  IntersectionObserver: class {
    observe() {}
    disconnect() {}
  },
  addEventListener() {},
  removeEventListener() {},
  indexedDB: { open: () => ({}) },
  confirm: () => true,
  // An open channel would keep the test run alive too.
  BroadcastChannel: undefined,
  // Page timers of the app would keep the test run alive.
  setInterval: () => 0,
};
for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
if (!globalThis.crypto) globalThis.crypto = webcrypto;
