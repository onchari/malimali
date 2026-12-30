// Inventory page mounting and tabs.

import { saveLastView } from "../ui/navigation.js?build=51b86018488d";
import { renderTypeSelect } from "./category-picker.js?build=51b86018488d";
import { onTypeChange, updateProfitPreview } from "./item-form.js?build=51b86018488d";
import { renderList } from "./stock-list.js?build=51b86018488d";
import { setActiveTypeFilter } from "./stock-filters.js?build=51b86018488d";
import { renderStockMonitor } from "./stock-monitor.js?build=51b86018488d";
import { showWishlistSection } from "../wishlist/page.js?build=51b86018488d";
import { goDashNav } from "../reports/dashboard.js?build=51b86018488d";

function mountInventoryPage() {
  if (_inventoryMounted) return;
  const stockSlot = document.getElementById("inventory-stock-slot");
  const wishSlot = document.getElementById("inventory-wishlist-slot");
  const controlSlot = document.getElementById("inventory-stock-control-slot");
  const addSlot = document.getElementById("inventory-add-slot");
  const stockPage = document.getElementById("page-list");
  const wishPage = document.getElementById("page-wishlist");
  const addPage = document.getElementById("page-add");
  if (
    !stockSlot ||
    !wishSlot ||
    !controlSlot ||
    !addSlot ||
    !stockPage ||
    !wishPage ||
    !addPage
  )
    return;

  [stockPage, wishPage, addPage].forEach((page) => {
    page.classList.remove("active");
    page.classList.add("inv-module");
  });
  const stockActions = stockPage.querySelector(".inventory-floating-actions");
  stockSlot.appendChild(stockPage);
  wishSlot.appendChild(wishPage);
  addSlot.appendChild(addPage);
  if (stockActions) document.body.appendChild(stockActions);
  _inventoryMounted = true;
}

export function showInventoryTab(tab) {
  _activeInventoryTab = ["stock", "stock-control", "wishlist", "add"].includes(
    tab,
  )
    ? tab
    : tab === "monitor"
      ? "stock-control"
      : "stock";
  mountInventoryPage();
  if (_activeInventoryTab === "stock") {
    setActiveTypeFilter("all");
    document
      .querySelectorAll("#inventory-stock-slot [data-stocklist-search]")
      .forEach((search) => {
        search.value = "";
      });
    document
      .querySelectorAll("#inventory-stock-slot [data-stocklist-search-clear]")
      .forEach((button) => {
        button.style.display = "none";
      });
  }
  const selectedTab =
    _activeInventoryTab === "add" ? "stock" : _activeInventoryTab;
  ["stock", "stock-control", "wishlist", "add"].forEach((name) => {
    const btn = document.getElementById("inventory-tab-" + name);
    const slot = document.getElementById("inventory-" + name + "-slot");
    if (btn) btn.classList.toggle("active", name === selectedTab);
    if (slot) slot.classList.toggle("active", name === _activeInventoryTab);
    if (btn) btn.setAttribute("aria-selected", String(name === selectedTab));
  });
  const sub = document.getElementById("inventory-sub");
  if (sub) {
    sub.textContent =
      {
        stock: "Products, quantities and prices.",
        "stock-control": "Items to restock or count.",
        wishlist: "Products to buy next.",
        add: "Add a new product.",
      }[_activeInventoryTab] || "";
  }
  if (_activeInventoryTab === "stock") renderList();
  if (_activeInventoryTab === "wishlist" && typeof showWishlistSection === "function")
    showWishlistSection("list");
  if (_activeInventoryTab === "stock-control") renderStockMonitor();
  if (_activeInventoryTab === "add") {
    renderTypeSelect();
    updateProfitPreview();
    onTypeChange();
  }
  saveLastView();
}

function navigateToStock() {
  goDashNav("stock");
}
window.navigateToStock = navigateToStock;

let _inventoryMounted = false;
export let _activeInventoryTab = "stock";

// Imported variables are read-only, so other modules change these through setters.
export function setActiveInventoryTab(value) {
  _activeInventoryTab = value;
  return value;
}
