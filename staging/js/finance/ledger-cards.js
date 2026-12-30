// Ledger summary cards and their breakdowns.

import { stockElsewhere } from "../records/transfers.js?build=51b86018488d";
import { escapeHtml, fmtN, money, todayDateStr } from "../core/format.js?build=51b86018488d";
import { dbAll } from "../db/store.js?build=51b86018488d";
import { toast } from "../ui/dom.js?build=51b86018488d";
import { worthReader } from "../inventory/stock-worth.js?build=51b86018488d";
import { BUSINESS_LEDGER_ACCOUNTS, BUSINESS_LEDGER_CARD_INFO } from "./ledger-config.js?build=51b86018488d";
import { twoSides } from "./ledger-model.js?build=51b86018488d";
import { isFirstMoney, loadBooks } from "./books.js?build=51b86018488d";
import { businessLedgerDateParts, businessLedgerFilters } from "./ledger-summary.js?build=51b86018488d";

export function showBusinessLedgerCardInfo(cardKey) {
  const info = BUSINESS_LEDGER_CARD_INFO[cardKey];
  if (!info) throw new Error("Unknown Business Ledger card information");
  const dialog = document.getElementById("business-ledger-info-dialog");
  const title = document.getElementById("business-ledger-info-title");
  const calculation = document.getElementById(
    "business-ledger-info-calculation",
  );
  const description = document.getElementById(
    "business-ledger-info-description",
  );
  if (
    !dialog ||
    !title ||
    !calculation ||
    !description ||
    typeof dialog.showModal !== "function"
  ) {
    toast("Card information is unavailable", "err");
    return;
  }
  title.textContent = info.title;
  calculation.textContent = info.calculation;
  description.textContent = info.description;
  const entries = document.getElementById("business-ledger-info-entries");
  if (entries) entries.hidden = true;
  dialog.showModal();
}

const MOST_ROWS = 500;

function businessLedgerCardEntryRows(
  cardKey,
  data,
  items,
  shoeSizes,
  filters,
  worth,
) {
  const entries = data.entries || [];
  if (cardKey === "trackedStock") {
    const byId = new Map(items.map((item) => [String(item.id), item]));
    const rows = [];
    const add = (name, { qty, value, noCost }) => {
      if (!qty && !value) return;
      rows.push({
        date: "",
        label: name,
        description: qty + " in stock" + (noCost > 0 ? ", " + noCost + " without a known cost" : qty > 0 ? " × " + fmtN(money(value / qty)) + " on average" : ""),
        amount: noCost > 0 && !value ? null : value,
      });
    };
    for (const item of items) if (!item.isRecord && !item.archived && !item.isShoe) add(item.name || item.code || "Unnamed item", worth.item(item));
    for (const size of shoeSizes) {
      const item = byId.get(String(size.itemId));
      if (item?.isShoe && !item.isRecord && !item.archived) add((item.name || item.code) + " · size " + size.size, worth.size(size));
    }
    return rows;
  }

  const { from } = filters.historyRange;
  const end = filters.historyRange.to || filters.today;
  const effectField = { customerCredit: "customerReceivables", supplierPayables: "supplierPayables", customerDeposits: "customerDeposits" }[cardKey];
  const inside = (entry) => !from || entry.moneyDate >= from;
  // Each card lists exactly the entries its figure is the sum of.
  const amountOf = {
    startBalance: (entry) => (inside(entry) && !isFirstMoney(entry) ? 0 : entry.poolEffect),
    moneyIn: (entry) => (inside(entry) && entry.source !== "count" ? (entry.exchange ? entry.poolEffect : Math.max(0, entry.poolEffect)) : 0),
    moneyOut: (entry) => (inside(entry) && entry.source !== "count" && !entry.exchange ? Math.max(0, -entry.poolEffect) : 0),
    countDifference: (entry) => (inside(entry) && entry.source === "count" && !isFirstMoney(entry) ? entry.poolEffect : 0),
    availableFunds: (entry) => entry.poolEffect,
    netPosition: (entry) => {
      const sides = twoSides({ ...entry.accountingEffects, goods: 0 });
      return sides.has - sides.owes;
    },
  }[cardKey] || ((entry) => entry.accountingEffects[effectField]);
  if (!effectField && !BUSINESS_LEDGER_CARD_INFO[cardKey]) throw new Error("Unknown Business Ledger card entries");
  return entries
    .filter((entry) => !entry.moneyDate || entry.moneyDate <= end)
    .map((entry) => ({
      date: entry.moneyDate || "",
      label: entry.label || "Business transaction",
      description: [entry.cashFlowType, entry.description, BUSINESS_LEDGER_ACCOUNTS[entry.account] && entry.cashEffect ? BUSINESS_LEDGER_ACCOUNTS[entry.account] : ""].filter((text, i, all) => text && text !== entry.label && all.indexOf(text) === i).join(" · "),
      amount: money(amountOf(entry) || 0),
    }))
    .filter((row) => row.amount);
}

