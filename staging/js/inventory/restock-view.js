// Restock mode of the item form.

import { fmt } from "../core/format.js?build=d9bfc86dade7";
import { UI } from "../ui/dom.js?build=d9bfc86dade7";
import { getTypeObj } from "./category-tree.js?build=d9bfc86dade7";
import {
  onTypeChange,
  setAddFormSubtitle,
  setSaveBtnLabel,
  renderStockSource,
} from "./item-form.js?build=d9bfc86dade7";
import {
  _isFootwearAddFormActive,
  _shoeState,
  renderShoeSizeButtons,
  setShoeMode,
  showShoePricingPanel,
} from "./shoe-form.js?build=d9bfc86dade7";

export function hideRestockBanner() {
  const banner = document.getElementById("restock-mode-banner");
  if (!banner) return;
  banner.style.display = "none";
}

function _mountRestockPricingSection() {
  const view = document.getElementById("restock-view");
  const stdPricing = document.getElementById("std-pricing-section");
  if (!view || !stdPricing) return;
  if (!view.contains(stdPricing)) view.appendChild(stdPricing);
  stdPricing.style.display = "block";
  const shoePanel = document.getElementById("shoe-size-panel");
  if (shoePanel) shoePanel.style.display = "none";
}

function _unmountRestockPricingSection() {
  const flow = document.querySelector("#page-add .add-flow");
  const stdPricing = document.getElementById("std-pricing-section");
  if (!flow || !stdPricing) return;
  const entryCard = flow.querySelector(".add-entry-card");
  const view = document.getElementById("restock-view");
  if (entryCard && view?.contains(stdPricing)) {
    const footer = entryCard.querySelector(".add-footer");
    entryCard.insertBefore(stdPricing, footer || null);
  }
  stdPricing.style.removeProperty("display");
}

export function showRestockView(meta) {
  const page = document.getElementById("page-add");
  const view = document.getElementById("restock-view");
  const flow = document.querySelector("#page-add .add-flow");
  if (page) page.classList.add("restock-mode");
  if (view) view.hidden = false;
  if (flow) {
    const entryCard = flow.querySelector(".add-entry-card");
    if (entryCard) {
      entryCard.style.removeProperty("display");
      entryCard
        .querySelectorAll(".add-entry-toolbar, .add-entry-fields, #shoe-size-panel")
        .forEach((el) => {
          el.style.display = "none";
        });
    }
  }
  _mountRestockPricingSection();

  const setCell = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val != null && val !== "" ? val : "-";
  };
  setCell("rs-code", meta.code);
  setCell("rs-name", meta.name);
  const typeObj = meta.type ? getTypeObj(meta.type) : null;
  setCell(
    "rs-category",
    typeObj ? (typeObj.emoji || "📦") + " " + meta.type : meta.type,
  );
  const sizeRow = document.getElementById("rs-size-row");
  if (sizeRow) sizeRow.hidden = meta.size == null;
  setCell("rs-size", meta.size != null ? String(meta.size) : "");
  const stockEl = document.getElementById("rs-stock");
  if (stockEl) {
    const stock = meta.stock != null ? meta.stock : null;
    stockEl.textContent = stock != null ? stock + (meta.stockUnit || "") : "-";
    stockEl.classList.toggle("rs-stock-out", stock === 0);
    stockEl.classList.toggle("rs-stock-ok", stock != null && stock > 0);
  }
  setCell("rs-buy", meta.buy != null ? fmt(meta.buy) : "-");
  setCell("rs-sell", meta.sell != null ? fmt(meta.sell) : "-");

  renderStockSource("restock");
  hideRestockBanner();
  const ml = UI.el("form-mode-label");
  if (ml) {
    ml.hidden = false;
    ml.textContent =
      meta.size != null ? "Restock - Size " + meta.size : "Restock";
  }
  setAddFormSubtitle(
    meta.code ? meta.code + (meta.name ? " - " + meta.name : "") : "",
  );

  const sizeLabel = meta.size != null ? String(meta.size) : "";
  setSaveBtnLabel(
    sizeLabel ? "RESTOCK (" + sizeLabel + ")" : "RESTOCK",
    "fa-boxes-stacked",
  );
  const pricingTitle = document.querySelector(
    "#std-pricing-section .add-card-title",
  );
  if (pricingTitle) pricingTitle.innerHTML = _RESTOCK_QTY_TITLE;

  const qtyEl = UI.el("f-qty");
  if (qtyEl) {
    qtyEl.placeholder = "Qty to add *";
    qtyEl.disabled = false;
    qtyEl.style.opacity = "1";
    qtyEl.style.cursor = "";
  }
  ["f-buy", "f-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.style.opacity = "1";
      el.style.cursor = "";
    }
  });
  setTimeout(() => qtyEl?.focus(), 120);
}

export function hideRestockView() {
  const page = document.getElementById("page-add");
  if (page) page.classList.remove("restock-mode");
  const view = document.getElementById("restock-view");
  if (view) view.hidden = true;
  _unmountRestockPricingSection();
  const flow = document.querySelector("#page-add .add-flow");
  if (flow) {
    const entryCard = flow.querySelector(".add-entry-card");
    if (entryCard) {
      entryCard.style.removeProperty("display");
      entryCard
        .querySelectorAll(".add-entry-toolbar, .add-entry-fields, #shoe-size-panel")
        .forEach((el) => {
          el.style.removeProperty("display");
        });
    }
  }
  const pricingTitle = document.querySelector(
    "#std-pricing-section .add-card-title",
  );
  if (pricingTitle) pricingTitle.innerHTML = _RESTOCK_PRICING_TITLE;
  const qtyEl = UI.el("f-qty");
  if (qtyEl) qtyEl.placeholder = "0";
  if (typeof onTypeChange === "function") onTypeChange();
}

export function resetShoeUiPanels() {
  _shoeState.perSizeMode = false;
  if (typeof setShoeMode === "function") setShoeMode("shared");
  const picker = document.getElementById("shoe-size-picker");
  if (picker) picker.hidden = true;
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const perSizeWrap = document.getElementById("shoe-per-size-wrap");
  if (sharedWrap) sharedWrap.style.display = "block";
  if (perSizeWrap) perSizeWrap.style.display = "none";
  const szWrap = UI.el("shoe-rows-wrap");
  if (!_isFootwearAddFormActive() && szWrap) szWrap.style.display = "none";
  renderShoeSizeButtons();
  showShoePricingPanel();
}

const _RESTOCK_PRICING_TITLE =
  '<span class="add-step-badge">3</span> Stock &amp; pricing';
const _RESTOCK_QTY_TITLE = "Add to stock";
