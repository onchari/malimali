// Tracks database readiness and loads the first screens.

import { db } from "../db/connection.js?build=b260b2199a62";
import { renderList } from "../inventory/stock-list.js?build=b260b2199a62";
import { renderSellPage } from "../sales/sell-page.js?build=b260b2199a62";
import { startBooks } from "../finance/books.js?build=b260b2199a62";
import { renderDashboard, renderSummary } from "../reports/dashboard.js?build=b260b2199a62";
import { loadActiveDay } from "../day/business-day.js?build=b260b2199a62";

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
  startBooks().catch((error) => console.error("[books]", error));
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
