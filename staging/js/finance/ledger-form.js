// Ledger entry form.

import { activeItems } from "../inventory/catalog-state.js?build=80e509788720";
import { escapeHtml, todayDateStr } from "../core/format.js?build=80e509788720";
import { dbAll, dbGet } from "../db/store.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { BUSINESS_LEDGER_STOCK_TYPES } from "./ledger-config.js?build=80e509788720";
import { paySupplier } from "../records/supplier-payments.js?build=80e509788720";

const TYPE_HINTS = {
  stock_purchase: "Only for goods you do not count. For counted stock use More, New purchase, or Restock on the item, so the pieces are added too.",
  damages: "Money you paid because something was broken. For broken stock choose Damaged / lost stock below.",
  stock_writeoff: "Pieces that are gone. No money moves; their cost becomes a loss.",
  loan_repayment: "Type everything you paid, then how much of it was interest.",
};

function updateBusinessLedgerOptionSigns() {
  const typeSelect = document.getElementById("ledger-type");
  if (!typeSelect) return;
  const direction =
    document.getElementById("ledger-adjustment-direction")?.value || "in";
  const sign = direction === "out" ? "−" : "+";
  const labels = {
        stock_count_adjustment: "Physical stock-count adjustment",
  };
  Array.from(typeSelect.options).forEach((option) => {
    if (labels[option.value])
      option.textContent = sign + " " + labels[option.value];
  });
}

export async function updateBusinessLedgerForm() {
  updateBusinessLedgerOptionSigns();
  const typeSelect = document.getElementById("ledger-type");
  if (typeSelect?.value === "supplier_payment") {
    // A payment belongs to a supplier and their purchases, so it has its own form.
    typeSelect.value = "";
    paySupplier();
  }
  const type = typeSelect?.value || "";
  const interestField = document.getElementById("ledger-interest-field");
  if (interestField) interestField.hidden = type !== "loan_repayment";
  const hint = document.getElementById("ledger-type-hint");
  if (hint) hint.textContent = TYPE_HINTS[type] || "";
  const amountInput = document.getElementById("ledger-amount");
  const previousType = typeSelect?.dataset.ledgerType || "";
  if (typeSelect && previousType !== type && amountInput)
    amountInput.value = "";
  if (typeSelect) typeSelect.dataset.ledgerType = type;
  const stockFields = document.getElementById("ledger-stock-fields");
  const adjustmentField = document.getElementById("ledger-adjustment-field");
  const transferFields = document.getElementById("ledger-transfer-fields");
  const locationFields = document.getElementById("ledger-location-fields");
  const stockRequired = BUSINESS_LEDGER_STOCK_TYPES.has(type);
  const supplierReturn =
    type === "supplier_return_refund" || type === "supplier_return_credit";
  if (amountInput) {
    amountInput.readOnly = stockRequired && !supplierReturn;
    amountInput.placeholder = supplierReturn
      ? "Refund / credit amount *"
      : stockRequired
        ? "Calculated from item cost × quantity"
        : "Amount *";
  }
  if (stockFields) stockFields.hidden = !stockRequired;
  if (adjustmentField)
    adjustmentField.hidden =
      type !== "stock_count_adjustment";
  if (transferFields) transferFields.hidden = type !== "account_transfer";
  if (locationFields) locationFields.hidden = type !== "stock_transfer";

  const stockSelect = document.getElementById("ledger-stock-item");
  if (stockSelect && stockRequired) {
    let items;
    let sizes;
    try {
      [items, sizes] = await Promise.all([
        activeItems(),
        dbAll("shoe_sizes"),
      ]);
    } catch (error) {
      console.error("[updateBusinessLedgerForm]", error);
      toast("Could not load tracked stock: " + error.message, "err");
      return;
    }
    const options = ['<option value="">Choose tracked item *</option>'];
    items
      .filter((item) => !item.isRecord)
      .forEach((item) => {
        if (item.isShoe) {
          sizes
            .filter((size) => String(size.itemId) === String(item.id))
            .forEach((size) => {
              options.push(
                '<option value="' +
                  escapeHtml(String(item.id) + "::" + String(size.id)) +
                  '">' +
                  escapeHtml(
                    (item.name || item.code || "Shoe") +
                      " · size " +
                      size.size +
                      " (" +
                      String(item.code || "") +
                      ")",
                  ) +
                  "</option>",
              );
            });
        } else {
          options.push(
            '<option value="' +
              escapeHtml(String(item.id) + "::") +
              '">' +
              escapeHtml(
                (item.name || item.code || "Item") +
                  " (" +
                  String(item.code || "") +
                  ")",
              ) +
              "</option>",
          );
        }
      });
    const currentValue = stockSelect.value;
    stockSelect.innerHTML = options.join("");
    if (options.some((option) => option.includes('value="' + currentValue + '"')))
      stockSelect.value = currentValue;
  }
  await previewBusinessLedgerStockValue();
}

export async function previewBusinessLedgerStockValue() {
  const type = document.getElementById("ledger-type")?.value || "";
  if (
    !BUSINESS_LEDGER_STOCK_TYPES.has(type) ||
    type === "supplier_return_refund" ||
    type === "supplier_return_credit"
  )
    return;
  const target = String(
    document.getElementById("ledger-stock-item")?.value || "",
  );
  const [itemIdText, sizeIdText] = target.split("::");
  const itemId = Number(itemIdText);
  const qty = Number(document.getElementById("ledger-stock-qty")?.value || 0);
  const amountInput = document.getElementById("ledger-amount");
  if (!amountInput) return;
  if (!itemId || !Number.isInteger(qty) || qty < 1) {
    amountInput.value = "";
    return;
  }
  try {
    const item = await dbGet("items", itemId);
    if (!item || item.isRecord) {
      amountInput.value = "";
      return;
    }
    let cost = Number(item.buyPrice ?? item.buy ?? item.defaultBuy);
    if (sizeIdText) {
      const size = await dbGet("shoe_sizes", Number(sizeIdText));
      if (!size || String(size.itemId) !== String(item.id)) {
        amountInput.value = "";
        return;
      }
      cost = Number(size.buyPrice ?? size.buy ?? cost);
    }
    amountInput.value =
      Number.isFinite(cost) && cost >= 0 ? String(cost * qty) : "";
  } catch (error) {
    console.error("[previewBusinessLedgerStockValue]", error);
    toast("Could not calculate stock value: " + error.message, "err");
    amountInput.value = "";
  }
}

export function openBusinessLedgerForm() {
  const panel = document.getElementById("ledger-entry-panel");
  if (!panel) {
    toast("Ledger entry form is unavailable", "err");
    return;
  }
  panel.hidden = false;
  panel.closest("details")?.setAttribute("open", "");
  const date = document.getElementById("ledger-date");
  if (date) {
    date.max = todayDateStr();
    date.value = todayDateStr();
  }
  const transactionType = document.getElementById("ledger-type");
  if (transactionType) {
    transactionType.focus();
    transactionType.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}
