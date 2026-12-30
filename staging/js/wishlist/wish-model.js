// Wishlist status, dates, vendor quotes and footwear sizes.

import { escapeHtml, fmt } from "../core/format.js?build=3d98d81207b7";

export function normalizeWishlistStatus(value) {
  const status = String(value || "")
    .trim()
    .toLowerCase();
  if (status === "planned" || status === "prospective" || status === "new")
    return "planned";
  if (
    status === "in_progress" ||
    status === "in-progress" ||
    status === "inprogress"
  )
    return "in_progress";
  if (status === "stocked" || status === "completed") return "stocked";
  if (status === "discarded") return "discarded";
  if (status === "cancelled" || status === "canceled") return "cancelled";
  return "planned";
}

export function labelWishlistStatus(value) {
  switch (normalizeWishlistStatus(value)) {
    case "planned":
      return "Planned";
    case "in_progress":
      return "In progress";
    case "stocked":
      return "Stocked";
    case "discarded":
      return "Discarded";
    case "cancelled":
      return "Cancelled";
    default:
      return "Planned";
  }
}

export function wishStatus(wish) {
  return normalizeWishlistStatus(wish?.status);
}

/** Put a stocked wish back on the list, wanting what was first asked for. */
export function wantAgain(wish) {
  Object.assign(wish, {
    status: "planned",
    qty: Number(wish.requestedQty) || Number(wish.qty) || 1,
    purchasedQty: 0,
    purchaseStatus: "unstocked",
    stockedAt: null,
    stockedItemId: null,
    dayPurchaseDate: null,
    updatedAt: new Date().toISOString(),
  });
}

export function isWishlistSaleMonitorEntry(wish) {
  return String(wish?.source || "") === "sale-monitor";
}

export function normalizeWishVendorQuotes(wish) {
  if (!wish || !Array.isArray(wish.vendorQuotes)) return [];
  return wish.vendorQuotes
    .map((q) => ({
      id:
        q.id ||
        "vq_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8),
      vendor: String(q.vendor || "").trim(),
      price: parseFloat(q.price),
      updatedAt: q.updatedAt || q.createdAt || new Date().toISOString(),
    }))
    .filter((q) => q.vendor && Number.isFinite(q.price) && q.price >= 0);
}

function sortWishVendorQuotes(quotes) {
  return [...quotes].sort(
    (a, b) => a.price - b.price || a.vendor.localeCompare(b.vendor),
  );
}

/** Parse "... 36-42" from wish name to size numbers for grid. */
function parseWishShoeSizeRange(text) {
  const s = String(text || "");
  const m = s.match(/(\d+)\s*[-–-]\s*(\d+)\s*$/);
  if (!m) return null;
  const min = parseInt(m[1], 10);
  const max = parseInt(m[2], 10);
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min > max ||
    max - min > 40
  )
    return null;
  const sizes = [];
  for (let i = min; i <= max; i++) sizes.push(i);
  return { min, max, label: min + "–" + max, sizes };
}

function buildWishShoeOverlayHtml(wish) {
  const range =
    parseWishShoeSizeRange(wish?.name || "") ||
    parseWishShoeSizeRange(wish?.code || "");
  if (!range) return "";
  return '<span class="wd-shoe-badge">' + escapeHtml(range.label) + "</span>";
}

export function renderWishShoeOverlay(wish) {
  const el = document.getElementById("wd-shoe-overlay");
  if (!el) return;
  const html = buildWishShoeOverlayHtml(wish);
  if (html) {
    el.innerHTML = html;
    el.hidden = false;
  } else {
    el.innerHTML = "";
    el.hidden = true;
  }
}

export function buildWishVendorDetailHtml(quotes) {
  const sorted = sortWishVendorQuotes(quotes);
  if (!sorted.length) {
    return '<p class="wish-vendor-empty">No vendor prices yet - add one below, then Save</p>';
  }
  let html =
    '<div class="wd-vendor-table">' +
    '<div class="wd-vendor-row wd-vendor-row-hd"><span>Vendor</span><span>Amount</span></div>';
  sorted.forEach((q, i) => {
    const best = i === 0;
    html +=
      '<div class="wd-vendor-row' +
      (best ? " wd-vendor-row-best" : "") +
      '">' +
      '<span class="wd-vendor-name">' +
      escapeHtml(q.vendor) +
      "</span>" +
      '<span class="wd-vendor-amt">' +
      fmt(q.price) +
      (best ? '<span class="wd-best-tag">Best</span>' : "") +
      "</span>" +
      "</div>";
  });
  return html + "</div>";
}
