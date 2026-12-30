// Quotations and held orders: both keep a list of products until they are sold.

import { askYesNo } from "../ui/ask.js?build=b260b2199a62";
import { escapeHtml, fmt, fmtTime, money, todayDateStr, jsArg } from "../core/format.js?build=b260b2199a62";
import { dbAll } from "../db/store.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import { once } from "../ui/once.js?build=b260b2199a62";
import { renderDataTable, tableDate } from "../ui/data-table.js?build=b260b2199a62";
import { printDocument } from "../ui/print.js?build=b260b2199a62";
import { requirePermission } from "../auth/access.js?build=b260b2199a62";
import { loadCustomers, saveCustomer } from "../customers/accounts.js?build=b260b2199a62";
import { businessDetails, taxInside } from "../settings/business.js?build=b260b2199a62";
import { payHereLine } from "../sales/receipt.js?build=b260b2199a62";
import { fillCart } from "../sales/cart.js?build=b260b2199a62";
import { deleteRecord, getRecord, listRecords, newReference, saveRecord } from "./store.js?build=b260b2199a62";
import { clearDraft } from "./drafts.js?build=b260b2199a62";
import { checkedLines, linesTotal, startLineEditor } from "./line-editor.js?build=b260b2199a62";
import { docLinesTable, docTotals, statusBadge } from "./purchases.js?build=b260b2199a62";
import { openModule, showModule } from "./pages.js?build=b260b2199a62";

const QUOTE_STATUS = { open: ["Open", "info"], accepted: ["Accepted", "success"], declined: ["Declined", ""], sold: ["Sold", "success"], expired: ["Expired", "warning"], voided: ["Sale voided", "warning"] };

// "Sold" is written on the quotation once. Whether it still holds follows from
// its sales, so voiding the sale needs no second change that could clash.
let soldLinks = new Set();
async function loadSoldLinks() {
  soldLinks = new Set((await dbAll("sales")).filter((sale) => !sale.refundOf).flatMap((sale) => [sale.quotationId, sale.receiptId]));
  soldLinks.delete(undefined);
}
const hasSale = (quote) => soldLinks.has(quote.id) || soldLinks.has(quote.receiptId);

/** True while a sale made from this quotation still exists. */
export async function quoteWasSold(id) {
  await loadSoldLinks();
  return hasSale((await getRecord(id)) || { id });
}

const quoteState = (quote) => (quote.status === "sold" ? (hasSale(quote) ? "sold" : "voided") : quote.status === "open" && quote.validUntil && quote.validUntil < todayDateStr() ? "expired" : quote.status);
const quoteTotal = (quote) => money(linesTotal(quote.lines) - (quote.discount || 0) + (quote.delivery || 0));

export async function renderQuotations(box) {
  await loadSoldLinks();
  renderDataTable(box, "quotation", {
    title: "Quotations",
    rows: await listRecords("quotation"),
    date: (row) => row.date,
    sort: { key: "date", dir: -1 },
    open: "openQuotation",
    columns: [
      { key: "date", label: "Date", type: "date", value: (row) => row.date },
      { key: "ref", label: "Reference", value: (row) => row.ref, html: (row) => `<strong>${escapeHtml(row.ref)}</strong>` },
      { key: "customer", label: "Customer", value: (row) => row.customerName },
      { key: "valid", label: "Valid until", type: "date", value: (row) => row.validUntil },
      { key: "status", label: "Status", value: (row) => QUOTE_STATUS[quoteState(row)][0], html: (row) => statusBadge(...QUOTE_STATUS[quoteState(row)]) },
      { key: "total", label: "Total", type: "money", total: true, value: quoteTotal },
    ],
    filters: [{ key: "status", label: "Status", value: (row) => QUOTE_STATUS[quoteState(row)][0] }],
    empty: { icon: "file-lines", title: "No quotations yet", note: "Give a customer a price list they can accept later." },
  });
}

