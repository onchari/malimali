// Every page under More, and moving between them. The sidebar, the More menu
// and the page heading all come from this list.

import { escapeHtml } from "../core/format.js?build=b260b2199a62";
import { setPageTitle, showPage } from "../ui/navigation.js?build=b260b2199a62";
import { notePage } from "../ui/back-button.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import { can } from "../auth/access.js?build=b260b2199a62";
import { currentUser } from "../auth/session.js?build=b260b2199a62";
import { addMaster, renderMaster } from "./masters.js?build=b260b2199a62";
import { renderPurchase, renderPurchaseForm, renderPurchaseReturnForm, renderPurchaseReturns, renderPurchases } from "./purchases.js?build=b260b2199a62";
import { renderCreditDue, renderSaleChanges, reportStaff } from "./sale-pages.js?build=b260b2199a62";
import { renderMoneyCheck } from "./money-check-page.js?build=b260b2199a62";
import { renderSalesCheck } from "../sales/sales-check.js?build=b260b2199a62";
import { renderHeldOrders, renderQuotation, renderQuotationForm, renderQuotations } from "./quotations.js?build=b260b2199a62";
import { renderInvoices, renderSalesReturns } from "./invoices.js?build=b260b2199a62";
import { addExpense, renderExpenses } from "./expenses.js?build=b260b2199a62";
import { renderStoreStock, renderTransferForm, renderTransfers } from "./transfers.js?build=b260b2199a62";
import { clearDraft, continueDraft, pauseDraft } from "./drafts.js?build=b260b2199a62";
import { renderLabels } from "./barcode.js?build=b260b2199a62";
import { renderImport } from "./import-products.js?build=b260b2199a62";
import { addCustomerRecord, addStaff, renderCustomerList, renderStaffList } from "./people.js?build=b260b2199a62";
import { renderBusinessForm, renderPermissions } from "./settings-pages.js?build=b260b2199a62";
import { renderSafetyCheck } from "../settings/safety-check.js?build=b260b2199a62";
import { reportCalendar, reportCustomers, reportExpiry, reportInvoices, reportPurchases, reportSales, reportStock, reportSuppliers } from "./reports.js?build=b260b2199a62";

const go = (key, param) => () => openModule(key, param);

