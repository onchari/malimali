// Loads the inventory and sales HTML fragments into index.html.

async function fetchFragment(path) {
  const response = await fetch(path);
  if (!response.ok)
    throw new Error(path + " request failed: " + response.status);
  const fragment = document.createElement("template");
  fragment.innerHTML = await response.text();
  return fragment.content;
}

function mountTemplate(fragment, templateId, mountId) {
  const template = fragment.querySelector("#" + templateId);
  const mount = document.getElementById(mountId);
  if (!template || !mount) throw new Error("Unable to mount " + templateId);
  mount.replaceWith(document.importNode(template.content, true));
}

// The sales page uses the shared stock list as a search box with results.
function configureSalesStocklist(stocklist) {
  const component = stocklist.querySelector("[data-stocklist]");
  const search = stocklist.querySelector("[data-stocklist-search]");
  const results = stocklist.querySelector("[data-stocklist-sell-results]");
  const status = stocklist.querySelector("[data-stocklist-sell-status]");
  if (!component || !search || !results || !status)
    throw new Error("Sales stock list is missing its unified search controls");

  component.setAttribute("data-stocklist-sales", "");
  search.id = "sell-search";
  search.classList.add("sell-search-input");
  search.setAttribute("role", "combobox");
  search.setAttribute("aria-autocomplete", "list");
  search.setAttribute("aria-haspopup", "listbox");
  search.setAttribute("aria-expanded", "false");
  search.setAttribute("aria-controls", "sell-results");
  search.setAttribute("aria-describedby", "sell-search-status");
  results.id = "sell-results";
  status.id = "sell-search-status";
  stocklist.querySelector("[data-stocklist-scan]").id = "scan-button";
}

export async function mountShell() {
  const [inventory, stocklist, sales] = await Promise.all([
    fetchFragment("Inventory/inventory.html?build=51b86018488d"),
    fetchFragment("Inventory/stocklist.html?build=51b86018488d"),
    fetchFragment("Sales/sales.html?build=51b86018488d"),
  ]);

  mountTemplate(inventory, "inventory-pages-template", "inventory-pages-mount");
  mountTemplate(inventory, "inventory-add-template", "inventory-add-mount");
  mountTemplate(
    inventory,
    "inventory-detail-sheets-template",
    "inventory-detail-sheets-mount",
  );
  mountTemplate(
    inventory,
    "inventory-photo-import-template",
    "inventory-photo-import-mount",
  );
  mountTemplate(sales, "sales-page-template", "sales-page-mount");
  mountTemplate(sales, "sales-detail-sheet-template", "sales-detail-sheet-mount");

  // Mounted last: these placeholders are inside the inventory and sales pages.
  mountTemplate(stocklist, "stocklist-template", "stocklist-inventory-mount");
  const salesList = stocklist.querySelector("#stocklist-template");
  configureSalesStocklist(salesList.content);
  mountTemplate(stocklist, "stocklist-template", "stocklist-sales-mount");
}
