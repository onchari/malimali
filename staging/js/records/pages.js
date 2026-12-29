// Every page under More, and moving between them. The sidebar, the More menu
// and the page heading all come from this list.

import { escapeHtml } from "../core/format.js";
import { showPage } from "../ui/navigation.js";
import { toast } from "../ui/dom.js";
import { can } from "../auth/access.js";
import { currentUser } from "../auth/session.js";
import { addMaster, renderMaster } from "./masters.js";
import { renderPurchase, renderPurchaseForm, renderPurchaseReturnForm, renderPurchaseReturns, renderPurchases } from "./purchases.js";
import { renderHeldOrders, renderQuotation, renderQuotationForm, renderQuotations } from "./quotations.js";
import { renderInvoices, renderSalesReturns } from "./invoices.js";
import { addExpense, renderExpenses } from "./expenses.js";
import { renderStoreStock, renderTransferForm, renderTransfers } from "./transfers.js";
import { renderLabels } from "./barcode.js";
import { renderImport } from "./import-products.js";
import { addCustomerRecord, addStaff, renderCustomerList, renderStaffList } from "./people.js";
import { renderBusinessForm, renderPermissions } from "./settings-pages.js";
import { reportCalendar, reportCustomers, reportExpiry, reportInvoices, reportPurchases, reportSales, reportStock, reportSuppliers } from "./reports.js";

const go = (key, param) => () => openModule(key, param);

/** key: [group, title, description, icon, permission, render, [button, action]] */
function modulePages() {
  const page = (group, title, note, icon, allowed, render, action, parent) => ({ group, title, note, icon, allowed, render, action, parent });
  return {
    invoices: page("Sales", "Invoices", "Every sale, with what was paid and what is owed.", "file-invoice", "sell", renderInvoices),
    quotations: page("Sales", "Quotations", "Price lists for customers, ready to turn into a sale.", "file-lines", "sell", renderQuotations, ["New quotation", go("new-quotation")]),
    held: page("Sales", "Held orders", "Carts set aside to finish later, on any phone.", "pause", "sell", renderHeldOrders),
    "sales-returns": page("Sales", "Sales returns", "What customers brought back.", "rotate-left", "voidSale", renderSalesReturns),
    purchases: page("Purchases", "Purchases", "Orders, deliveries and what you owe suppliers.", "truck", "purchases", renderPurchases, ["New purchase", go("new-purchase")]),
    "purchase-returns": page("Purchases", "Purchase returns", "Products sent back to suppliers.", "truck-ramp-box", "purchases", renderPurchaseReturns),
    suppliers: page("Purchases", "Suppliers", "Who you buy from and what you owe them.", "truck-field", "purchases", (box) => renderMaster(box, "supplier"), ["Add supplier", () => addMaster("supplier")]),
    brands: page("Products", "Brands", "Group products by the brand on them.", "tag", "editStock", (box) => renderMaster(box, "brand"), ["Add brand", () => addMaster("brand")]),
    import: page("Products", "Import products", "Add many products at once from a spreadsheet.", "file-arrow-up", "editStock", renderImport),
    labels: page("Products", "Barcode labels", "Print labels a code scanner can read.", "barcode", "addStock", renderLabels),
    expiry: page("Products", "Expiry dates", "Products that have expired or soon will.", "calendar-xmark", "addStock", reportExpiry),
    stores: page("Stores", "Stores", "Your other stores and the stock they hold.", "store", "editStock", (box) => renderMaster(box, "store"), ["Add store", () => addMaster("store")]),
    transfers: page("Stores", "Transfers", "Stock moved between your stores.", "right-left", "editStock", renderTransfers, ["New transfer", go("new-transfer")]),
    "store-stock": page("Stores", "Stock at other stores", "What each store holds now.", "warehouse", "editStock", renderStoreStock),
    expenses: page("Money", "Expenses", "What it costs to run the shop.", "receipt", "money", renderExpenses, ["Add expense", addExpense]),
    "expense-categories": page("Money", "Expense categories", "Your own names for expenses.", "folder-tree", "money", (box) => renderMaster(box, "expense_category"), ["Add category", () => addMaster("expense_category")]),
    customers: page("People", "Customers", "Contacts, debts and deposits.", "users", "customers", renderCustomerList, ["Add customer", addCustomerRecord]),
    staff: page("People", "Staff", "Who can sign in, and their role.", "id-badge", "staff", renderStaffList, ["Add staff", addStaff]),
    permissions: page("People", "Permissions", "What each role may do.", "user-shield", "staff", renderPermissions),
    "report-sales": page("Reports", "Sales report", "Sold quantity, sales and profit per product.", "chart-line", "money", reportSales),
    "report-stock": page("Reports", "Stock report", "Quantity, cost and value of every product.", "boxes-stacked", "money", reportStock),
    "report-invoices": page("Reports", "Invoice report", "Sales by receipt, customer and seller.", "file-invoice", "money", reportInvoices),
    "report-purchases": page("Reports", "Purchase report", "What was bought and what it cost.", "truck", "purchases", reportPurchases),
    "report-suppliers": page("Reports", "Supplier report", "Bought, paid and owed per supplier.", "truck-field", "purchases", reportSuppliers),
    "report-customers": page("Reports", "Customer report", "Who buys the most, and who owes.", "users", "money", reportCustomers),
    calendar: page("Reports", "Sales calendar", "Each day of the month at a glance.", "calendar-days", "money", reportCalendar),
    business: page("Shop", "Business details", "Name, contacts, payment numbers, currency and tax.", "shop", "staff", renderBusinessForm),
    // Opened from the pages above, so they are not in the menu.
    "new-purchase": page("", "Purchase", "Products you are buying.", "", "purchases", renderPurchaseForm, null, "purchases"),
    purchase: page("", "Purchase", "", "", "purchases", renderPurchase, null, "purchases"),
    "new-purchase-return": page("", "Return to supplier", "", "", "purchases", renderPurchaseReturnForm, null, "purchases"),
    "new-quotation": page("", "Quotation", "Products and prices for the customer.", "", "sell", renderQuotationForm, null, "quotations"),
    quotation: page("", "Quotation", "", "", "sell", renderQuotation, null, "quotations"),
    "new-transfer": page("", "New transfer", "Move stock between your stores.", "", "editStock", renderTransferForm, null, "transfers"),
  };
}