/** param: nothing for a new one, "draft" from the cart, or an ID to change. */
export async function renderQuotationForm(box, param) {
  const quote = param === "draft" ? window._quoteDraft : param ? await getRecord(param) : null;
  const customers = await loadCustomers();
  const inTwoWeeks = new Date(Date.parse(todayDateStr() + "T12:00:00Z") + 14 * 86400000).toISOString().slice(0, 10);
  box.innerHTML = `<div class="doc-form" data-quote="${param && param !== "draft" ? escapeHtml(param) : ""}">
    <section class="card form-grid">
      <div class="form-field"><label class="form-label" for="qt-customer">Customer</label><select id="qt-customer" data-change="showNewQuoteCustomer(this.value)"><option value="">Walk-in customer</option><option value="new">+ New customer</option>${customers
        .map((customer) => `<option value="${escapeHtml(customer.customerId)}"${quote?.customerId === customer.customerId ? " selected" : ""}>${escapeHtml(customer.name)}</option>`)
        .join("")}</select></div>
      <div class="form-field"><label class="form-label" for="qt-valid">Valid until</label><input id="qt-valid" type="date" value="${quote?.validUntil || inTwoWeeks}" /></div>
      <div class="is-wide form-grid" id="qt-new" hidden><div class="form-field"><label class="form-label" for="qt-name">Customer name</label><input id="qt-name" maxlength="80" /></div><div class="form-field"><label class="form-label" for="qt-phone">Phone</label><input id="qt-phone" type="tel" maxlength="20" /></div></div>
    </section>
    <section class="card"><h2 class="card-title">Products</h2><div id="qt-lines"></div></section>
    <section class="card form-grid">
      <div class="form-field"><label class="form-label" for="qt-discount">Discount</label><input id="qt-discount" type="number" min="0" step="0.01" inputmode="decimal" value="${quote?.discount || ""}" data-input="updateQuoteTotal()" /></div>
      <div class="form-field"><label class="form-label" for="qt-delivery">Delivery</label><input id="qt-delivery" type="number" min="0" step="0.01" inputmode="decimal" value="${quote?.delivery || ""}" data-input="updateQuoteTotal()" /></div>
      <div class="form-field is-wide"><label class="form-label" for="qt-note">Notes for the customer</label><textarea id="qt-note" rows="2" maxlength="300">${escapeHtml(quote?.note || "")}</textarea></div>
      <div class="doc-total is-wide"><span>Total</span><strong id="qt-total"></strong></div>
      <div class="form-actions is-wide"><button type="button" class="btn btn-filled" data-click="saveQuotation()">Save quotation</button></div>
    </section></div>`;
  await startLineEditor({
    box: document.getElementById("qt-lines"),
    lines: (quote?.lines || []).map((line) => ({ ...line })),
    price: "sell",
    priceLabel: "Price each",
    onChange: updateQuoteTotal,
  });
}

const quoteAmount = (id) => money(document.getElementById(id)?.value || 0);

function updateQuoteTotal(lines) {
  const box = document.getElementById("qt-lines");
  if (lines) box.dataset.total = linesTotal(lines);
  document.getElementById("qt-total").textContent = fmt(Number(box.dataset.total || 0) - quoteAmount("qt-discount") + quoteAmount("qt-delivery"));
}

const saveQuotation = once(async function () {
  if (!requirePermission("sell")) return;
  try {
    const id = document.querySelector("[data-quote]").dataset.quote || null;
    const lines = checkedLines();
    const discount = quoteAmount("qt-discount");
    const delivery = quoteAmount("qt-delivery");
    if (discount < 0 || delivery < 0 || (discount && discount >= linesTotal(lines))) throw new Error("The discount must be less than the total");
    const choice = document.getElementById("qt-customer").value;
    const customer =
      choice === "new"
        ? await saveCustomer({ name: document.getElementById("qt-name").value, phone: document.getElementById("qt-phone").value })
        : (await loadCustomers()).find((entry) => entry.customerId === choice);
    const values = {
      customerId: customer?.customerId || "",
      customerName: customer?.name || "Walk-in customer",
      validUntil: document.getElementById("qt-valid").value,
      lines,
      discount,
      delivery,
      note: document.getElementById("qt-note").value.trim(),
    };
    if (!id) Object.assign(values, { ref: newReference("QT"), date: todayDateStr(), status: "open" });
    const saved = await saveRecord("quotation", values, id);
    clearDraft();
    toast("Quotation " + saved.ref + " saved", "ok");
    await openModule("quotation", saved.id);
  } catch (error) {
    toast(error.message, "err");
  }
});

export async function renderQuotation(box, id) {
  const quote = await getRecord(id);
  if (!quote) return openModule("quotations");
  await loadSoldLinks();
  const state = quoteState(quote);
  const button = (label, call, style = "") => `<button type="button" class="btn ${style}" data-click="${call}">${label}</button>`;
  const key = jsArg(id);
  box.innerHTML = `<div class="doc-actions">
      ${state === "sold" ? "" : button("Sell now", `sellQuotation(${key})`, "btn-filled")}
      ${state === "open" || state === "expired" ? button("Mark accepted", `setQuotation(${key}, 'accepted')`) + button("Declined", `setQuotation(${key}, 'declined')`) : ""}
      ${button("Send on WhatsApp", `shareQuotation(${key})`)}${button("Print", `printQuotation(${key})`)}
      ${quote.status === "sold" ? "" : button("Change", `openModule('new-quotation', ${key})`) + button("Delete", `deleteQuotation(${key})`, "btn-danger")}</div>
    <section class="card">${quotePaper(quote)}</section>`;
}

