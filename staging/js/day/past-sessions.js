// Past session list, detail sheet and CSV export.

import {
  escapeHtml,
  fmt,
  fmtFullDate,
  fmtTime,
  todayDateStr,
} from "../core/format.js";
import { downloadCsv } from "../core/csv.js";
import { dbAll, dbGet } from "../db/store.js";
import { _historySaleDate } from "../sales/history-range.js";
import { _daySalesFigures } from "./business-day.js";
import { toast } from "../ui/dom.js";
import { BUSINESS_LEDGER_ACCOUNTS } from "../finance/ledger-config.js";
import { normalizeBusinessLedgerAccount } from "../finance/ledger-model.js";
import { buildBusinessLedgerData } from "../finance/ledger-data.js";
import {
  businessLedgerCashMovementTotals,
  businessLedgerCashMovementsForDay,
} from "../finance/day-cash-flow.js";
import { _unknownSalesLabel, _profitLabel } from "./day-totals.js";

export function closePastSessionSheet() {
  const s = document.getElementById("past-session-sheet");
  if (s) s.classList.remove("open");
}

/**
 * Another phone can upload its sales after a day was closed, so the figures come
 * from the sales themselves. Those saved at closing are used only without them.
 */
export function _withCurrentSales(day, daySales) {
  return daySales.length
    ? { ...day, ..._daySalesFigures(day.businessDate || day.business_date, daySales) }
    : day;
}

// ── PAST SESSIONS LIST ────────────────────────────────────────────────
export async function renderDaySessionsList() {
  const all = await dbAll("business_days");
  const today = todayDateStr();
  const past = all
    .filter(
      (d) =>
        (d.businessDate || d.business_date) !== today &&
        (d.status === "CLOSED" || d.status === "LOCKED"),
    )
    .sort((a, b) =>
      (b.businessDate || b.business_date || "").localeCompare(
        a.businessDate || a.business_date || "",
      ),
    );

  const list = document.getElementById("day-sessions-list");
  if (!list) return;

  if (!past.length) {
    list.innerHTML =
      '<div style="color:var(--on-surface-variant);font-size:var(--text-sm);padding:8px 0;">No past sessions yet</div>';
    return;
  }

  const salesByDate = new Map();
  for (const sale of await dbAll("sales")) {
    const date = _historySaleDate(sale);
    if (!salesByDate.has(date)) salesByDate.set(date, []);
    salesByDate.get(date).push(sale);
  }
  list.innerHTML = past
    .map((day) => {
      const s = _withCurrentSales(day, salesByDate.get(day.businessDate || day.business_date) || []);
      const revenueUnavailable =
        s.unknownRevenueCount > 0 ||
        (s.salesCount > 0 &&
          (s.revenue == null || !Number.isFinite(Number(s.revenue))));
      const profitUnavailable =
        s.unknownProfitCount > 0 ||
        (s.salesCount > 0 &&
          (s.profit == null || !Number.isFinite(Number(s.profit))));
      const profitColor = profitUnavailable
        ? "var(--on-surface-variant)"
        : (s.profit || 0) >= 0
          ? "var(--primary)"
          : "var(--error)";
      const revenueLabel = revenueUnavailable
        ? _unknownSalesLabel(s.unknownRevenueCount || 1)
        : fmt(s.revenue || 0);
      const profitLabel = profitUnavailable
        ? _profitLabel({ profit: s.profit, unknownProfit: s.unknownProfitCount || 1 }, fmt)
        : fmt(s.profit || 0);
      const locked = s.status === "LOCKED";
      return (
        '<div class="card" style="margin-bottom:8px;padding:16px;cursor:pointer;" onclick="viewPastSession(' +
        s.id +
        ')">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">' +
        "<div>" +
        '<div style="font-size:var(--text-md);font-weight:600;color:var(--on-surface);">' +
        fmtFullDate(s.businessDate || s.business_date) +
        "</div>" +
        '<div style="font-size:var(--text-xs);color:var(--on-surface-variant);font-family:var(--font);margin-top:2px;">' +
        (s.openedAt || s.opened_at ? fmtTime(s.openedAt || s.opened_at) : "-") +
        " to " +
        (s.closedAt || s.closed_at
          ? fmtTime(s.closedAt || s.closed_at)
          : "auto") +
        ((s.reopenedCount || s.reopened_count || 0) > 0
          ? " - Reopened " + (s.reopenedCount || s.reopened_count) + "x"
          : "") +
        "</div>" +
        "</div>" +
        (locked
          ? '<span style="font-size:var(--text-xs);background:var(--surface-container);color:var(--on-surface-variant);padding:2px 8px;border-radius:var(--radius-full);font-weight:600;"><i class="fa-solid fa-lock" style="margin-right:4px;"></i>Locked</span>'
          : '<span style="font-size:var(--text-xs);background:var(--warning-container);color:var(--warning);padding:2px 8px;border-radius:var(--radius-full);font-weight:600;"><i class="fa-solid fa-moon" style="margin-right:4px;"></i>Closed</span>') +
        "</div>" +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">' +
        '<div style="text-align:center;background:var(--surface-container);border-radius:var(--radius-sm);padding:8px 4px;"><div style="font-size:var(--text-md);font-weight:600;font-family:var(--font);color:var(--warning);">' +
        revenueLabel +
        '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);">Revenue</div></div>' +
        '<div style="text-align:center;background:var(--surface-container);border-radius:var(--radius-sm);padding:8px 4px;"><div style="font-size:var(--text-md);font-weight:600;font-family:var(--font);color:' +
        profitColor +
        ';">' +
        profitLabel +
        '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);">Profit</div></div>' +
        '<div style="text-align:center;background:var(--surface-container);border-radius:var(--radius-sm);padding:8px 4px;"><div style="font-size:var(--text-md);font-weight:600;font-family:var(--font);color:var(--primary);">' +
        (s.salesCount || 0) +
        '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);">Sales</div></div>' +
        "</div>" +
        (s.notes
          ? '<div style="margin-top:8px;font-size:var(--text-xs);color:var(--on-surface-variant);font-style:italic;">"' +
            escapeHtml(s.notes) +
            '"</div>'
          : "") +
        "</div>"
      );
    })
    .join("");
}

