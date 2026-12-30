// Remembers deleted sales and finance entries.

import { KEY_DELETED_FIN, KEY_DELETED_SALE } from "../core/config.js?build=d9bfc86dade7";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=d9bfc86dade7";

function _financeDeleteMarkers() {
  try {
    return JSON.parse(localStorage.getItem(KEY_DELETED_FIN) || "[]");
  } catch (_) {
    return [];
  }
}

function _financeSignature(entry) {
  if (!entry) return "";
  return [
    entry.type || "",
    Number(entry.amount || 0).toFixed(2),
    entry.date || "",
    entry.createdAt || "",
    entry.description || "",
    entry.category || "",
    entry.saleId || "",
  ].join("|");
}

export function _isDeletedFinanceRemote(fbId, entry) {
  const sig = _financeSignature(entry);
  return _financeDeleteMarkers().some(
    (m) =>
      (fbId && m.fbId && m.fbId === fbId) || (sig && m.sig && m.sig === sig),
  );
}

function _saleDeleteMarkers() {
  try {
    return JSON.parse(localStorage.getItem(KEY_DELETED_SALE) || "[]");
  } catch (_) {
    return [];
  }
}

export function _saleSignature(sale) {
  if (!sale) return "";
  return [
    sale.itemCode || "",
    sale.itemSize || sale.size || "",
    Number(sale.qty || 0).toFixed(2),
    Number(sale.revenue || 0).toFixed(2),
    Number(sale.profit || 0).toFixed(2),
    sale.paymentMethod || "",
    sale.businessDate || "",
    sale.date || sale.createdAt || "",
  ].join("|");
}

export function _rememberDeletedSale(sale) {
  const markers = _saleDeleteMarkers().filter(
    (m) => Date.now() - (m.deletedAt || 0) < 30 * 24 * 60 * 60 * 1000,
  );
  const marker = {
    fbId: sale && sale.fbId ? sale.fbId : "",
    sig: _saleSignature(sale),
    deletedAt: Date.now(),
  };
  if (
    !markers.some(
      (m) =>
        (marker.fbId && m.fbId === marker.fbId && m.sig === marker.sig) ||
        (marker.sig && m.sig === marker.sig),
    )
  ) {
    markers.push(marker);
  }
  localStorage.setItem(KEY_DELETED_SALE, JSON.stringify(markers.slice(-250)));
}

export function _isDeletedSaleRemote(fbId, sale) {
  const sig = _saleSignature(sale);
  return _saleDeleteMarkers().some(
    (m) =>
      // Restored from a backup or changed after it was deleted here: keep it.
      !(Number(sale._hlc?.wall) > m.deletedAt) &&
      ((fbId && m.fbId && m.fbId === fbId && m.sig === sig) || (sig && m.sig && m.sig === sig)),
  );
}

export function _forgetDeletedSale(sale) {
  const fbId = sale && sale.fbId;
  const sig = _saleSignature(sale);
  const markers = _saleDeleteMarkers().filter(
    (m) =>
      !((fbId && m.fbId === fbId && m.sig === sig) || (sig && m.sig === sig)),
  );
  localStorage.setItem(KEY_DELETED_SALE, JSON.stringify(markers));
}
