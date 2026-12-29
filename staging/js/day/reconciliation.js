// Opening balances, closing count and day reconciliation.

import { requirePermission } from "../auth/access.js";
import { once } from "../ui/once.js";
import { fmt, fmtFullDate, todayDateStr, money } from "../core/format.js";
import { dbAll, dbDelete, dbPut } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { Input, Validate } from "../ui/validation.js";
import { _historySaleDate } from "../sales/history-range.js";
import {
  _businessLedgerCashFlowsForDay,
  _businessLedgerTotalsForDay,
} from "../finance/day-cash-flow.js";
import {
  _businessDayPaymentTotals,
  _businessDaySalesTotals,
  _unknownSalesLabel,
  _profitLabel,
} from "./day-totals.js";
import {
  activeDay,
  createDayRecord,
  getBusinessDay,
  loadActiveDay,
  rollOverDay,
  setActiveDay,
} from "./business-day.js";
import { renderDaySessionsList } from "./past-sessions.js";
import { scheduleSync } from "../sync/scheduler.js";

// ═══════════════════════════════════════════════════════════
// DAY RECONCILIATION - FLOW CONTROLLER
// Steps keyed by date in localStorage:
//   no data        to step: open  (show Open Day btn)
//   opened_only    to step: opening_form (show opening balances form)
//   opening_locked to step: close_btn (show Close Day btn)
//   closing_form   to step: closing_form (show closing form)
//   reconciled     to step: reconciled (insights only)
// ═══════════════════════════════════════════════════════════

const DAY_RECON_KEY = (date) => "mgs_recon_" + date;
const _dayReconMigrationStarted = new Set();

export function _getDayRecon(date) {
  try {
    const local = JSON.parse(
      localStorage.getItem(DAY_RECON_KEY(date)) || "null",
    );
    const dayDate = activeDay?.businessDate || activeDay?.business_date;
    if (local) {
      if (dayDate === date && !activeDay.reconciliation) {
        activeDay.reconciliation = local;
        if (!_dayReconMigrationStarted.has(date)) {
          _dayReconMigrationStarted.add(date);
          dbPut("business_days", activeDay).catch((error) => {
            console.error("[day-reconciliation] migration failed", error);
            toast(
              "Reconciliation is saved locally; cloud sync migration failed",
              "err",
            );
          });
        }
      }
      return local;
    }
    return dayDate === date ? activeDay.reconciliation || null : null;
  } catch (e) {
    console.error("[day-reconciliation] local state could not be read", e);
    return null;
  }
}
export function _saveDayRecon(date, data) {
  try {
    localStorage.setItem(DAY_RECON_KEY(date), JSON.stringify(data));
  } catch (error) {
    console.error("[day-reconciliation] local state could not be saved", error);
    toast("Could not save reconciliation on this device", "err");
    return;
  }
  const dayDate = activeDay?.businessDate || activeDay?.business_date;
  if (dayDate === date) {
    activeDay.reconciliation = data;
    activeDay.reconciliationUpdatedAt = new Date().toISOString();
    dbPut("business_days", activeDay).catch((error) => {
      console.error("[day-reconciliation] cloud queue update failed", error);
      toast("Reconciliation is saved on this device; sync failed", "err");
    });
  }
}
function _clearDayRecon(date) {
  localStorage.removeItem(DAY_RECON_KEY(date));
  const dayDate = activeDay?.businessDate || activeDay?.business_date;
  if (dayDate === date) {
    activeDay.reconciliation = null;
    activeDay.reconciliationUpdatedAt = new Date().toISOString();
    dbPut("business_days", activeDay).catch((error) => {
      console.error("[day-reconciliation] clear sync failed", error);
      toast("Reconciliation was cleared locally; sync failed", "err");
    });
  }
}

async function _clearDayReconciliationEntries(date) {
  const finances = await dbAll("finances");
  for (const entry of finances) {
    if (
      entry.type === "reconciliation" &&
      (entry.date || "").slice(0, 10) === date
    )
      await dbDelete("finances", entry.id);
  }
}

