// Tracks database readiness and loads the first screens.

import { db } from "../db/connection.js?build=8a9d7e993974";
import { renderList } from "../inventory/stock-list.js?build=8a9d7e993974";
import { renderSellPage } from "../sales/sell-page.js?build=8a9d7e993974";
import { startBooks } from "../finance/books.js?build=8a9d7e993974";
import { renderDashboard, renderSummary } from "../reports/dashboard.js?build=8a9d7e993974";
import { loadActiveDay } from "../day/business-day.js?build=8a9d7e993974";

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
