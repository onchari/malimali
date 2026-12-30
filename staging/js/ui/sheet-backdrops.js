// Closes bottom sheets when their backdrop is tapped.

import { closeWishlistDetail } from "../wishlist/detail.js?build=8a9d7e993974";
import { closePastSessionSheet } from "../day/past-sessions.js?build=8a9d7e993974";
import { cancelCloseDay } from "../day/business-day.js?build=8a9d7e993974";

// ═══════════════════════════════════════════════════════════
// DELETE SALE
// ═══════════════════════════════════════════════════════════
// DAY REPORT EXPORT
// ═══════════════════════════════════════════════════════════

// ===== CLOSE SHEET ON BACKDROP =====
const _wishDetailSheet = document.getElementById("wishlist-detail-sheet");
if (_wishDetailSheet)
  _wishDetailSheet.addEventListener("click", function (e) {
    if (e.target === this) closeWishlistDetail();
  });
const _daySummarySheet = document.getElementById("day-summary-sheet");
if (_daySummarySheet)
  _daySummarySheet.addEventListener("click", function (e) {
    if (e.target === this) cancelCloseDay();
  });
const _pastSessionSheet = document.getElementById("past-session-sheet");
if (_pastSessionSheet)
  _pastSessionSheet.addEventListener("click", function (e) {
    if (e.target === this) closePastSessionSheet();
  });
