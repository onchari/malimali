// Number, money, text, date and time formatting helpers.

import { currency } from "./config.js";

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

export function sanitiseCode(raw) {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-.]/g, "");
}

export function fmt(n) {
  const cur = typeof currency !== "undefined" ? currency : "KES";
  const val = parseFloat(n) || 0;
  return (
    cur +
    " " +
    val.toLocaleString("en-KE", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  );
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
