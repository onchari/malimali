// Refreshes the shared screens after data changes.

import { currentUser } from "../auth/session.js?build=39bb78c9011d";
import { currency } from "../core/config.js?build=39bb78c9011d";
import { DB } from "../db/store.js?build=39bb78c9011d";
import { setAllItems } from "../inventory/catalog-state.js?build=39bb78c9011d";
import { renderList } from "../inventory/stock-list.js?build=39bb78c9011d";
import { renderDashboard } from "../reports/dashboard.js?build=39bb78c9011d";
import { refreshNotices } from "./notice-menu.js?build=39bb78c9011d";
import { scheduleSync } from "../sync/scheduler.js?build=39bb78c9011d";

// ── Standard 5: DRY - single UI refresh chain ──────────────────────
// Replaces 15+ repeated blocks of:
//   allItems = await dbAll('items');
//   await enrichShoeItems(allItems);
//   renderList(); renderDashboard(); updateHeader();
//   scheduleSync();
export async function refreshUI(opts = {}) {
  const {
    sync = true,
    dashboard = true,
    list = true,
    header = true,
  } = opts;
  if (!currentUser) return;
  setAllItems((await DB.items()).filter((item) => !item.archived));
  if (list) renderList();
  if (dashboard) renderDashboard();
  if (header) updateHeader();
  if (sync) scheduleSync();
}

// ===== HEADER =====
let noticeTimer = null;

/** Updates the bell count, once per burst of changes. */
export function updateHeader() {
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(refreshNotices, 400);
}

// ===== CURRENCY (fixed KES) =====
export function updateCurrencyUI() {
  const bp = document.getElementById("bp-cur");
  if (bp) bp.textContent = currency;
  const sp = document.getElementById("sp-cur");
  if (sp) sp.textContent = currency;
  const buyEl = document.getElementById("f-buy");
  const sellEl = document.getElementById("f-sell");
  const sellMinEl = document.getElementById("f-sell-min");
  if (buyEl) buyEl.placeholder = "0";
  if (sellEl) sellEl.placeholder = "0";
  if (sellMinEl) sellMinEl.placeholder = "Optional";
  const shBuy = document.getElementById("shoe-shared-buy");
  const shSell = document.getElementById("shoe-shared-sell");
  if (shBuy) shBuy.placeholder = "0";
  if (shSell) shSell.placeholder = "0";
  const sc = document.getElementById("splash-cur");
  if (sc) sc.textContent = currency;
}