function quotePaper(quote) {
  const shop = businessDetails();
  const total = quoteTotal(quote);
  const tax = taxInside(total);
  return `<div class="doc-head"><div><h2>Quotation ${escapeHtml(quote.ref)}</h2><p>${escapeHtml(tableDate(quote.date))}${quote.validUntil ? " · Valid until " + escapeHtml(tableDate(quote.validUntil)) : ""}</p></div>${statusBadge(...QUOTE_STATUS[quoteState(quote)])}</div>
    <p>For <strong>${escapeHtml(quote.customerName)}</strong></p>${docLinesTable(quote.lines, "Price")}
    ${docTotals([["Products", linesTotal(quote.lines)], ["Discount", -quote.discount], ["Delivery", quote.delivery], [`Total${tax ? ` (includes ${escapeHtml(shop.taxName)} ${fmt(tax)})` : ""}`, total]])}
    ${payHereLine(shop) ? `<p>Pay by M-Pesa: ${escapeHtml(payHereLine(shop))}</p>` : ""}
    ${quote.note ? `<p class="page-desc">${escapeHtml(quote.note)}</p>` : ""}`;
}

export async function renderHeldOrders(box) {
  renderDataTable(box, "held", {
    title: "Held orders",
    rows: await listRecords("held"),
    sort: { key: "date", dir: -1 },
    columns: [
      { key: "name", label: "Order", value: (row) => row.name, html: (row) => `<strong>${escapeHtml(row.name)}</strong>` },
      { key: "date", label: "Held", value: (row) => tableDate(row.createdAt) + ", " + fmtTime(row.createdAt), sortValue: (row) => row.createdAt },
      { key: "products", label: "Products", value: (row) => row.lines.map((line) => line.name + " x " + line.qty).join(", ") },
      { key: "by", label: "Held by", value: (row) => row.createdBy },
      { key: "total", label: "Total", type: "money", total: true, value: (row) => row.total },
    ],
    actions: (row) => `<button type="button" class="btn btn-tonal" data-click="resumeHeldOrder(${jsArg(row.id)})">Continue</button><button type="button" class="icon-btn" data-click="deleteHeldOrder(${jsArg(row.id)})" aria-label="Delete ${escapeHtml(row.name)}"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>`,
    empty: { icon: "pause", title: "No held orders", note: "Choose Hold in the cart to serve someone else first." },
  });
}

Object.assign(window, {
  showNewQuoteCustomer(choice) {
    document.getElementById("qt-new").hidden = choice !== "new";
  },
  updateQuoteTotal,
  saveQuotation,
  openQuotation: (id) => openModule("quotation", id),
  sellQuotation: once(async (id) => {
    if (!requirePermission("sell")) return;
    try {
      await fillCart(await getRecord(id), { quotationId: id });
    } catch (error) {
      toast(error.message, "err");
    }
  }),
  async setQuotation(id, status) {
    if (!requirePermission("sell")) return;
    await saveRecord("quotation", { status }, id);
    await showModule();
  },
  async deleteQuotation(id) {
    if (!requirePermission("sell") || !(await askYesNo("Delete this quotation?"))) return;
    await deleteRecord(id);
    toast("Quotation deleted", "ok");
    openModule("quotations");
  },
  async printQuotation(id) {
    printDocument(quotePaper(await getRecord(id)));
  },
  async shareQuotation(id) {
    const quote = await getRecord(id);
    const text = [
      "*" + businessDetails().name + "*",
      "Quotation " + quote.ref + ", " + tableDate(quote.date),
      ...quote.lines.map((line) => `${line.name} x ${line.qty} = ${fmt(money(line.qty * line.price))}`),
      quote.discount ? "Discount: " + fmt(quote.discount) : "",
      quote.delivery ? "Delivery: " + fmt(quote.delivery) : "",
      "*Total: " + fmt(quoteTotal(quote)) + "*",
      quote.validUntil ? "Valid until " + tableDate(quote.validUntil) : "",
    ].filter(Boolean);
    window.open("https://wa.me/?text=" + encodeURIComponent(text.join("\n")), "_blank", "noopener");
  },
  resumeHeldOrder: once(async (id) => {
    if (!requirePermission("sell")) return;
    try {
      const held = await getRecord(id);
      if (!held) throw new Error("This order was already opened on another phone");
      if (await fillCart(held)) await deleteRecord(id);
    } catch (error) {
      toast(error.message, "err");
    }
  }),
  async deleteHeldOrder(id) {
    if (!requirePermission("sell") || !(await askYesNo("Delete this held order?"))) return;
    await deleteRecord(id);
    await showModule();
  },
});
