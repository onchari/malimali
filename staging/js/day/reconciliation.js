// Counting the money: at the start of the day, and before closing it.
//
// Every count is a record of its own (kind "moneycount"), so a second count
// never erases the first. The day's shared record keeps a copy of the last one
// for phones with an older version. Nothing about a count is kept only on one
// phone. What is short or over is never saved: the books work it out from the
// counts, so it stays right when another phone's sales arrive later.

import { askYesNo } from "../ui/ask.js?build=bd037c5a621a";
import { requirePermission } from "../auth/access.js?build=bd037c5a621a";
import { escapeHtml, fmt, fmtFullDate, fmtN, fmtTime, money, todayDateStr } from "../core/format.js?build=bd037c5a621a";
import { commit } from "../db/commit.js?build=bd037c5a621a";
import { once } from "../ui/once.js?build=bd037c5a621a";
import { toast } from "../ui/dom.js?build=bd037c5a621a";
import { showFormSheet } from "../ui/form-sheet.js?build=bd037c5a621a";
import { Input, Validate } from "../ui/validation.js?build=bd037c5a621a";
import { managerAgrees, moneyLimits } from "../finance/ask-money.js?build=bd037c5a621a";
import { loadBooks, entriesBetween, profitOf } from "../finance/books.js?build=bd037c5a621a";
import { BUSINESS_LEDGER_ACCOUNTS } from "../finance/ledger-config.js?build=bd037c5a621a";
import { COUNTED_ACCOUNTS } from "../finance/ledger-data.js?build=bd037c5a621a";
import { RECORD_STORE, newRecordId, putRecord } from "../records/store.js?build=bd037c5a621a";
import { activeDay, createDayRecord, getBusinessDay, loadActiveDay, rollOverDay, setActiveDay } from "./business-day.js?build=bd037c5a621a";
import { dayMoney, missingTransfer, pool } from "./day-money.js?build=bd037c5a621a";
import { countSales } from "../sales/sale-values.js?build=bd037c5a621a";
import { _historySaleDate } from "../sales/history-range.js?build=bd037c5a621a";
import { _profitLabel, _businessDaySalesTotals } from "./day-totals.js?build=bd037c5a621a";
import { renderDaySessionsList } from "./past-sessions.js?build=bd037c5a621a";
import { updateDayLiveStats } from "./day-view.js?build=bd037c5a621a";

const dateOf = (day) => day?.businessDate || day?.business_date || "";

/** What was counted on the open day, from its shared record. */
export function _getDayRecon(date) {
  return dateOf(activeDay) === date ? activeDay.reconciliation || null : null;
}

// Which form is open. Only this screen needs to know, so it is not saved.
let countForm = "";
export const closeMoneyForms = () => {
  countForm = "";
};

/** Save a count and the day's copy of it together. */
async function saveCount(date, count, reconciliation) {
  const id = newRecordId("moneycount");
  const now = new Date().toISOString();
  const day = await commit(["business_days", RECORD_STORE], async (t) => {
    const record = (await t.all("business_days")).find((entry) => dateOf(entry) === date);
    if (!record) throw new Error("This day is not open");
    await putRecord(t, { id, date, at: now, createdAt: now, ...count });
    record.reconciliation = { ...reconciliation(record.reconciliation || {}), date, countId: id };
    record.reconciliationUpdatedAt = now;
    return t.put("business_days", record);
  });
  setActiveDay(day);
}

const amountsLine = (amounts) => COUNTED_ACCOUNTS.map((account) => BUSINESS_LEDGER_ACCOUNTS[account] + " " + fmt(amounts[account] || 0)).join(", ");
const total = (amounts) => money(COUNTED_ACCOUNTS.reduce((sum, account) => sum + (Number(amounts[account]) || 0), 0));

/**
 * The counted money is not what the records say: ask why, and a manager above
 * the limit. Null when it was cancelled, otherwise { reason, approvedBy }.
 */