async function showBusinessLedgerCardEntries(cardKey) {
  const info = BUSINESS_LEDGER_CARD_INFO[cardKey];
  if (!info) throw new Error("Unknown Business Ledger card entries");
  try {
    const [elsewhere, data] = await Promise.all([stockElsewhere(), loadBooks()]);
    const { items, sizes: shoeSizes } = data;
    const today = todayDateStr();
    const filters = businessLedgerFilters(today);
    filters.today = today;
    const rows = businessLedgerCardEntryRows(
      cardKey,
      data,
      items,
      shoeSizes,
      filters,
      worthReader(await dbAll("stock_moves"), items),
    );
    if (cardKey === "trackedStock" && elsewhere)
      rows.push({ date: "", label: "At other stores", description: "See More > Stock at other stores", amount: elsewhere });
    const dialog = document.getElementById("business-ledger-info-dialog");
    const title = document.getElementById("business-ledger-info-title");
    const calculation = document.getElementById(
      "business-ledger-info-calculation",
    );
    const description = document.getElementById(
      "business-ledger-info-description",
    );
    const details = document.getElementById("business-ledger-info-entries");
    if (
      !dialog ||
      !title ||
      !calculation ||
      !description ||
      !details ||
      typeof dialog.showModal !== "function"
    ) {
      toast("Card details are unavailable", "err");
      return;
    }
    title.textContent = info.title + " details";
    const total = money(rows.reduce((sum, row) => sum + (row.amount || 0), 0));
    calculation.textContent = rows.length + " entr" + (rows.length === 1 ? "y" : "ies") + ", together " + (total < 0 ? "−" : "") + fmtN(Math.abs(total));
    description.textContent = info.description;
    details.innerHTML = rows.length
      ? '<div class="ledger-card-detail-table-wrap"><table class="ledger-card-detail-table"><thead><tr><th>Date</th><th>Entry</th><th class="ledger-detail-amount">Amount</th></tr></thead><tbody>' +
        rows
          .slice(0, MOST_ROWS)
          .map((row) => {
            const dateParts = businessLedgerDateParts(row.date, "—");
            const amountLabel =
              row.amount === null || !Number.isFinite(Number(row.amount))
                ? "Not recorded"
                : (row.amount > 0 ? "+" : row.amount < 0 ? "−" : "") +
                  fmtN(Math.abs(row.amount));
            return (
              '<tr><td class="ledger-card-detail-date">' +
              (dateParts.weekday
                ? '<span class="ledger-card-detail-weekday">' +
                  escapeHtml(dateParts.weekday) +
                  "</span>"
                : "") +
              escapeHtml(dateParts.date) +
              "</td><td><strong>" +
              escapeHtml(row.label) +
              "</strong>" +
              (row.description
                ? '<span class="ledger-card-detail-description">' +
                  escapeHtml(row.description) +
                  "</span>"
                : "") +
              "</td><td class=\"ledger-detail-amount\">" +
              escapeHtml(amountLabel) +
              "</td></tr>"
            );
          })
          .join("") +
        "</tbody></table></div>" +
        (rows.length > MOST_ROWS ? '<p class="page-desc">Showing the latest ' + fmtN(MOST_ROWS) + " of " + fmtN(rows.length) + ". The total counts all of them.</p>" : "")
      : '<div class="ledger-card-detail-empty">No entries are associated with this card yet.</div>';
    details.hidden = false;
    dialog.showModal();
  } catch (error) {
    console.error("[showBusinessLedgerCardEntries]", error);
    toast("Could not load card details: " + error.message, "err");
  }
}

export function bindBusinessLedgerSummaryActions() {
  const table = document.getElementById("ledger-summary-grid");
  if (!table) return;
  for (const row of table.querySelectorAll("tr[data-ledger-card]")) {
    const button = row.querySelector(".ledger-summary-detail-button");
    if (button)
      button.onclick = () =>
        showBusinessLedgerCardEntries(row.dataset.ledgerCard);
  }
}