// ── initCloseDay: show closing form ─────────────────────────────
async function initCloseDay() {
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today)
    await loadActiveDay();
  if (
    !activeDay ||
    (activeDay.businessDate || activeDay.business_date) !== today ||
    activeDay.status !== "OPEN"
  ) {
    toast("Today's business day is not open.", "err");
    return;
  }
  const data = _getDayRecon(today) || {};
  _saveDayRecon(today, { ...data, step: "closing_form" });
  _clearClosingInputsOnly();
  renderDayState();
}
window.initCloseDay = initCloseDay;

// ── cancelCloseDay (from closing form Cancel btn) ────────────────
export function cancelCloseDay() {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  const data = _getDayRecon(today) || {};
  _saveDayRecon(today, { ...data, step: "opening_locked" });
  renderDayState();
}
window.cancelCloseDay = cancelCloseDay;

// ── Render locked opening summary ───────────────────────────────
function _renderOpeningSummary(data) {
  if (!data || !data.opening) return;
  const o = data.opening;
  const values = [
    ["day-opening-cash", o.cash || 0],
    ["day-opening-till", o.till || 0],
    ["day-opening-mpesa", o.mpesa || 0],
  ];
  for (const [id, value] of values) {
    const el = document.getElementById(id);
    if (el) el.value = String(value);
  }
  const total = document.getElementById("day-opening-total");
  if (total) total.textContent = fmt(o.total || 0);
}

/** Every movement of the day's money, so the lines always add up to the net. */
function _cashLines(closing, net) {
  const lines = [
    ["Sales paid in cash, M-Pesa or till", closing.salesCash],
    ["Injected", closing.injected],
    ["Stock bought", closing.stockCash],
    ["Expenses, wages, rent and damages", -(closing.expenses || 0)],
    ["Withdrawn or personal use", -(closing.withdrawn || 0)],
  ].filter(([, amount]) => Number(amount));
  // Days reconciled by older versions did not store sales and stock.
  if (closing.salesCash === undefined) return lines;
  const other = money(net - lines.reduce((sum, [, amount]) => sum + amount, 0));
  if (other) lines.push(["Other", other]);
  return lines;
}