// ── View past session detail ──────────────────────────────────────────
async function viewPastSession(id) {
  try {
    const saved = await dbGet("business_days", id);
    if (!saved) {
      toast("Session not found", "err");
      return;
    }
    const savedDate = saved.businessDate || saved.business_date;
    const bday = _withCurrentSales(
      saved,
      (await dbAll("sales")).filter((sale) => _historySaleDate(sale) === savedDate),
    );
    const content = document.getElementById("past-session-content");
    const sheet = document.getElementById("past-session-sheet");
    if (!content || !sheet) {
      toast("Past session details are unavailable", "err");
      return;
    }

    const date = bday.businessDate || bday.business_date || "";
    const movements = await _pastSessionCashMovementsForDate(date);
    const totals = businessLedgerCashMovementTotals(movements);
    const revenueUnavailable =
      bday.unknownRevenueCount > 0 ||
      (bday.salesCount > 0 &&
        (bday.revenue == null || !Number.isFinite(Number(bday.revenue))));
    const profitUnavailable =
      bday.unknownProfitCount > 0 ||
      (bday.salesCount > 0 &&
        (bday.profit == null || !Number.isFinite(Number(bday.profit))));
    const revenue = revenueUnavailable
      ? _unknownSalesLabel(bday.unknownRevenueCount || 1)
      : fmt(bday.revenue || 0);
    const profit = profitUnavailable
      ? _profitLabel({ profit: bday.profit, unknownProfit: bday.unknownProfitCount || 1 }, fmt)
      : fmt(bday.profit || 0);
    const transactionRows = movements.length
      ? movements
          .map(({ entry, movement, amount }) => {
            const account =
              entry.ledgerType === "account_transfer"
                ? (BUSINESS_LEDGER_ACCOUNTS[
                    normalizeBusinessLedgerAccount(entry.fromAccount)
                  ] || "Unassigned") +
                  " → " +
                  (BUSINESS_LEDGER_ACCOUNTS[
                    normalizeBusinessLedgerAccount(entry.toAccount)
                  ] || "Unassigned")
                : BUSINESS_LEDGER_ACCOUNTS[entry.account] ||
                  entry.account ||
                  "Unassigned";
            const title = entry.label || "Business transaction";
            const details = [entry.cashFlowType, entry.description]
              .filter(Boolean)
              .join(" · ");
            const sign =
              movement === 0
                ? "↔ "
                : movement > 0
                  ? "+ "
                  : "− ";
            const color =
              movement > 0
                ? "var(--primary)"
                : movement < 0
                  ? "var(--error)"
                  : "var(--on-surface-variant)";
            return (
              '<div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:start;padding:8px 0;border-bottom:1px solid var(--outline-variant);">' +
              '<div style="min-width:0;"><div style="font-size:var(--text-xs);font-weight:600;">' +
              escapeHtml(title) +
              '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);overflow-wrap:anywhere;">' +
              escapeHtml(details || account) +
              (details ? " · " + escapeHtml(account) : "") +
              "</div></div>" +
              '<div style="font-size:var(--text-xs);font-family:var(--font);font-weight:600;color:' +
              color +
              ';">' +
              sign +
              fmt(amount) +
              "</div></div>"
            );
          })
          .join("")
      : '<div style="padding:12px 0;color:var(--on-surface-variant);font-size:var(--text-xs);">No cash movements recorded for this session.</div>';

    content.innerHTML =
      '<div style="padding:4px 0;">' +
      '<div style="font-size:var(--text-xl);font-weight:600;margin-bottom:4px;">' +
      escapeHtml(fmtFullDate(date)) +
      "</div>" +
      '<div style="font-size:var(--text-xs);color:var(--on-surface-variant);margin-bottom:12px;">' +
      (bday.status === "LOCKED" ? "Locked" : "Closed") +
      " · " +
      (bday.salesCount || 0) +
      " sales · Revenue " +
      escapeHtml(revenue) +
      " · Profit " +
      escapeHtml(profit) +
      "</div>" +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px;">' +
      '<div style="background:var(--primary-container);border-radius:var(--radius-md);padding:12px;text-align:center;"><div style="font-size:var(--text-md);font-weight:600;color:var(--primary);font-family:var(--font);">+' +
      fmt(totals.moneyIn) +
      '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);">Cash In</div></div>' +
      '<div style="background:var(--error-container);border-radius:var(--radius-md);padding:12px;text-align:center;"><div style="font-size:var(--text-md);font-weight:600;color:var(--error);font-family:var(--font);">−' +
      fmt(totals.moneyOut) +
      '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);">Cash Out</div></div>' +
      "</div>" +
      '<div style="font-size:var(--text-sm);font-weight:600;margin-bottom:2px;">Cash movements</div>' +
      '<div style="font-size:var(--text-xs);color:var(--on-surface-variant);margin-bottom:4px;">Cash, Till, and M-Pesa transactions for this business date.</div>' +
      transactionRows +
      "</div>";

    const exportButton = document.getElementById("export-day-btn");
    if (exportButton)
      exportButton.onclick = () => exportPastSessionTransactions(date);
    sheet.classList.add("open");
  } catch (error) {
    console.error("[viewPastSession]", error);
    toast("Could not load past session: " + error.message, "err");
  }
}
window.viewPastSession = viewPastSession;