async function askDifference(counted, expected, { sinceLast }) {
  const difference = Object.fromEntries(COUNTED_ACCOUNTS.map((account) => [account, money(counted[account] - expected[account])]));
  const together = total(difference);
  const wrong = COUNTED_ACCOUNTS.filter((account) => difference[account]);
  if (!wrong.length) return { reason: "" };
  const text = (value) => fmt(Math.abs(value)) + (value < 0 ? " less" : " more");
  const moved = missingTransfer(difference);
  const answer = await new Promise((resolve) =>
    showFormSheet({
      title: together ? text(together) + (sinceLast ? " than last night" : " than expected") : "The accounts do not match",
      note:
        wrong.map((account) => BUSINESS_LEDGER_ACCOUNTS[account] + ": " + text(difference[account])).join(". ") +
        ". " +
        (moved ? "Did somebody move " + fmt(moved.amount) + " from " + BUSINESS_LEDGER_ACCOUNTS[moved.from] + " to " + BUSINESS_LEDGER_ACCOUNTS[moved.to] + "? Then cancel, record the transfer in the Business Ledger, and count again." : "Count again if you are not sure. What you save here is recorded as money " + (together < 0 ? "short." : "over.")),
      button: "Save the count",
      fields: [{ name: "reason", label: "What happened?", required: true, wide: true, placeholder: "For example: supplier paid in cash" }],
      save: async ({ reason }) => resolve({ reason }),
      cancel: () => resolve(null),
    }),
  );
  if (!answer) return null;
  const { shortage } = await moneyLimits();
  if (together < -shortage) {
    const approvedBy = await managerAgrees("Money short by " + fmt(-together));
    if (approvedBy === null) {
      // The shop must be able to open and close when no manager is there.
      if (!(await askYesNo("Save the count without a manager? The shortage is then listed for them under Money check."))) return null;
      answer.notApproved = true;
    }
    if (approvedBy) answer.approvedBy = approvedBy;
  }
  return answer;
}

/** The balances a count is compared with, leaving out the count it replaces. */
async function expectedNow(replaced = null) {
  const books = await loadBooks();
  if (!replaced) return { expected: books.accountBalances, first: !books.counts.length };
  return { expected: replaced.expected, first: books.counts[0]?.id === replaced.id };
}

async function requireToday(message) {
  const today = todayDateStr();
  if (dateOf(activeDay) !== today) {
    await rollOverDay();
    if (dateOf(activeDay) !== today) await loadActiveDay();
    renderDayState();
    toast(message, "err");
    return "";
  }
  if (activeDay.status !== "OPEN") {
    toast("Today's business day is not open.", "err");
    return "";
  }
  return today;
}

const readFields = (prefix) => {
  const raw = COUNTED_ACCOUNTS.map((account) => Input.money(prefix + account));
  return { raw, amounts: Object.fromEntries(COUNTED_ACCOUNTS.map((account, i) => [account, money(raw[i] ?? 0)])) };
};

const lockOpeningBalances = once(async function () {
  if (!requirePermission("money")) return;
  if (!activeDay) {
    const today = todayDateStr();
    setActiveDay((await getBusinessDay(today)) || (await createDayRecord(today)));
  }
  const today = await requireToday("A new day has started. Enter today's opening balances.");
  if (!today) return;
  const changing = !!_getDayRecon(today)?.opening;
  const { raw, amounts } = readFields(changing ? "day-opening-" : "op-");
  if (!Validate.dayOpening(raw[0], raw[2], raw[1])) return;
  try {
    const books = await loadBooks();
    const replaced = changing ? books.counts.find((count) => count.date === today && count.step === "opening") : null;
    const { expected, first } = await expectedNow(replaced);
    const answer = first ? { reason: "" } : await askDifference(amounts, expected, { sinceLast: true });
    if (!answer) return;
    const opening = { ...amounts, total: total(amounts) };
    // A corrected count was still made when it was first made.
    const at = replaced ? new Date(replaced.at).toISOString() : new Date().toISOString();
    await saveCount(today, { step: "opening", ...amounts, ...answer, at, ...(replaced && { corrects: replaced.id }) }, (known) => ({ ...known, step: known.closing ? "reconciled" : "opening_locked", lockedAt: at, opening }));
    closeMoneyForms();
    for (const account of COUNTED_ACCOUNTS) document.getElementById("op-" + account).value = "";
    toast("Opening balances saved", "ok");
    await showCounts();
  } catch (error) {
    console.error("[opening-count]", error);
    toast("The count was not saved: " + error.message, "err");
  }
});