/** key: [group, title, description, icon, permission, render, [button, action]] */
function modulePages() {
  const page = (group, title, note, icon, allowed, render, action, parent, draft) => ({ group, title, note, icon, allowed, render, action, parent, draft });
  return {
    invoices: page("Sales", "Invoices", "Every sale, with what was paid and what is owed.", "file-invoice", "sell", renderInvoices),
    quotations: page("Sales", "Quotations", "Price lists for customers, ready to turn into a sale.", "file-lines", "sell", renderQuotations, ["New quotation", go("new-quotation")]),
    held: page("Sales", "Held orders", "Carts set aside to finish later, on any phone.", "pause", "sell", renderHeldOrders),
    "sales-returns": page("Sales", "Sales returns", "What customers brought back.", "rotate-left", "voidSale", renderSalesReturns),
    "credit-due": page("Sales", "Credit to collect", "Who still has to pay, and when.", "hand-holding-dollar", "customers", renderCreditDue),
    "sale-changes": page("Sales", "Sale changes", "Every void, edit and approval, with the reason.", "clock-rotate-left", "voidSale", renderSaleChanges),
    "sales-check": page("Sales", "Sales to check", "Saved sales whose amounts do not add up.", "circle-exclamation", "voidSale", renderSalesCheck),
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
    "money-check": page("Money", "Money check", "Do the books agree, and what to look at.", "scale-balanced", "money", renderMoneyCheck),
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
    "report-staff": page("Reports", "Staff report", "Sales, discounts, refunds, voids and cash per person.", "id-badge", "money", reportStaff),
    calendar: page("Reports", "Sales calendar", "Each day of the month at a glance.", "calendar-days", "money", reportCalendar),
    business: page("Shop", "Business details", "Name, contacts, payment numbers, currency and tax.", "shop", "staff", renderBusinessForm),
    safety: page("Shop", "Safety check", "What still leaves your money or records unprotected.", "shield-halved", "staff", renderSafetyCheck),
    // Opened from the pages above, so they are not in the menu.
    "new-purchase": page("", "Purchase", "Products you are buying.", "", "purchases", renderPurchaseForm, null, "purchases", true),
    purchase: page("", "Purchase", "", "", "purchases", renderPurchase, null, "purchases"),
    "new-purchase-return": page("", "Return to supplier", "", "", "purchases", renderPurchaseReturnForm, null, "purchases"),
    "new-quotation": page("", "Quotation", "Products and prices for the customer.", "", "sell", renderQuotationForm, null, "quotations", true),
    quotation: page("", "Quotation", "", "", "sell", renderQuotation, null, "quotations"),
    "new-transfer": page("", "New transfer", "Move stock between your stores.", "", "editStock", renderTransferForm, null, "transfers", true),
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
  notePage("more", key, param);
  window.scrollTo(0, 0);
}
window.openModule = openModule;
window.startAgain = () => {
  clearDraft();
  showModule();
};

/** Draw the page that is open now, also after its records change. */
export async function showModule() {
  const box = document.getElementById("module-body");
  if (!box) return;
  const { key, param } = openedModule;
  const page = modulePages()[key];
  const turn = ++moduleRender;
  pauseDraft();
  const parent = page?.parent ? modulePages()[page.parent] : null;
  document.getElementById("module-title").textContent = page ? page.title : "More";
  setPageTitle(page ? page.title : "More");
  document.getElementById("module-note").textContent = page ? page.note : "Everything else in the app.";
  const back = page?.parent || "";
  document.getElementById("module-crumb").innerHTML = page
    ? `<button type="button" data-click="openModule()">More</button><i class="fa-solid fa-chevron-right" aria-hidden="true"></i>${parent ? `<button type="button" data-click="openModule('${back}')">${escapeHtml(parent.title)}</button><i class="fa-solid fa-chevron-right" aria-hidden="true"></i>` : ""}<span>${escapeHtml(page.title)}</span>`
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
          .map(([other, entry]) => `<button type="button" class="chip${other === key ? " active" : ""}" data-click="openModule('${other}')">${escapeHtml(entry.title.replace(" report", ""))}</button>`)
          .join("")
      : "";
  const tabs = document.getElementById("module-tabs");
  const chosen = tabs.querySelector(".active");
  if (chosen) tabs.scrollLeft = chosen.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - chosen.offsetWidth) / 2;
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
    else if (page.draft && param !== "draft") continueDraft(target, key + (param ? ":" + param : ""), !!param);
  } catch (error) {
    console.error("[" + key + "]", error);
    if (turn === moduleRender)
      box.innerHTML = `<div class="error-state" role="alert"><strong>This page could not load</strong><span>${escapeHtml(error.message)}</span><button type="button" class="btn" data-click="openModule('${key}')">Try again</button></div>`;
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
    `<button type="button" class="menu-card" data-click="${call}"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span></button>`;
  const groups = [...groupedPages()].map(([group, pages]) => {
    const links = pages.map(([key, page]) => link(`openModule('${key}')`, page.icon, page.title, page.note));
    if (group === "Shop") links.push(...settingsLinks(link));
    return `<h2 class="sec-label">${group}</h2><div class="menu-grid">${links.join("")}</div>`;
  });
  const search = `<div class="search-wrap menu-search"><i class="fa-solid fa-magnifying-glass s-icon" aria-hidden="true"></i><input class="search-input" type="search" id="menu-search" placeholder="Find a page" aria-label="Find a page" autocomplete="off" data-input="filterModuleMenu(this.value)" data-keydown="openFirstModule(event)" /></div><p class="empty-state" id="menu-none" role="status" hidden></p>`;
  box.innerHTML = search + groups.join("") + (groupedPages().has("Shop") ? "" : `<h2 class="sec-label">Shop</h2><div class="menu-grid">${settingsLinks(link).join("")}</div>`);
}

function filterModuleMenu(text) {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let found = 0;
  for (const grid of document.querySelectorAll("#module-body .menu-grid")) {
    let here = 0;
    for (const card of grid.children) {
      const name = (grid.previousElementSibling.textContent + " " + card.textContent).toLowerCase();
      card.hidden = !words.every((word) => name.includes(word));
      if (!card.hidden) here += 1;
    }
    grid.hidden = grid.previousElementSibling.hidden = !here;
    found += here;
  }
  const none = document.getElementById("menu-none");
  none.hidden = found > 0;
  none.textContent = found ? "" : "No page matches “" + text.trim() + "”.";
}
window.filterModuleMenu = filterModuleMenu;
window.openFirstModule = (event) => {
  if (event.key === "Enter" && event.target.value.trim()) document.querySelector("#module-body .menu-card:not([hidden])")?.click();
};

function settingsLinks(link) {
  const links = [];
  if (currentUser.tabs.includes("settings")) links.push(link("showPage('settings')", "gear", "Settings", "Appearance, categories, sync and updates."));
  const ai = window.aiReady?.() ? "Ask about your stock and sales." : "Needs a free key, added in Settings.";
  if (can("seeCost")) links.push(link("openAIPanel()", "wand-magic-sparkles", "AI assistant", ai));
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
      return `<button type="button" class="nav-btn" data-module-link="${key}" title="${title}" data-click="openModule('${key}')"><span class="icon"><i class="fa-solid fa-${pages[key].icon}"></i></span>${title}</button>`;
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