let openedModule = { key: "", param: null };
let moduleRender = 0;

export async function openModule(key = "", param = null) {
  if (!currentUser) return;
  const page = modulePages()[key];
  if (key && !page) return;
  if (page && !can(page.allowed)) return toast("Your account is not allowed to open this. Ask a manager.", "err");
  openedModule = { key, param };
  showPage("more");
  window.scrollTo(0, 0);
}
window.openModule = openModule;

/** Draw the page that is open now, also after its records change. */
export async function showModule() {
  const box = document.getElementById("module-body");
  if (!box) return;
  const { key, param } = openedModule;
  const page = modulePages()[key];
  const turn = ++moduleRender;
  const parent = page?.parent ? modulePages()[page.parent] : null;
  document.getElementById("module-title").textContent = page ? page.title : "More";
  document.getElementById("module-note").textContent = page ? page.note : "Everything else in the app.";
  const back = page?.parent || "";
  document.getElementById("module-crumb").innerHTML = page
    ? `<button type="button" onclick="openModule()">More</button><i class="fa-solid fa-chevron-right" aria-hidden="true"></i>${parent ? `<button type="button" onclick="openModule('${back}')">${escapeHtml(parent.title)}</button><i class="fa-solid fa-chevron-right" aria-hidden="true"></i>` : ""}<span>${escapeHtml(page.title)}</span>`
    : "";
  const backButton = document.getElementById("module-back");
  backButton.hidden = !page;
  backButton.onclick = () => openModule(back);
  const action = document.getElementById("module-action");
  action.hidden = !page?.action;
  if (page?.action) {
    action.querySelector("span").textContent = page.action[0];
    action.onclick = page.action[1];
  }
  document.getElementById("module-tabs").innerHTML =
    page?.group === "Reports"
      ? groupedPages()
          .get("Reports")
          .map(([other, entry]) => `<button type="button" class="chip${other === key ? " active" : ""}" onclick="openModule('${other}')">${escapeHtml(entry.title.replace(" report", ""))}</button>`)
          .join("")
      : "";
  markSidebar();
  if (!page) return drawModuleMenu(box);
  if (box.dataset.module !== key) box.innerHTML = '<div class="card skeleton" style="height: 220px"></div>';
  box.dataset.module = key;
  try {
    // Each page draws into its own box, so a slow one cannot land on the next.
    const target = document.createElement("div");
    box.replaceChildren(target);
    await page.render(target, param);
    if (turn !== moduleRender) target.remove();
  } catch (error) {
    console.error("[" + key + "]", error);
    if (turn === moduleRender)
      box.innerHTML = `<div class="error-state" role="alert"><strong>This page could not load</strong><span>${escapeHtml(error.message)}</span><button type="button" class="btn" onclick="openModule('${key}')">Try again</button></div>`;
  }
}