async function showCounts() {
  renderDayState();
  await updateDayLiveStats();
  renderDaySessionsList();
}

async function unlockOpeningBalances() {
  if (!requirePermission("money")) return;
  const today = await requireToday("The business date changed. Review today's opening balances.");
  if (!today) return;
  if (!_getDayRecon(today)?.opening) return toast("Count your opening money first.", "err");
  countForm = "opening";
  renderDayState();
}

/** The closing count. Staff count first; what was expected is shown afterwards. */
const reconcileDay = once(async function () {
  if (!requirePermission("money")) return;
  const today = await requireToday("The business date changed. Review today's closing details and retry.");
  if (!today) return;
  if (!_getDayRecon(today)?.opening) return toast("Record opening balances first", "err");
  const { raw, amounts } = readFields("cl-");
  if (!Validate.dayClosingPhysical(raw[0], raw[2], raw[1])) return;
  try {
    const books = await loadBooks();
    const last = books.counts.find((count) => count.date === today && count.step === "closing");
    // A second count replaces the first, so it is compared with what the records
    // say without it: the money expected then, and what moved since.
    const moved = last ? dayMoney(books, today).since : null;
    const expected = last ? Object.fromEntries(COUNTED_ACCOUNTS.map((account) => [account, money(last.expected[account] + moved[account])])) : books.accountBalances;
    const answer = await askDifference(amounts, expected, { sinceLast: false });
    if (!answer) return;
    const at = new Date().toISOString();
    const variance = money(total(amounts) - total(expected));
    await saveCount(today, { step: "closing", ...amounts, ...answer }, (known) => ({
      ...known,
      step: "reconciled",
      reconciledAt: at,
      closing: amounts,
      // For phones with an older version, which show these saved figures.
      ...olderFigures(books, today, known.opening, amounts, expected, variance),
    }));
    closeMoneyForms();
    for (const account of COUNTED_ACCOUNTS) document.getElementById("cl-" + account).value = "";
    toast("Money count saved. Close the day when you stop selling.", "ok");
    await showCounts();
  } catch (error) {
    console.error("[closing-count]", error);
    toast("The count was not saved: " + error.message, "err");
  }
});

function olderFigures(books, date, opening, counted, expected, variance) {
  const sales = books.sales.filter((sale) => _historySaleDate(sale) === date);
  const totals = _businessDaySalesTotals(sales);
  const opTotal = total(opening || {});
  const correctDay = total(expected);
  return {
    system: { sysTotalRev: money(totals.revenue), sysTotalProf: money(totals.profit), unknownProfitCount: totals.unknownProfit, salesCount: countSales(sales), margin: totals.revenue > 0 && !totals.unknownProfit ? (totals.profit / totals.revenue) * 100 : null },
    analysis: { opTotal, correctDay, actualDay: total(counted), variance, netMove: money(correctDay - opTotal), ledgerNetMove: money(correctDay - opTotal) },
  };
}

/** Count again before closing. The earlier count stays on record. */
async function dayStartOver() {
  if (!requirePermission("money")) return;
  if (!(await requireToday("The business date changed."))) return;
  countForm = "closing";
  renderDayState();
  document.getElementById("cl-cash")?.focus();
}

/** What moved since the closing count today, or null when nothing did or nobody counted. */
export async function sinceClosingCount(date) {
  const day = dayMoney(await loadBooks(), date);
  if (!day.closing) return { counted: false, since: null };
  return { counted: true, since: Object.values(day.since).some(Boolean) ? pool(day.since) : null };
}

const NAMES = [["cash", "Cash"], ["mpesa", "M-Pesa"], ["till", "Till"]];
const signed = (value) => (value > 0 ? "+" : value < 0 ? "−" : "") + fmtN(Math.abs(value));

