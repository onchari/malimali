// Keeps the latest errors on this phone, so the owner can send them to whoever
// looks after the app. Only the message and place: no PINs, keys, names or phones.

import { APP_VERSION } from "../core/config.js?build=80e509788720";
import { escapeHtml, fmtN } from "../core/format.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=80e509788720";

const KEY = "mg_errors";
const MOST = 50;

export function readErrors() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch (_) {
    return [];
  }
}

/** Take out what could name a person or open something. */
export const withoutPrivate = (text) =>
  String(text)
    .replace(/AIza[\w-]{20,}|eyJ[\w.-]{20,}/g, "[key]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\+?\d[\d ]{7,}\d/g, "[number]")
    .replace(/"[^"]{2,}"|“[^”]{2,}”/g, '"..."')
    .slice(0, 300);

export function noteError(error, where = "") {
  if (!error) return;
  const text = withoutPrivate((error.name && error.name !== "Error" ? error.name + ": " : "") + (error.message || error));
  const place = where || (String(error.stack || "").match(/js\/[\w/-]+\.js:\d+/) || [""])[0];
  const list = readErrors();
  const same = list.find((entry) => entry.text === text && entry.place === place);
  if (same) Object.assign(same, { count: same.count + 1, at: new Date().toISOString() });
  else list.unshift({ text, place, version: APP_VERSION, at: new Date().toISOString(), count: 1 });
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MOST)));
  } catch (_) {
    // A full phone must not fail twice.
  }
}

window.addEventListener("error", (event) => noteError(event.error || event.message, event.filename ? event.filename.replace(/^.*?(js\/)/, "$1") + ":" + event.lineno : ""));
// Faults that were caught are written to the console. A plain Error there is mostly
// something the app told the person, such as "Enter a name", and may name a customer.
const writeError = console.error;
console.error = (...parts) => {
  writeError.apply(console, parts);
  const error = parts.find((part) => part instanceof Error);
  const tag = typeof parts[0] === "string" ? parts[0] : "";
  if (error && (error.name !== "Error" || /^\[(SYNC|FB|DB|stock|DAY)/.test(tag))) noteError(error);
};

window.addEventListener("unhandledrejection", (event) => {
  console.error("[UNHANDLED]", event.reason);
  noteError(event.reason);
  if (event.reason?.message?.includes("Database")) toast("Warning: " + event.reason.message, "err");
});

export function renderErrorLog() {
  const box = document.getElementById("error-log");
  if (!box) return;
  const list = readErrors();
  box.innerHTML = list.length
    ? `<details><summary>${fmtN(list.length)} ${list.length === 1 ? "error" : "errors"} on this phone</summary>${list
        .map((entry) => `<div class="list-row"><span class="list-main"><strong>${escapeHtml(entry.text)}</strong><small>${escapeHtml([new Date(entry.at).toLocaleString("en-GB", { timeZone: "Africa/Nairobi" }), entry.place, "version " + entry.version, entry.count > 1 && entry.count + " times"].filter(Boolean).join(" · "))}</small></span></div>`)
        .join("")}</details><div class="form-actions"><button type="button" class="btn" data-click="clearErrorLog()">Clear</button><button type="button" class="btn btn-tonal" data-click="copyErrorLog()">Copy</button></div>`
    : '<p class="page-desc">No errors on this phone.</p>';
}

Object.assign(window, {
  async copyErrorLog() {
    try {
      await navigator.clipboard.writeText(readErrors().map((entry) => [entry.at, entry.version, entry.count + "x", entry.place, entry.text].join(" | ")).join("\n"));
      toast("Copied. Paste it in a message", "ok");
    } catch (_) {
      toast("This browser does not allow copying", "err");
    }
  },
  clearErrorLog() {
    localStorage.removeItem(KEY);
    renderErrorLog();
  },
});
