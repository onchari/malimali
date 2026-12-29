// Tracks database readiness and loads the first screens.

import { db } from "../db/connection.js";
import { renderList } from "../inventory/stock-list.js";
import { renderSellPage } from "../sales/sell-page.js";
import { _cleanupFinanceCoherence } from "../finance/day-cash-flow.js";
import { renderDashboard, renderSummary } from "../reports/dashboard.js";
import { loadActiveDay } from "../day/business-day.js";

export let _appDbReady = false;
let _appDataBootstrapped = false;

export async function waitForAppDb(timeoutMs = 30000) {
  if (db) return;
  const start = Date.now();
  while (!db) {
    if (Date.now() - start > timeoutMs) throw new Error("Database not ready");
    await new Promise((r) => setTimeout(r, 50));
  }
}

export async function bootstrapAppData() {
  if (_appDataBootstrapped) return;
  _appDataBootstrapped = true;
  await loadActiveDay();
  try {
    await _cleanupFinanceCoherence(true);
  } catch (_) {
    /* intentionally ignored */
  }
  renderDashboard();
  renderList();
  renderSummary();
  renderSellPage();
}

// Imported variables are read-only, so other modules change these through setters.
export function setAppDbReady(value) {
  _appDbReady = value;
  return value;
}