async function _pastSessionCashMovementsForDate(date) {
  const [finances, sales, customerTransactions] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
  ]);
  const entries = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
  ).entries;
  return businessLedgerCashMovementsForDay(entries, date);
}

async function exportPastSessionTransactions(date) {
  try {
    const movements = await _pastSessionCashMovementsForDate(date);
    const rows = [
      ["Date", "Transaction", "Details", "Account", "Amount", "Pool impact"],
      ...movements.map(({ entry, movement, amount }) => {
        const account =
          entry.ledgerType === "account_transfer"
            ? (BUSINESS_LEDGER_ACCOUNTS[
                normalizeBusinessLedgerAccount(entry.fromAccount)
              ] || "Unassigned") +
              " to " +
              (BUSINESS_LEDGER_ACCOUNTS[
                normalizeBusinessLedgerAccount(entry.toAccount)
              ] || "Unassigned")
            : BUSINESS_LEDGER_ACCOUNTS[entry.account] ||
              entry.account ||
              "Unassigned";
        const details = [entry.cashFlowType, entry.description]
          .filter(Boolean)
          .join(" · ");
        const poolImpact =
          movement === 0 ? "0 (internal transfer)" : String(movement);
        return [
          date,
          entry.label || "Business transaction",
          details,
          account,
          amount,
          poolImpact,
        ];
      }),
    ];
    downloadCsv(
      "past-session-transactions-" + String(date || "session").replace(/[^0-9-]/g, "") + ".csv",
      rows,
    );
    toast("Past session transactions exported", "ok");
  } catch (error) {
    console.error("[exportPastSessionTransactions]", error);
    toast("Could not export past session: " + error.message, "err");
  }
}