/** One day's money as a table: each line, each account, and what was counted. */
export function dayMoneyHtml(day, profit, { past = false } = {}) {
  // An account nothing ever went through only takes room on a phone.
  const used = NAMES.filter(([key]) => [day.start, day.end, day.counts, ...day.lines.map((line) => line.amounts)].some((amounts) => amounts[key]) || day.closing?.count[key]);
  const shown = used.length ? used : NAMES.slice(0, 1);
  const single = shown.length === 1;
  const cells = (amounts, show = signed) => shown.map(([key]) => `<td class="num">${amounts[key] ? show(amounts[key]) : "–"}</td>`).join("") + (single ? "" : `<td class="num"><strong>${show(pool(amounts))}</strong></td>`);
  const plain = (value) => (value < 0 ? "−" : "") + fmtN(Math.abs(value));
  const row = (label, amounts, show, tone = "") => `<tr${tone ? ` class="${tone}"` : ""}><th scope="row">${escapeHtml(label)}</th>${cells(amounts, show)}</tr>`;
  const difference = (about) => (about.count.first ? row("Opening money", about.difference) : Object.values(about.difference).some(Boolean) ? row(pool(about.difference) < 0 ? "Money short" : pool(about.difference) > 0 ? "Money over" : "Between accounts", about.difference, signed, pool(about.difference) < 0 ? "is-short" : "is-over") : "");
  const reason = (about) => (about?.count.reason && Object.values(about.difference).some(Boolean) ? `<p class="page-desc">${escapeHtml(fmtTime(about.count.createdAt || about.count.at))}: ${escapeHtml(about.count.reason)}${about.count.approvedBy ? " (approved by " + escapeHtml(about.count.approvedBy) + ")" : ""}</p>` : "");
  const lines = day.lines.filter((line) => NAMES.some(([key]) => line.amounts[key]));
  const bank = day.lines.filter((line) => line.amounts.bank);
  const { opening, closing, since } = day;
  const counted = closing || opening;
  const hasSince = closing && Object.values(since).some(Boolean);
  const transfer = closing && !closing.count.first && missingTransfer(closing.difference);
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Money of the day"><table class="day-money${single ? " is-single" : ""}"><thead><tr><th scope="col">KES</th>${shown.map(([, name]) => `<th scope="col" class="num">${name}</th>`).join("")}${single ? "" : '<th scope="col" class="num">Together</th>'}</tr></thead><tbody>
      ${row(past ? "Before that day" : "Before today", day.start, plain)}${opening && !opening.count.old ? difference(opening) : ""}
      ${lines.map((line) => row(line.label, line.amounts)).join("")}
      ${closing ? row("Should have at the count", closing.expected, plain, "is-total") + row("Counted at " + fmtTime(closing.count.at), closing.count, plain) + difference(closing) : ""}
      ${hasSince ? row("Came in or went out since", since) : ""}
      ${row(past ? "At the end of the day" : "There now", day.end, plain, "is-total")}</tbody></table></div>
    ${reason(opening)}${reason(closing)}
    ${counted ? "" : '<p class="page-desc">The money was not counted.</p>'}
    ${transfer ? `<p class="rc-warn rc-insight">${escapeHtml(BUSINESS_LEDGER_ACCOUNTS[transfer.to])} is over by what ${escapeHtml(BUSINESS_LEDGER_ACCOUNTS[transfer.from])} is short. Somebody may have moved ${fmt(transfer.amount)} without recording it.</p>` : ""}
    ${bank.length ? `<h3 class="day-section-label">Bank</h3>${bank.map((line) => `<div class="list-row"><span class="list-main">${escapeHtml(line.label)}</span><span>${signed(line.amounts.bank)}</span></div>`).join("")}` : ""}
    ${profit ? `<div class="list-row"><span class="list-main">Profit on sales</span><span>${escapeHtml(profit.onSales)}</span></div><div class="list-row"><span class="list-main">Profit after costs</span><span>${escapeHtml(profit.afterCosts)}</span></div>` : ""}`;
}

/** Both profits of one day, as text. A cost nobody knows is said, never hidden. */
export function dayProfitText(books, date) {
  const { onSales, afterCosts } = profitOf(entriesBetween(books.entries, { from: date, to: date }).filter((entry) => entry.date));
  const totals = _businessDaySalesTotals(books.sales.filter((sale) => _historySaleDate(sale) === date));
  return { onSales: _profitLabel({ ...totals, profit: onSales }, fmt), afterCosts: _profitLabel({ ...totals, profit: afterCosts }, fmt) };
}

let drawn = 0;
/** Today's money, worked out again each time, so later sales are never missing. */
async function renderCountResult(date) {
  const box = document.getElementById("day-reconcile-insights");
  if (!box) return;
  const turn = ++drawn;
  const books = await loadBooks();
  if (turn !== drawn) return;
  const day = dayMoney(books, date);
  if (!day.closing) return;
  const short = pool(day.closing.difference);
  const moved = Object.values(day.since).some(Boolean) ? pool(day.since) : null;
  const wrong = Object.values(day.closing.difference).some(Boolean);
  box.innerHTML = `<div class="day-section-label">Today's money</div>
    <p class="rc-insight ${!wrong ? "rc-ok" : short < 0 ? "rc-bad" : "rc-warn"}">${!wrong ? "Exact. Every shilling is accounted for." : short < 0 ? "Short by " + fmt(-short) + " at the count." : short > 0 ? "Over by " + fmt(short) + " at the count." : "The total is right, but the accounts are not."}</p>
    ${moved != null ? `<p class="rc-insight rc-warn">${fmt(Math.abs(moved))} ${moved < 0 ? "went out" : "came in"} since the count. Count again before you close.</p>` : ""}
    <div class="card">${dayMoneyHtml(day, dayProfitText(books, date))}</div>`;
}

export const renderDayState = function () {
  const today = dateOf(activeDay) || todayDateStr();
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  const show = (id, visible) => {
    const el = document.getElementById(id);
    if (el) el.style.display = visible ? "" : "none";
  };
  set("day-banner-title", fmtFullDate(today));
  set("day-banner-sub", today);
  const status = activeDay?.status || "NOT OPEN";
  const isOpen = status === "OPEN";
  const pill = document.getElementById("day-business-status");
  if (pill) {
    pill.textContent = status;
    pill.className = "day-status-pill" + (isOpen ? " is-open" : status === "CLOSED" ? " is-closed" : "");
  }
  const counts = _getDayRecon(today);
  const opening = counts?.opening;
  if (!isOpen) countForm = "";
  const editing = countForm === "opening" && !!opening;
  const closeButton = document.getElementById("day-close-btn");
  if (closeButton) closeButton.hidden = !isOpen;

  show("day-step-open", !isOpen);
  show("day-step-opening-form", isOpen && !opening);
  show("day-opening-locked", !!opening);
  show("day-reconcile-fields", isOpen && !!opening && !editing && (!counts.closing || countForm === "closing"));
  show("day-step-reconciled", !!counts?.closing && !editing && countForm !== "closing");
  show("day-opening-unlock-btn", !editing && isOpen);
  show("day-opening-lock-btn", editing);
  for (const account of COUNTED_ACCOUNTS) {
    const input = document.getElementById("day-opening-" + account);
    if (!input) continue;
    input.disabled = !editing;
    // What somebody is typing stays.
    if (!editing || document.activeElement !== input) if (!editing || !input.value || input.dataset.day !== today) input.value = String(opening?.[account] || 0);
    input.dataset.day = today;
  }
  set("day-opening-total", opening ? fmt(total(opening)) : "—");
  if (editing) document.getElementById("day-financial-summary")?.setAttribute("open", "");
  if (isOpen && !opening) fillOpening(today).catch((error) => console.error("[opening-count]", error));
  if (counts?.closing) renderCountResult(today).catch((error) => console.error("[day-money]", error));
};

/** Start the opening form with what should be there, once a day. */
async function fillOpening(today) {
  const first = document.getElementById("op-cash");
  if (!first || first.dataset.day === today) return;
  const books = await loadBooks();
  if (!books.counts.length || first.dataset.day === today) return;
  first.dataset.day = today;
  for (const account of COUNTED_ACCOUNTS) {
    const input = document.getElementById("op-" + account);
    if (input && !input.value) input.value = String(Math.max(0, books.accountBalances[account]));
  }
  const hint = document.getElementById("day-opening-hint");
  if (hint) hint.textContent = "The records say: " + amountsLine(books.accountBalances) + ". Count, and change what is different.";
}

Object.assign(window, {
  lockOpeningBalances,
  unlockOpeningBalances,
  reconcileDay,
  dayStartOver,
  renderDayState,
});