// ── Render reconcile insights ────────────────────────────────────
function _renderReconcileInsights(data, today) {
  const el = document.getElementById("day-reconcile-insights");
  if (!el || !data || !data.closing) return;
  const cl = data.closing;
  const sy = data.system;
  const an = data.analysis || {};
  const usesLedgerNetMove =
    an.ledgerNetMove !== null &&
    an.ledgerNetMove !== undefined &&
    Number.isFinite(Number(an.ledgerNetMove));
  const ledgerNetMove = usesLedgerNetMove ? Number(an.ledgerNetMove) : 0;
  if (an.correctDay == null && an.correct != null) an.correctDay = an.correct;
  if (an.actualDay == null && an.exact != null) an.actualDay = an.exact;
  if (an.variance == null && an.correctDay != null)
    an.variance = (an.actualDay || 0) - (an.correctDay || 0);
  an.netMove = an.netMove ?? 0;
  an.opTotal = an.opTotal ?? 0;

  const absV = Math.abs(an.variance || 0);
  const isOk = absV <= 5;
  const isWn = !isOk && absV <= 300;
  const vc = isOk ? "var(--primary)" : isWn ? "var(--warning)" : "var(--error)";
  const profitLabel = _profitLabel(
    { profit: sy.sysTotalProf, unknownProfit: sy.unknownProfitCount || 0 },
    fmt,
  );
  const marginLabel = sy.margin == null ? "N/A" : sy.margin.toFixed(1) + "%";
  const ins = [];
  const expectedBreakdown =
    "Opening " +
    fmt(an.opTotal) +
    (usesLedgerNetMove
      ? " + Ledger cash movement " +
        (ledgerNetMove >= 0 ? "+" : "") +
        fmt(ledgerNetMove)
      : " + Sales " + fmt(sy.sysTotalRev));
  const actualBreakdown =
    (usesLedgerNetMove
      ? ""
      : "Injected " + fmt(cl.injected) + " + ") +
    "Cash " +
    fmt(cl.cash) +
    " + Till " +
    fmt(cl.till) +
    " + M-Pesa " +
    fmt(cl.mpesa) +
    (usesLedgerNetMove
      ? ""
      : " + Expenses " +
        fmt(cl.expenses) +
        " + Withdrawn " +
        fmt(cl.withdrawn));
  ins.push({
    c: "rc-info",
    t:
      '<div class="rc-insight-breakdown">' +
      '<div class="rc-insight-line"><div><div class="rc-insight-label">Should Have</div><div class="rc-insight-detail">' +
      expectedBreakdown +
      '</div></div><strong class="rc-insight-total">' +
      fmt(an.correctDay) +
      "</strong></div>" +
      '<div class="rc-insight-divider"></div>' +
      '<div class="rc-insight-line"><div><div class="rc-insight-label">Actually Have</div><div class="rc-insight-detail">' +
      actualBreakdown +
      '</div></div><strong class="rc-insight-total">' +
      fmt(an.actualDay) +
      "</strong></div></div>",
  });
  if (isOk) {
    ins.push({
      c: "rc-ok",
      t: "Perfect - every shilling accounted for!",
    });
  } else if (an.variance > 0) {
    ins.push({
      c: "rc-warn",
      t:
        "Surplus of " +
        fmt(an.variance) +
        ". More cash than expected. Check for unrecorded injection, or a deposit not captured.",
    });
  } else {
    ins.push({
      c: "rc-bad",
      t:
        "Short by " +
        fmt(absV) +
        ". Less money than expected. Count again, then check for an expense or withdrawal that was not recorded.",
    });
  }
  if (
    cl.expenses > 0 &&
    sy.sysTotalRev > 0 &&
    cl.expenses > sy.sysTotalRev * 0.35
  )
    ins.push({
      c: "rc-warn",
      t:
        "Expenses (" +
        fmt(cl.expenses) +
        ") are " +
        ((cl.expenses / sy.sysTotalRev) * 100).toFixed(0) +
        "% of revenue - high for today.",
    });
  if (sy.margin != null && sy.margin < 10 && sy.sysTotalRev > 0)
    ins.push({
      c: "rc-warn",
      t: "Low margin: " + sy.margin.toFixed(1) + "%. Review prices or costs.",
    });
  else if (sy.margin != null && sy.margin >= 30 && sy.sysTotalRev > 0)
    ins.push({
      c: "rc-ok",
      t: "Great margin: " + sy.margin.toFixed(1) + "%!",
    });
  if (an.netMove < 0)
    ins.push({
      c: "rc-bad",
      t:
        "Net movement is negative (" +
        fmt(an.netMove) +
        "). More money left counted accounts than entered them today.",
    });
  if (sy.salesCount === 0)
    ins.push({ c: "rc-warn", t: "No sales recorded today." });

  el.innerHTML =
    '<div class="day-section-label">Today Summary</div>' +
    '<div style="border:1px solid var(--outline-variant);border-radius:var(--radius-lg);overflow:hidden;margin-bottom:8px;">' +
    '<div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;text-align:center;background:var(--surface);">' +
    '<div style="padding:12px 4px;border-right:1px solid var(--outline-variant);"><div style="font-size:var(--text-lg);font-weight:600;font-family:var(--font);color:var(--primary);">' +
    sy.salesCount +
    '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);font-weight:600;text-transform:none;margin-top:2px;">Sales</div></div>' +
    '<div style="padding:12px 4px;border-right:1px solid var(--outline-variant);"><div style="font-size:var(--text-sm);font-weight:600;font-family:var(--font);color:var(--primary);">' +
    fmt(sy.sysTotalRev) +
    '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);font-weight:600;text-transform:none;margin-top:2px;">Revenue</div></div>' +
    '<div style="padding:12px 4px;border-right:1px solid var(--outline-variant);"><div style="font-size:var(--text-sm);font-weight:600;font-family:var(--font);color:var(--primary);">' +
    profitLabel +
    '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);font-weight:600;text-transform:none;margin-top:2px;">Profit</div></div>' +
    '<div style="padding:12px 4px;"><div style="font-size:var(--text-sm);font-weight:600;font-family:var(--font);color:var(--primary);">' +
    marginLabel +
    '</div><div style="font-size:var(--text-xs);color:var(--on-surface-variant);font-weight:600;text-transform:none;margin-top:2px;">Margin</div></div>' +
    "</div>" +
    _cashLines(cl, an.netMove)
      .map(
        ([label, amount]) =>
          '<div style="display:flex;justify-content:space-between;padding:8px 12px;border-top:1px solid var(--outline-variant);font-size:var(--text-xs);background:var(--surface);"><span>' +
          label +
          '</span><span style="font-weight:600;color:' +
          (amount > 0 ? "var(--primary)" : "var(--error)") +
          ';">' +
          (amount > 0 ? "+" : "-") +
          fmt(Math.abs(amount)) +
          "</span></div>",
      )
      .join("") +
    '<div style="display:flex;justify-content:space-between;padding:8px 12px;border-top:1px solid var(--outline-variant);background:var(--surface-container);font-size:var(--text-xs);font-weight:600;">' +
    '<span style="color:var(--primary);">Net Cash Movement</span>' +
    '<span style="font-family:var(--font);color:' +
    (an.netMove >= 0 ? "var(--primary)" : "var(--error)") +
    ';">' +
    (an.netMove >= 0 ? "+" : "") +
    fmt(an.netMove) +
    "</span>" +
    "</div>" +
    "</div>" +
    '<div class="day-section-label">Day Money Check</div>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">' +
    '<div style="background:var(--surface-container);border:1px solid var(--outline-variant);border-radius:var(--radius-lg);padding:12px 16px;">' +
    '<div style="font-size:var(--text-xs);font-weight:600;color:var(--on-surface-variant);text-transform:none;letter-spacing:normal;margin-bottom:8px;">Should Have</div>' +
    '<div style="font-size:var(--text-xs);color:var(--on-surface-variant);line-height:2;margin-bottom:8px;">' +
    "Opening: <b>" +
    fmt(an.opTotal) +
    "</b>" +
    (usesLedgerNetMove
      ? "<br>+ Ledger cash movement: <b>" +
        (ledgerNetMove >= 0 ? "+" : "") +
        fmt(ledgerNetMove) +
        "</b>"
      : "<br>+ Sales: <b>" + fmt(sy.sysTotalRev) + "</b>") +
    "</div>" +
    '<div style="font-size:var(--text-xl);font-weight:600;font-family:var(--font);color:var(--primary);border-top:1px solid var(--outline-variant);padding-top:8px;">' +
    fmt(an.correctDay) +
    "</div>" +
    "</div>" +
    '<div style="background:' +
    (isOk ? "var(--primary-container)" : isWn ? "var(--warning-container)" : "var(--error-container)") +
    ";border:1.5px solid " +
    (isOk ? "var(--outline-variant)" : isWn ? "var(--outline-variant)" : "var(--outline-variant)") +
    ';border-radius:var(--radius-lg);padding:12px 14px;">' +
    '<div style="font-size:var(--text-xs);font-weight:600;color:var(--on-surface-variant);text-transform:none;letter-spacing:normal;margin-bottom:8px;">Actually Have</div>' +
    '<div style="font-size:var(--text-xs);color:var(--on-surface-variant);line-height:2;margin-bottom:8px;">' +
    (usesLedgerNetMove
      ? ""
      : cl.injected > 0
        ? "Injected: <b>" + fmt(cl.injected) + "</b><br>"
        : "") +
    "Cash: <b>" +
    fmt(cl.cash) +
    "</b><br>Till: <b>" +
    fmt(cl.till) +
    "</b><br>M-Pesa: <b>" +
    fmt(cl.mpesa) +
    "</b>" +
    (usesLedgerNetMove
      ? ""
      : (cl.expenses > 0
          ? "<br>Expenses: <b>" + fmt(cl.expenses) + "</b>"
          : "") +
        (cl.withdrawn > 0
          ? "<br>Withdrawn: <b>" + fmt(cl.withdrawn) + "</b>"
          : "")) +
    "</div>" +
    '<div style="font-size:var(--text-xl);font-weight:600;font-family:var(--font);color:' +
    vc +
    ";border-top:1px solid " +
    (isOk ? "var(--outline-variant)" : isWn ? "var(--outline-variant)" : "var(--outline-variant)") +
    ';padding-top:8px;">' +
    fmt(an.actualDay) +
    "</div>" +
    "</div>" +
    "</div>" +
    '<div class="day-section-label">Insights</div>' +
    ins
      .map(
        (i) =>
          '<div class="' +
          i.c +
          ' rc-insight">' +
          i.t +
          "</div>",
      )
      .join("") +
    '<div style="text-align:center;font-size:var(--text-xs);color:var(--on-surface-variant);padding:8px 0;">Reconciled at ' +
    new Date(data.reconciledAt || 0).toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi",
      hour: "2-digit",
      minute: "2-digit",
    }) +
    "</div>";
}

