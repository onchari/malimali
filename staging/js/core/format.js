// Number, money, text, date and time formatting helpers.

import { currency } from "./config.js?build=8a9d7e993974";

// ===== HELPERS =====
/** Round money to whole cents, so 133.33 x 3 is 399.99 and not 399.98999. */
export function money(value) {
  const number = Number(value);
  return Number.isFinite(number)
    ? Math.round((number + Math.sign(number) * Number.EPSILON * Math.abs(number)) * 100) / 100
    : number;
}
export function fmtN(n) {
  return Number(n || 0).toLocaleString();
}

// ── Core utilities ─────────────────────────────────────────────────
export function escapeHtml(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * A value as an argument inside an HTML handler: `data-click="open(${jsArg(id)})"`.
 * escapeHtml alone is not enough there: the browser turns &#39; back into a
 * quote before it runs the code, so an ID from the cloud could add its own.
 */
export const jsArg = (value) => escapeHtml(JSON.stringify(String(value ?? "")));

/**
 * One way to write a phone number: 0722000333. Someone typed as 0722..., 254722...
 * or +254 722... is the same person. Numbers of other countries keep their "+".
 */
export function phoneNumber(text) {
  const raw = String(text ?? "").replace(/[^\d+]/g, "");
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  const kenyan = /^(?:00)?254(?:0)?([17]\d{8})$/.exec(digits) || /^0?([17]\d{8})$/.exec(digits);
  if (kenyan) return "0" + kenyan[1];
  return raw.startsWith("+") ? "+" + digits : digits;
}

export function sanitiseCode(raw) {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-.]/g, "");
}

export function fmt(n) {
  const cur = typeof currency !== "undefined" ? currency : "KES";
  return amountText(n, cur + " ");
}

/** 1,040 or 1,040.50, and a minus in front of everything: −KES 1,040.50. */
export function amountText(n, unit = "") {
  const cents = Math.round((parseFloat(n) || 0) * 100);
  const text = (Math.abs(cents) / 100).toLocaleString("en-KE", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return (cents < 0 ? "−" : "") + unit + text;
}

// ── DATE / TIME HELPERS ──────────────────────────────────────────────
export function todayDateStr() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}
/** The date in Kenya (always 3 hours ahead of UTC) of a saved moment, or "". */
export function kenyaDate(moment) {
  const time = typeof moment === "number" ? moment : Date.parse(moment || "");
  return Number.isFinite(time) ? new Date(time + 3 * 3600000).toISOString().slice(0, 10) : "";
}
/** The moment a date starts in Kenya, in milliseconds. */
export const kenyaDayStart = (date) => Date.parse(date + "T00:00:00+03:00");
export function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString("en-GB", {
    timeZone: "Africa/Nairobi",
    hour: "2-digit",
    minute: "2-digit",
  });
}
export function fmtFullDate(dateStr) {
  return new Date(dateStr + "T12:00:00").toLocaleDateString("en-GB", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}
