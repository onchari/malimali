function mountInventoryPage() {
  if (_inventoryMounted) return;
  const stockSlot = document.getElementById("inventory-stock-slot");
  const wishSlot = document.getElementById("inventory-wishlist-slot");
  const controlSlot = document.getElementById("inventory-stock-control-slot");
  const addSlot = document.getElementById("inventory-add-slot");
  const duplicatesSlot = document.getElementById("inventory-duplicates-slot");
  const stockPage = document.getElementById("page-list");
  const wishPage = document.getElementById("page-wishlist");
  const addPage = document.getElementById("page-add");
  if (
    !stockSlot ||
    !wishSlot ||
    !controlSlot ||
    !addSlot ||
    !duplicatesSlot ||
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

function showInventoryTab(tab) {
  _activeInventoryTab = [
    "stock",
    "stock-control",
    "wishlist",
    "add",
    "duplicates",
  ].includes(tab)
    ? tab
    : tab === "monitor"
      ? "stock-control"
      : "stock";
  mountInventoryPage();
  if (_activeInventoryTab === "stock") {
    activeTypeFilter = "all";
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
  ["stock", "stock-control", "wishlist", "add", "duplicates"].forEach((name) => {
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
        stock: "Browse products currently in stock, check quantities, and update item details.",
        "stock-control": "Review items that are out of stock or need attention.",
        wishlist: "Keep a list of products you may want to purchase.",
        add: "Add a new product or record incoming stock.",
        duplicates: "Review matching inventory records and choose how to resolve them.",
      }[_activeInventoryTab] || "";
  }
  if (_activeInventoryTab === "stock") renderList();
  if (_activeInventoryTab === "wishlist" && typeof showWishlistSection === "function")
    showWishlistSection("list");
  if (_activeInventoryTab === "stock-control") renderStockMonitor();
  if (_activeInventoryTab === "duplicates") {
    renderDuplicateReviewPage().catch((error) => {
      console.error("[inventory] duplicate review failed to load:", error);
      toast(
        "Could not load duplicate review: " + (error.message || String(error)),
        "err",
      );
    });
  }
  if (_activeInventoryTab === "add") {
    renderTypeSelect();
    updateProfitPreview();
    onTypeChange();
  }
  saveLastView();
}

function showStockControlTab(tab) {
  showInventoryTab(tab === "wishlist" ? "wishlist" : "stock-control");
}

function navigateToStock() {
  goDashNav("stock");
}
window.navigateToStock = navigateToStock;