// ── Auto-close at 11:59 PM ───────────────────────────────────────
function _clearClosingInputsOnly() {
  ["cl-cash", "cl-till", "cl-mpesa"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
}

function _clearOpeningInputsOnly(opening) {
  const values = {
    "op-cash": opening?.cash ?? "",
    "op-till": opening?.till ?? "",
    "op-mpesa": opening?.mpesa ?? "",
    "day-opening-cash": opening?.cash ?? 0,
    "day-opening-till": opening?.till ?? 0,
    "day-opening-mpesa": opening?.mpesa ?? 0,
  };
  for (const [id, value] of Object.entries(values)) {
    const el = document.getElementById(id);
    if (el) el.value = String(value);
  }
}

export let renderDayState;
renderDayState = function () {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  const titleEl = document.getElementById("day-banner-title");
  const subEl = document.getElementById("day-banner-sub");
  const statusEl = document.getElementById("day-business-status");
  if (titleEl) titleEl.textContent = fmtFullDate(today);
  if (subEl) subEl.textContent = today;

  const data = _getDayRecon(today);
  const isOpen = activeDay && activeDay.status === "OPEN";
  if (statusEl) {
    const status = activeDay?.status || "NOT OPEN";
    statusEl.textContent = status;
    statusEl.className =
      "day-status-pill" +
      (status === "OPEN" ? " is-open" : status === "CLOSED" ? " is-closed" : "");
  }
  const step = data ? data.step : isOpen ? "opening_form" : "open";
  const closed = activeDay?.status === "CLOSED";
  const reopen = document.getElementById("day-step-open");
  const closeButton = document.getElementById("day-close-btn");
  if (closeButton) closeButton.hidden = !isOpen;
  const isEditingOpening = step === "opening_form" && !!(data && data.opening);

  ["open", "opening-form", "reconciled"].forEach(
    (s) => {
      const el = document.getElementById("day-step-" + s);
      if (el) el.style.display = "none";
    },
  );
  const openLocked = document.getElementById("day-opening-locked");
  if (openLocked) openLocked.style.display = "none";
  for (const id of [
    "day-opening-cash",
    "day-opening-till",
    "day-opening-mpesa",
  ]) {
    const input = document.getElementById(id);
    if (input) input.disabled = !isEditingOpening;
  }
  const unlockButton = document.getElementById("day-opening-unlock-btn");
  if (unlockButton) unlockButton.style.display = isEditingOpening ? "none" : "";
  const lockButton = document.getElementById("day-opening-lock-btn");
  if (lockButton) lockButton.style.display = isEditingOpening ? "" : "none";
  const reconcileFields = document.getElementById("day-reconcile-fields");
  if (reconcileFields) reconcileFields.style.display = "none";

  if (isEditingOpening) {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    _clearOpeningInputsOnly(data.opening);
    const summary = document.getElementById("day-financial-summary");
    if (summary) summary.open = true;
  } else if (step === "reconciled") {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    const el = document.getElementById("day-step-reconciled");
    if (el) el.style.display = "";
    _renderReconcileInsights(data, today);
  } else if (step === "closing_form") {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    if (reconcileFields) reconcileFields.style.display = "";
  } else if (step === "opening_locked" || (data && data.opening)) {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    if (reconcileFields) reconcileFields.style.display = "";
  } else if (step === "opening_form" || isOpen) {
    const el = document.getElementById("day-step-opening-form");
    if (el) el.style.display = "";
    _clearOpeningInputsOnly(data && data.opening);
  } else {
    const el = document.getElementById("day-step-open");
    if (el) el.style.display = "";
  }
  if (closed && reopen) reopen.style.display = "";
};
window.renderDayState = renderDayState;

let lockOpeningBalances;
lockOpeningBalances = once(async function () {
  if (!requirePermission("money")) return;
  if (activeDay && (activeDay.businessDate || activeDay.business_date) !== todayDateStr()) {
    await rollOverDay();
    toast("A new day has started. Enter today's opening balances.", "err");
    return;
  }
  if (!activeDay) {
    const today = todayDateStr();
    let bday = await getBusinessDay(today);
    if (!bday) bday = await createDayRecord(today);
    setActiveDay(bday);
  }
  const today = activeDay.businessDate || activeDay.business_date;
  const currentRecon = _getDayRecon(today);
  const inputPrefix = currentRecon && currentRecon.opening
    ? "day-opening-"
    : "op-";
  const cashRaw = Input.money(inputPrefix + "cash");
  const tillRaw = Input.money(inputPrefix + "till");
  const mpesaRaw = Input.money(inputPrefix + "mpesa");
  if (!Validate.dayOpening(cashRaw, tillRaw, mpesaRaw)) return;
  const [cash, till, mpesa] = Input.moneyZero(cashRaw, tillRaw, mpesaRaw);
  _saveDayRecon(today, {
    step: "opening_locked",
    date: today,
    lockedAt: new Date().toISOString(),
    opening: { cash, till, mpesa, total: cash + till + mpesa },
  });
  toast("Opening balances saved", "ok");
  renderDayState();
});
window.lockOpeningBalances = lockOpeningBalances;

let unlockOpeningBalances;
unlockOpeningBalances = async function () {
  if (!requirePermission("money")) return;
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's opening balances.", "err");
    return;
  }
  if (!activeDay || activeDay.status !== "OPEN") {
    toast("Today's business day must be open to unlock opening balances.", "err");
    return;
  }
  const data = _getDayRecon(today);
  if (!data || !data.opening) {
    toast("No locked opening balances to unlock.", "err");
    return;
  }
  if (
    !confirm(
      "Unlock today's opening balances? Any closing reconciliation will be cleared, and the business day will remain open.",
    )
  )
    return;

  _saveDayRecon(today, {
    step: "opening_form",
    date: today,
    opening: data.opening,
  });
  await _clearDayReconciliationEntries(today);
  _clearClosingInputsOnly();
  toast("Opening balances unlocked. You can edit them now.", "ok");
  renderDayState();
};
window.unlockOpeningBalances = unlockOpeningBalances;

