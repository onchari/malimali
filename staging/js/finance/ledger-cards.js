// Ledger summary cards and their breakdowns.

import { stockElsewhere } from "../records/transfers.js";
import { escapeHtml, fmtN, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { BUSINESS_LEDGER_CARD_INFO } from "./ledger-config.js";
import {
  businessLedgerLatestBalanceAnchor,
  businessLedgerPoolEffect,
  businessLedgerRecordedValue,
} from "./ledger-model.js";
import { buildBusinessLedgerData } from "./ledger-data.js";
import {
  businessLedgerDateParts,
  businessLedgerEntryMatchesPoolDirection,
  businessLedgerEntryMatchesRange,
  businessLedgerFilters,
} from "./ledger-summary.js";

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

function businessLedgerCardEntryRows(
  cardKey,
  data,
  items,
  shoeSizes,
  filters = null,
) {
  const entries = data.entries || [];
  if (cardKey === "trackedStock") {
    const sizesByItem = new Map();
    for (const size of shoeSizes) {
      const key = String(size.itemId || "");
      if (!sizesByItem.has(key)) sizesByItem.set(key, []);
      sizesByItem.get(key).push(size);
    }
    const rows = [];
    for (const item of items) {
      if (item.isRecord || item.archived) continue;
      const itemName = item.name || item.code || "Unnamed item";
      const unitCost = businessLedgerRecordedValue(
        item.buyPrice,
        item.buy,
        item.defaultBuy,
      );
      if (item.isShoe) {
        for (const size of sizesByItem.get(String(item.id)) || []) {
          const quantity = businessLedgerRecordedValue(
            size.qty,
            0,
          );
          if (!Number.isFinite(quantity) || quantity <= 0) continue;
          const cost = businessLedgerRecordedValue(
            size.buyPrice,
            size.buy,
            unitCost,
          );
          rows.push({
            date: "",
            label: itemName + " · size " + (size.size || "?"),
            description:
              quantity +
              " in stock × " +
              (Number.isFinite(cost) && cost >= 0
                ? fmtN(cost) + " unit cost"
                : "unit cost not recorded"),
            amount:
              Number.isFinite(cost) && cost >= 0 ? quantity * cost : null,
          });
        }
        continue;
      }
      const quantity = businessLedgerRecordedValue(
        item.qty,
        0,
      );
      if (!Number.isFinite(quantity) || quantity <= 0) continue;
      rows.push({
        date: "",
        label: itemName,
        description:
          quantity +
          " in stock × " +
          (Number.isFinite(unitCost) && unitCost >= 0
            ? fmtN(unitCost) + " unit cost"
            : "unit cost not recorded"),
        amount:
          Number.isFinite(unitCost) && unitCost >= 0
            ? quantity * unitCost
            : null,
      });
    }
    return rows;
  }

  const balanceAnchor =
    cardKey === "availableFunds"
      ? businessLedgerLatestBalanceAnchor(
          data.balanceAnchors || [],
          filters?.historyRange?.to || filters?.today,
        )
      : null;
  const scopedEntries = filters
    ? entries.filter((entry) => {
        if (cardKey === "moneyIn" || cardKey === "moneyOut")
          return (
            businessLedgerEntryMatchesRange(
              entry,
              filters.historyRange,
              filters.today,
              filters.period === "all",
            ) &&
            businessLedgerEntryMatchesPoolDirection(entry, filters.direction)
          );
        return businessLedgerEntryMatchesRange(
          entry,
          { from: null, to: filters.historyRange.to },
          filters.today,
          filters.period === "all",
        );
      })
    : entries;
  const effectFields = {
    customerCredit: "customerReceivables",
    supplierPayables: "supplierPayables",
    customerDeposits: "customerDeposits",
  };
  const filteredEntries = scopedEntries.filter((entry) => {
    const movement = businessLedgerPoolEffect(entry);
    if (cardKey === "moneyIn")
      return entry.ledgerType !== "opening_balance" && movement > 0;
    if (cardKey === "moneyOut")
      return entry.ledgerType !== "opening_balance" && movement < 0;
    if (cardKey === "availableFunds") {
      const date = String(entry.date || "").slice(0, 10);
      if (balanceAnchor && (!date || date < balanceAnchor.date)) return false;
      if (
        balanceAnchor &&
        entry.ledgerType === "opening_balance" &&
        date === balanceAnchor.date
      )
        return false;
      return movement !== 0;
    }
    if (cardKey === "netPosition") return true;
    const effectField = effectFields[cardKey];
    if (!effectField) throw new Error("Unknown Business Ledger card entries");
    return Number(entry.accountingEffects[effectField] || 0) !== 0;
  });
  const rows = filteredEntries.map((entry) => {
    const effectField = effectFields[cardKey];
    let amount = Number(entry.amount || 0);
    if (cardKey === "moneyIn") amount = businessLedgerPoolEffect(entry);
    if (cardKey === "moneyOut")
      amount = Math.abs(businessLedgerPoolEffect(entry));
    if (cardKey === "availableFunds") amount = businessLedgerPoolEffect(entry);
    if (effectField) amount = Number(entry.accountingEffects[effectField] || 0);
    return {
      date: entry.date || "",
      label: entry.label || "Business transaction",
      description: [entry.cashFlowType, entry.description]
        .filter(Boolean)
        .join(" · "),
      amount,
    };
  });
  if (balanceAnchor)
    rows.unshift({
      date: balanceAnchor.date,
      label: "Opening Cash + Till + M-Pesa",
      description: "Opening funds recorded in Day Money Check",
      amount: balanceAnchor.total,
    });
  return rows;
}

async function showBusinessLedgerCardEntries(cardKey) {
  const info = BUSINESS_LEDGER_CARD_INFO[cardKey];
  if (!info) throw new Error("Unknown Business Ledger card entries");
  try {
    const [elsewhere, finances, sales, customerTransactions, items, shoeSizes, businessDays] =
      await Promise.all([
        stockElsewhere(),
        dbAll("finances"),
        dbAll("sales"),
        dbAll("customer_txns"),
        dbAll("items"),
        dbAll("shoe_sizes"),
        dbAll("business_days"),
      ]);
    const data = buildBusinessLedgerData(
      finances,
      sales,
      customerTransactions,
      items,
      shoeSizes,
      businessDays,
      elsewhere,
    );
    const today = todayDateStr();
    const filters = businessLedgerFilters(today);
    filters.today = today;
    const rows = businessLedgerCardEntryRows(
      cardKey,
      data,
      items,
      shoeSizes,
      filters,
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
    calculation.textContent =
      rows.length + " entr" + (rows.length === 1 ? "y" : "ies");
    description.textContent =
      cardKey === "trackedStock"
        ? "Current tracked inventory quantities and recorded buy costs."
        : cardKey === "moneyIn" || cardKey === "moneyOut"
          ? "Transactions matching the selected period and direction."
          : "All transactions through the selected period end are included; the direction filter does not change balance details.";
    details.innerHTML = rows.length
      ? '<div class="ledger-card-detail-table-wrap"><table class="ledger-card-detail-table"><thead><tr><th>Date</th><th>Entry</th><th class="ledger-detail-amount">Amount</th></tr></thead><tbody>' +
        rows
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
        "</tbody></table></div>"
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