function groupedPages() {
  const groups = new Map();
  for (const [key, page] of Object.entries(modulePages()))
    if (page.group && can(page.allowed)) groups.set(page.group, [...(groups.get(page.group) || []), [key, page]]);
  return groups;
}

function drawModuleMenu(box) {
  delete box.dataset.module;
  const link = (call, icon, title, note) =>
    `<button type="button" class="menu-card" onclick="${call}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span></button>`;
  const groups = [...groupedPages()].map(([group, pages]) => {
    const links = pages.map(([key, page]) => link(`openModule('${key}')`, page.icon, page.title, page.note));
    if (group === "Shop") links.push(...settingsLinks(link));
    return `<h2 class="sec-label">${group}</h2><div class="menu-grid">${links.join("")}</div>`;
  });
  box.innerHTML = groups.join("") + (groupedPages().has("Shop") ? "" : `<h2 class="sec-label">Shop</h2><div class="menu-grid">${settingsLinks(link).join("")}</div>`);
}

function settingsLinks(link) {
  const links = [];
  if (currentUser.tabs.includes("settings")) links.push(link("showPage('settings')", "gear", "Settings", "Appearance, categories, sync and updates."));
  const ai = window.aiReady?.() ? "Ask about your stock and sales." : "Needs a free key, added in Settings.";
  links.push(link("openAIPanel()", "wand-magic-sparkles", "AI assistant", ai));
  return links;
}

const SIDEBAR_PAGES = ["purchases", "suppliers", "customers", "quotations", "expenses", "report-sales"];

/** Shortcuts under the main menu on wide screens. */
export function drawSidebar() {
  const box = document.getElementById("nav-extra");
  if (!box || !currentUser) return;
  const pages = modulePages();
  box.innerHTML = SIDEBAR_PAGES.filter((key) => can(pages[key].allowed))
    .map((key) => {
      const title = key === "report-sales" ? "Reports" : pages[key].title;
      return `<button type="button" class="nav-btn" data-module-link="${key}" title="${title}" onclick="openModule('${key}')"><span class="icon"><i class="fa-solid fa-${pages[key].icon}"></i></span>${title}</button>`;
    })
    .join("");
}

function markSidebar() {
  const { key } = openedModule;
  const page = modulePages()[key];
  const shown = page?.parent || (key.startsWith("report-") ? "report-sales" : key);
  let found = false;
  for (const button of document.querySelectorAll("[data-module-link]")) {
    const match = button.dataset.moduleLink === shown;
    button.classList.toggle("active", match);
    found ||= match;
  }
  document.getElementById("tab-more")?.classList.toggle("has-shortcut", found);
}

// Another phone changed a record: show it, unless someone is typing here.
document.addEventListener("shop-records-changed", () => {
  const page = document.getElementById("page-more");
  if (!page?.classList.contains("active")) return;
  const typing = page.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  if (!typing && !/^(new-|import|labels|business|permissions)/.test(openedModule.key)) showModule();
});