let reconcileDay;
reconcileDay = once(async function () {
  if (!requirePermission("money")) return;
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    renderDayState();
    toast(
      "The business date changed. Review today's closing details and retry.",
      "err",
    );
    return;
  }
  if (!activeDay || activeDay.status !== "OPEN") {
    toast("Today's business day is not open.", "err");
    return;
  }
  const data = _getDayRecon(today);
  if (!data || !data.opening) {
    toast("Record opening balances first", "err");
    return;
  }

  const cashRaw = Input.money("cl-cash");
  const tillRaw = Input.money("cl-till");
  const mpesaRaw = Input.money("cl-mpesa");

  if (!Validate.dayClosingPhysical(cashRaw, tillRaw, mpesaRaw)) return;

  const [cash, till, mpesa] = Input.moneyZero(cashRaw, tillRaw, mpesaRaw);

  const [ledgerTotals, cashFlows] = await Promise.all([
    _businessLedgerTotalsForDay(today),
    _businessLedgerCashFlowsForDay(today),
  ]);
  const injected = ledgerTotals.injection || 0;
  const expenses = ledgerTotals.expense || 0;
  const withdrawn = ledgerTotals.withdrawal || 0;
  const ledgerNetMove = cashFlows.net;

  const allSales = await dbAll("sales");
  const daySales = allSales.filter((s) => _historySaleDate(s) === today);

  const dayTotals = _businessDaySalesTotals(daySales);
  if (dayTotals.unknownRevenue > 0) {
    toast(
      `Cannot reconcile: ${_unknownSalesLabel(dayTotals.unknownRevenue)}. Add a sale price or revenue first.`,
      "err",
    );
    return;
  }
  const sysCashRev = _businessDayPaymentTotals(daySales, "cash").revenue;
  const sysMpesaRev = _businessDayPaymentTotals(daySales, "mpesa").revenue;
  const sysTillRev = _businessDayPaymentTotals(daySales, "till").revenue;
  const sysTotalRev = dayTotals.revenue;
  const sysTotalProf = dayTotals.profit;
  const salesCount = daySales.length;
  const margin =
    dayTotals.unknownProfit > 0
      ? null
      : sysTotalRev > 0
        ? (sysTotalProf / sysTotalRev) * 100
        : 0;

  // Reconciliation checks the
  // day's TOTAL money, not per-pocket - cash/till/mpesa balances shift
  // around between each other during the day (e.g. topping up M-Pesa
  // float), so a per-pocket comparison would flag normal transfers.
  const opTotal =
    (data.opening.cash || 0) +
    (data.opening.till || 0) +
    (data.opening.mpesa || 0);
  const correctDay = money(opTotal + ledgerNetMove);
  const actualDay = money(cash + till + mpesa);
  const variance = money(actualDay - correctDay);
  const netMove = ledgerNetMove;

  if (
    todayDateStr() !== today ||
    (activeDay.businessDate || activeDay.business_date) !== today
  ) {
    await loadActiveDay();
    renderDayState();
    toast(
      "The business date changed. Review today's closing details and retry.",
      "err",
    );
    return;
  }
  _saveDayRecon(today, {
    step: "reconciled",
    date: today,
    lockedAt: data.lockedAt,
    opening: data.opening,
    reconciledAt: new Date().toISOString(),
    closing: {
      salesCash: cashFlows.sales,
      stockCash: cashFlows.stock,
      injected,
      cash,
      till,
      mpesa,
      expenses,
      withdrawn,
    },
    system: {
      sysCashRev,
      sysMpesaRev,
      sysTillRev,
      sysTotalRev,
      sysTotalProf,
      unknownProfitCount: dayTotals.unknownProfit,
      salesCount,
      margin,
    },
    analysis: {
      opTotal,
      correctDay,
      actualDay,
      variance,
      netMove,
      ledgerNetMove,
    },
  });

  scheduleSync();
  toast("Money count saved. Close the day when you stop selling.", "ok");
  renderDayState();
  renderDaySessionsList();
});
window.reconcileDay = reconcileDay;

let dayStartOver;
dayStartOver = async function () {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  if (
    !confirm(
      "Unlock today's closing balances and clear the reconciliation?\n\nOpening balances will be kept and the business day will remain open.",
    )
  )
    return;
  const data = _getDayRecon(today);
  if (data && data.opening) {
    _saveDayRecon(today, {
      step: "closing_form",
      date: today,
      lockedAt: data.lockedAt,
      opening: data.opening,
    });
  } else {
    _clearDayRecon(today);
  }
  await _clearDayReconciliationEntries(today);
  toast("Closing balances unlocked - the business day remains open", "");
  _clearClosingInputsOnly();
  renderDayState();
};
window.dayStartOver = dayStartOver;
