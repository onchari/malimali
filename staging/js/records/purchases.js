// Purchases from suppliers: order, receive into stock, pay and return.

import { askYesNo } from "../ui/ask.js?build=80e509788720";
import { escapeHtml, fmt, fmtN, money, todayDateStr, jsArg } from "../core/format.js?build=80e509788720";
import { commit } from "../db/commit.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { once } from "../ui/once.js?build=80e509788720";
import { refreshUI } from "../ui/refresh.js?build=80e509788720";
import { renderDataTable, tableDate } from "../ui/data-table.js?build=80e509788720";
import { showFormSheet } from "../ui/form-sheet.js?build=80e509788720";
import { printDocument } from "../ui/print.js?build=80e509788720";
import { requirePermission } from "../auth/access.js?build=80e509788720";
import { RECEIVE_STORES, purchaseEntry, receiveInto, stockActor } from "../inventory/stock-transactions.js?build=80e509788720";
import { MONEY_ACCOUNTS, moneyEntry } from "../finance/post-entry.js?build=80e509788720";
import { RECORD_STORE, deleteRecord, listRecords, newRecordId, newReference, putRecord, saveRecord } from "./store.js?build=80e509788720";
import { PURCHASE_STATUS, landedLines, loadPurchases, purchaseMoney, purchaseTotal, splitReturn } from "./purchase-model.js?build=80e509788720";
import { supplierPayment } from "./supplier-payments.js?build=80e509788720";
import { agreeToday, enoughMoney } from "../finance/ask-money.js?build=80e509788720";
import { businessLedgerEffects } from "../finance/ledger-model.js?build=80e509788720";
import { clearDraft } from "./drafts.js?build=80e509788720";
import { checkedLines, linesTotal, startLineEditor } from "./line-editor.js?build=80e509788720";
import { findProduct, loadProducts } from "./products.js?build=80e509788720";
import { addMaster } from "./masters.js?build=80e509788720";
import { openModule, showModule } from "./pages.js?build=80e509788720";

export const statusBadge = (text, tone) => (text ? `<span class="badge${tone ? " badge-" + tone : ""}">${escapeHtml(text)}</span>` : "");
const payTone = { Paid: "success", "Part paid": "warning", "Not paid": "error", "Paid too much": "error" };
const PURCHASE_STORES = [...RECEIVE_STORES, RECORD_STORE];

export async function renderPurchases(box) {
  const rows = await loadPurchases();
  renderDataTable(box, "purchase", {
    title: "Purchases",
    rows,
    date: (row) => row.date,
    sort: { key: "date", dir: -1 },
    open: "openPurchase",
    columns: [
      { key: "date", label: "Date", type: "date", value: (row) => row.date },
      { key: "ref", label: "Reference", value: (row) => row.ref, html: (row) => `<strong>${escapeHtml(row.ref)}</strong>` },
      { key: "supplier", label: "Supplier", value: (row) => row.supplierName },
      { key: "status", label: "Status", value: (row) => PURCHASE_STATUS[row.status][0], html: (row) => statusBadge(...PURCHASE_STATUS[row.status]) },
      { key: "total", label: "Total", type: "money", total: true, value: (row) => row.total },
      { key: "paid", label: "Paid", type: "money", total: true, value: (row) => row.paid },
      { key: "due", label: "Owed", type: "money", total: true, value: (row) => row.due },
      { key: "pay", label: "Payment", value: (row) => row.payState, html: (row) => statusBadge(row.payState, payTone[row.payState]) },
    ],
    filters: [
      { key: "supplier", label: "Supplier", value: (row) => row.supplierName },
      { key: "status", label: "Status", value: (row) => PURCHASE_STATUS[row.status][0] },
    ],
    empty: { icon: "truck", title: "No purchases yet", note: "Add an order, then receive it to put the products in stock." },
  });
}

/** The add and edit page. `param` is an ordered purchase to change. */
export async function renderPurchaseForm(box, param) {
  const purchase = param ? (await loadPurchases()).find((entry) => entry.id === param) : null;
  if (param && purchase?.status !== "ordered") return openModule("purchases");
  const suppliers = await listRecords("supplier");
  const option = (supplier) => `<option value="${escapeHtml(supplier.id)}"${purchase?.supplierId === supplier.id ? " selected" : ""}>${escapeHtml(supplier.name)}</option>`;
  box.innerHTML = `<div class="doc-form" data-purchase="${escapeHtml(param || "")}">
    <section class="card form-grid">
      <div class="form-field"><label class="form-label" for="po-supplier">Supplier <span class="add-required">*</span></label>
        <div class="field-with-btn"><select id="po-supplier"><option value="">Choose a supplier</option>${suppliers.map(option).join("")}</select>
        <button type="button" class="btn" data-click="addPurchaseSupplier()"><i class="fa-solid fa-plus" aria-hidden="true"></i> New</button></div></div>
      <div class="form-field"><label class="form-label" for="po-date">Date</label><input id="po-date" type="date" max="${todayDateStr()}" value="${purchase?.date || todayDateStr()}" /></div>
      <div class="form-field"><label class="form-label" for="po-invoice">Their invoice number</label><input id="po-invoice" maxlength="60" value="${escapeHtml(purchase?.invoice || "")}" /></div>
    </section>
    <section class="card"><h2 class="card-title">Products</h2><div id="po-lines"></div></section>
    <section class="card form-grid">
      <div class="form-field"><label class="form-label" for="po-discount">Discount</label><input id="po-discount" type="number" min="0" step="0.01" inputmode="decimal" value="${purchase?.discount || ""}" data-input="updatePurchaseTotal()" /></div>
      <div class="form-field"><label class="form-label" for="po-delivery">Delivery and other costs</label><input id="po-delivery" type="number" min="0" step="0.01" inputmode="decimal" value="${purchase?.delivery || ""}" data-input="updatePurchaseTotal()" /><small class="add-hint">Shared over the products, so their buying price is what you really paid.</small></div>
      <div class="form-field is-wide"><label class="form-label" for="po-note">Notes</label><textarea id="po-note" rows="2" maxlength="300">${escapeHtml(purchase?.note || "")}</textarea></div>
      <div class="doc-total is-wide"><span>Total</span><strong id="po-total"></strong></div>
      <div class="form-actions is-wide"><button type="button" class="btn" data-click="savePurchase(false)">Save as order</button>
        <button type="button" class="btn btn-filled" data-click="savePurchase(true)">Save and receive into stock</button></div>
    </section></div>`;
  await startLineEditor({
    box: document.getElementById("po-lines"),
    lines: purchase ? purchase.lines.map((line) => ({ ...line })) : [],
    price: "buy",
    priceLabel: "Buying price each",
    trackedOnly: true,
    onChange: updatePurchaseTotal,
  });
}

const amountOf = (id) => money(document.getElementById(id)?.value || 0);

function updatePurchaseTotal(lines) {
  if (lines) document.getElementById("po-lines").dataset.total = linesTotal(lines);
  const goods = Number(document.getElementById("po-lines").dataset.total || 0);
  document.getElementById("po-total").textContent = fmt(goods - amountOf("po-discount") + amountOf("po-delivery"));
}

const savePurchase = once(async function (receiveNow) {
  if (!requirePermission("purchases")) return;
  try {
    const select = document.getElementById("po-supplier");
    if (!select.value) throw new Error("Choose the supplier");
    const id = document.querySelector("[data-purchase]").dataset.purchase || null;
    const values = {
      supplierId: select.value,
      supplierName: select.selectedOptions[0].textContent,
      date: document.getElementById("po-date").value || todayDateStr(),
      invoice: document.getElementById("po-invoice").value.trim(),
      lines: checkedLines(),
      discount: amountOf("po-discount"),
      delivery: amountOf("po-delivery"),
      note: document.getElementById("po-note").value.trim(),
      status: "ordered",
    };
    if (values.date > todayDateStr()) throw new Error("The date cannot be in the future");
    if (values.discount < 0 || values.delivery < 0) throw new Error("Discount and delivery must be 0 or more");
    if (purchaseTotal(values).total < 0) throw new Error("The discount is more than the products cost");
    if (!id) values.ref = newReference("PO");
    const saved = await saveRecord("purchase", values, id);
    clearDraft();
    toast("Purchase " + saved.ref + " saved", "ok");
    await openModule("purchase", saved.id);
    if (receiveNow) receivePurchase(saved.id);
  } catch (error) {
    toast(error.message, "err");
  }
});

function receivePurchase(id) {
  if (!requirePermission("purchases")) return;
  loadPurchases().then((purchases) => {
    const purchase = purchases.find((entry) => entry.id === id);
    if (!purchase || purchase.status !== "ordered") return toast("This purchase was already received", "err");
    showFormSheet({
      title: "Receive " + purchase.ref,
      note: "The products go into stock now. Whatever you do not pay today stays as money you owe " + purchase.supplierName + ".",
      button: "Receive into stock",
      fields: [
        { name: "paid", label: "Paying now", type: "money", value: purchase.total, hint: "Total " + fmt(purchase.total) },
        { name: "account", label: "Pay from", type: "select", options: MONEY_ACCOUNTS },
      ],
      save: (values) => receiveIntoStock(purchase, values),
    });
  });
}

async function receiveIntoStock(purchase, { paid, account }) {
  const paying = money(paid || 0);
  if (paying > purchase.total) throw new Error("That is more than the total of " + fmt(purchase.total));
  if (paying > 0 && !(await enoughMoney(account, paying))) throw new Error("Not saved. Pay less now, or pay from another account");
  const extra = await agreeToday();
  if (!extra) return toast("Not saved", "");
  const products = await loadProducts();
  const lines = landedLines(purchase).map((line) => {
    const product = findProduct(products, line);
    if (!product) throw new Error(line.name + " is not in the stock list any more. Restore it, or remove it from this order");
    return { ...line, product };
  });
  await commit(PURCHASE_STORES, async (t) => {
    const row = await t.get(RECORD_STORE, purchase.id);
    const current = row && JSON.parse(row.json);
    if (current?.status !== "ordered") throw new Error("This purchase was already received");
    let pieces = 0;
    for (const line of lines) {
      await receiveInto(t, line.product.itemId, [{ sizeId: line.product.sizeId, qty: line.qty, unitBuy: line.unitCost, value: line.value }], purchase.id.replace(/:/g, "_"));
      pieces += line.qty;
    }
    const link = purchase.id.replace(/:/g, "_");
    const entry = purchaseEntry({ name: purchase.ref + " from " + purchase.supplierName }, purchase.total, pieces, "Purchase", "credit");
    if (entry) await t.add("finances", { ...entry, ...extra, fbId: "fin_" + link, purchaseId: purchase.id, party: purchase.supplierName });
    if (paying > 0) await t.add("finances", supplierPayment(purchase, paying, account, { ...extra, fbId: "fin_first_" + link }));
    await putRecord(t, { ...current, id: purchase.id, status: "received", receivedAt: new Date().toISOString(), receivedBy: stockActor() });
  });
  toast(purchase.ref + " is in stock", "ok");
  await refreshUI();
  await showModule();
}

/** One purchase: its products, payments and what can be done next. */
export async function renderPurchase(box, id) {
  const purchase = (await loadPurchases()).find((entry) => entry.id === id);
  if (!purchase) return openModule("purchases");
  const button = (label, call, style = "") => `<button type="button" class="btn ${style}" data-click="${call}(${jsArg(id)})">${label}</button>`;
  const ordered = purchase.status === "ordered";
  const supplier = (await listRecords("supplier")).find((entry) => entry.id === purchase.supplierId);
  box.innerHTML = `<div class="doc-actions">
      ${ordered ? button("Receive into stock", "receivePurchase", "btn-filled") : ""}
      ${purchase.due > 0 ? button("Pay supplier", "payPurchase", "btn-filled") : ""}
      ${ordered ? button("Change", "editPurchase") + button("Delete", "deletePurchase", "btn-danger") : ""}
      ${purchase.status === "received" ? button("Return products", "returnPurchase") : ""}
      ${button("Print", "printPurchase")}</div>
    <div class="stat-grid">
      <div class="stat"><span class="stat-label">Total</span><span class="stat-value">${fmt(purchase.total)}</span></div>
      <div class="stat"><span class="stat-label">Paid</span><span class="stat-value">${fmt(purchase.paid)}</span></div>
      ${purchase.returned ? `<div class="stat"><span class="stat-label">Returned goods</span><span class="stat-value">${fmt(purchase.returned)}</span></div>` : ""}
      ${purchase.refunded ? `<div class="stat"><span class="stat-label">Refunded to you</span><span class="stat-value">${fmt(purchase.refunded)}</span></div>` : ""}
      <div class="stat${purchase.due > 0 ? " is-error" : ""}"><span class="stat-label">You owe</span><span class="stat-value">${fmt(purchase.due)}</span></div></div>
    ${purchase.over > 0 ? `<div class="card" role="alert"><strong>Paid ${fmt(purchase.over)} too much</strong><p class="page-desc">This can happen when two phones record the same payment before they sync. If the money was paid only once, reverse the extra payment under Finances, Business Ledger.</p></div>` : ""}
    <section class="card" id="purchase-paper">${purchasePaper(purchase, supplier)}</section>
    ${
      purchase.payments.length
        ? `<section class="card"><h2 class="card-title">Payments</h2>${purchase.payments.map((entry) => `<div class="list-row"><span class="list-main"><strong>${fmt(entry.amount)}</strong><small>${escapeHtml(tableDate(entry.date))} · ${escapeHtml(Object.fromEntries(MONEY_ACCOUNTS)[entry.account] || entry.account)}</small></span><span>${escapeHtml(entry.createdBy || "")}</span></div>`).join("")}</section>`
        : ""
    }`;
}

function purchasePaper(purchase, supplier) {
  return `<div class="doc-head"><div><h2>Purchase ${escapeHtml(purchase.ref)}</h2><p>${escapeHtml(tableDate(purchase.date))}${purchase.invoice ? " · Invoice " + escapeHtml(purchase.invoice) : ""}</p></div>${statusBadge(...PURCHASE_STATUS[purchase.status])}</div>
    <p><strong>${escapeHtml(purchase.supplierName)}</strong><br>${escapeHtml([supplier?.phone, supplier?.address].filter(Boolean).join(" · "))}</p>
    ${docLinesTable(purchase.lines, "Buying price")}
    ${docTotals([["Products", purchase.goods], ["Discount", -purchase.discount], ["Delivery and other costs", purchase.delivery], ["Total", purchase.total]])}
    ${purchase.note ? `<p class="page-desc">${escapeHtml(purchase.note)}</p>` : ""}`;
}

export const docLinesTable = (lines, priceLabel) =>
  `<div class="table-scroll"><table class="data-table doc-lines"><thead><tr><th>Product</th><th class="num">Quantity</th><th class="num">${priceLabel}</th><th class="num">Total</th></tr></thead><tbody>${lines
    .map((line) => `<tr><td data-label="Product"><strong>${escapeHtml(line.name)}</strong></td><td class="num" data-label="Quantity">${fmtN(line.qty)}</td><td class="num" data-label="${priceLabel}">${fmt(line.price)}</td><td class="num" data-label="Total">${fmt(money(line.qty * line.price))}</td></tr>`)
    .join("")}</tbody></table></div>`;

/** The sums under a document; empty ones are left out. The last row is the total. */
export const docTotals = (rows) =>
  `<dl class="doc-sums">${rows.filter(([, value], i) => value || i === rows.length - 1).map(([label, value], i, all) => `<div${i === all.length - 1 ? ' class="is-total"' : ""}><dt>${label}</dt><dd>${fmt(value)}</dd></div>`).join("")}</dl>`;

function returnPurchase(id) {
  if (requirePermission("purchases")) openModule("new-purchase-return", id);
}

const sameLine = (a, b) => a.itemFbId === b.itemFbId && (a.sizeFbId || null) === (b.sizeFbId || null);

/** Pieces of each line that have not gone back yet, and what they cost together. */
function returnableLines(purchase, returns) {
  const back = returns.filter((entry) => entry.purchaseId === purchase.id).flatMap((entry) => entry.lines.map((line) => ({ ...line })));
  return landedLines(purchase).map((line) => {
    let left = line.qty;
    let value = line.value;
    for (const other of back) {
      if (!sameLine(other, line)) continue;
      const taken = Math.min(left, other.qty);
      const cost = taken === other.qty ? other.value ?? money(taken * other.unitCost) : money(taken * other.unitCost);
      other.qty -= taken;
      other.value = money((other.value ?? 0) - cost);
      left -= taken;
      value = money(value - cost);
    }
    return { ...line, left, leftValue: left ? Math.max(0, value) : 0 };
  });
}

const returnValue = (line, qty) => (qty === line.left ? line.leftValue : money((line.leftValue * qty) / line.left));

export async function renderPurchaseReturnForm(box, id) {
  const purchase = (await loadPurchases()).find((entry) => entry.id === id);
  if (purchase?.status !== "received") return openModule("purchases");
  const lines = returnableLines(purchase, await listRecords("purchase_return"));
  box.innerHTML = `<section class="card" data-return="${escapeHtml(id)}"><h2 class="card-title">Return products to ${escapeHtml(purchase.supplierName)}</h2>
    ${lines.map((line, i) => `<div class="edit-line"><div class="edit-line-name"><strong>${escapeHtml(line.name)}</strong><small>Up to ${fmtN(line.left)} at ${fmt(line.unitCost)}</small></div><label>Returning<input type="number" min="0" max="${line.left}" step="1" value="0" inputmode="numeric" data-return-line="${i}" data-input="showReturnSplit()"${line.left ? "" : " disabled"} /></label></div>`).join("")}
    <p class="page-desc" id="pr-split" role="status"></p>
    <div class="form-grid"><div class="form-field"><label class="form-label" for="pr-settle">Money comes back to</label><select id="pr-settle">${MONEY_ACCOUNTS.map(([key, name]) => `<option value="${key}">${name}</option>`).join("")}</select><small class="add-hint">Used only for the part you already paid.</small></div>
      <div class="form-field"><label class="form-label" for="pr-reason">Reason</label><input id="pr-reason" maxlength="120" /></div>
      <div class="form-actions is-wide"><button type="button" class="btn" data-click="openModule('purchase', ${jsArg(id)})">Cancel</button><button type="button" class="btn btn-filled" data-click="savePurchaseReturn()">Save return</button></div></div></section>`;
  returnForm = { purchase, lines };
  showReturnSplit();
}

let returnForm = null;

/** The lines typed so far, each with its cost. */
function typedReturn(lines) {
  return [...document.querySelectorAll("[data-return-line]")]
    .map((input) => ({ ...lines[input.dataset.returnLine], qty: Number(input.value || 0) }))
    .filter((line) => line.qty !== 0)
    .map((line) => {
      if (!Number.isInteger(line.qty) || line.qty < 0 || line.qty > line.left) throw new Error(line.name + ": enter up to " + line.left);
      return { ...line, value: returnValue(line, line.qty) };
    });
}

const linesValue = (lines) => money(lines.reduce((sum, line) => sum + line.value, 0));

function showReturnSplit() {
  const box = document.getElementById("pr-split");
  if (!box || !returnForm) return;
  let text = returnForm.purchase.due > 0 ? "You still owe " + fmt(returnForm.purchase.due) + ". Returned goods come off that first." : "";
  try {
    const amount = linesValue(typedReturn(returnForm.lines));
    if (amount) {
      const { offDebt, back } = splitReturn(amount, returnForm.purchase);
      text = [offDebt && fmt(offDebt) + " comes off what you owe", back && fmt(back) + " comes back as money"].filter(Boolean).join(", and ") + ".";
    }
  } catch (error) {
    text = error.message;
  }
  box.textContent = text;
}

const savePurchaseReturn = once(async function () {
  if (!requirePermission("purchases")) return;
  try {
    const id = document.querySelector("[data-return]").dataset.return;
    const purchase = (await loadPurchases()).find((entry) => entry.id === id);
    const products = await loadProducts();
    const wanted = typedReturn(returnForm.lines).map((line) => {
      const product = findProduct(products, line);
      if (!product) throw new Error(line.name + " is not in the stock list any more");
      return { ...line, product };
    });
    if (!wanted.length) throw new Error("Enter how many are going back");
    const account = document.getElementById("pr-settle").value;
    const reason = document.getElementById("pr-reason").value.trim();
    const extra = await agreeToday();
    if (!extra) return;
    const record = {
      id: newRecordId("purchase_return"),
      ref: newReference("PR"),
      purchaseId: id,
      purchaseRef: purchase.ref,
      supplierId: purchase.supplierId,
      supplierName: purchase.supplierName,
      date: todayDateStr(),
      reason,
    };
    await commit(PURCHASE_STORES, async (t) => {
      // Looked up again while saving: another tab may have returned or paid meanwhile.
      const rows = await t.all(RECORD_STORE);
      const returns = rows.filter((row) => String(row.id).startsWith("rec:purchase_return:")).map((row) => JSON.parse(row.json));
      const now = returnableLines(purchase, returns);
      const lines = wanted.map((line) => {
        const fresh = now.find((other) => sameLine(other, line) && other.price === line.price) || line;
        if (line.qty > fresh.left) throw new Error(line.name + ": only " + fresh.left + " can still go back");
        return { ...line, value: returnValue(fresh, line.qty) };
      });
      const amount = linesValue(lines);
      const { offDebt, back } = splitReturn(amount, purchaseMoney(purchase, await t.all("finances")));
      let stock = 0;
      for (const line of lines) {
        const item = await t.get("items", line.product.itemId);
        const size = line.product.sizeId == null ? null : await t.get("shoe_sizes", line.product.sizeId);
        try {
          const { moved } = await t.stock({ item, size, delta: -line.qty, reason: "supplier_return", refId: record.id, actor: stockActor() });
          stock = money(stock + moved.value);
        } catch (error) {
          throw new Error(line.name + ": " + error.message, { cause: error });
        }
      }
      // The pieces left at today's average cost; the supplier pays what they cost then.
      const entries = [
        offDebt > 0 && ["supplier_return_credit", offDebt, "unassigned"],
        back > 0 && ["supplier_return_refund", back, account],
      ].filter(Boolean);
      const difference = money(offDebt + back - stock);
      for (const [index, [type, part, where]] of entries.entries()) {
        const effects = businessLedgerEffects(type, part);
        Object.assign(effects, index ? { stock: 0 } : { stock: -stock, income: Math.max(0, difference), expenses: Math.max(0, -difference) });
        await t.add("finances", {
          ...moneyEntry(type, { amount: part, account: where, description: record.ref + ": returned to " + purchase.supplierName, ...extra }),
          accountingEffects: effects,
          purchaseId: id,
          supplierId: purchase.supplierId,
          party: purchase.supplierName,
        });
      }
      if (!entries.length && stock > 0) await t.add("finances", moneyEntry("stock_writeoff", { amount: stock, account: "unassigned", description: record.ref + ": returned without money back", ...extra }));
      const kept = lines.map(({ product: _product, left: _left, leftValue: _value, ...line }) => line);
      await putRecord(t, { ...record, amount, offDebt, back, settle: back > 0 ? account : "credit", lines: kept });
    });
    toast("Return " + record.ref + " saved", "ok");
    await refreshUI();
    await openModule("purchase-returns");
  } catch (error) {
    console.error("[savePurchaseReturn]", error);
    toast(error.message, "err");
  }
});

export async function renderPurchaseReturns(box) {
  renderDataTable(box, "purchase_return", {
    title: "Purchase returns",
    rows: await listRecords("purchase_return"),
    date: (row) => row.date,
    sort: { key: "date", dir: -1 },
    columns: [
      { key: "date", label: "Date", type: "date", value: (row) => row.date },
      { key: "ref", label: "Reference", value: (row) => row.ref, html: (row) => `<strong>${escapeHtml(row.ref)}</strong>` },
      { key: "supplier", label: "Supplier", value: (row) => row.supplierName },
      { key: "purchase", label: "Purchase", value: (row) => row.purchaseRef },
      { key: "products", label: "Products", value: (row) => row.lines.map((line) => line.name + " x " + line.qty).join(", ") },
      { key: "settle", label: "Settled by", value: (row) => [(row.offDebt ?? (row.settle === "credit")) && "Less owed" + (row.back ? " " + fmt(row.offDebt) : ""), row.settle !== "credit" && "Refund to " + Object.fromEntries(MONEY_ACCOUNTS)[row.settle] + (row.offDebt ? " " + fmt(row.back) : "")].filter(Boolean).join(", ") },
      { key: "amount", label: "Amount", type: "money", total: true, value: (row) => row.amount },
    ],
    empty: { icon: "rotate-left", title: "No returns to suppliers", note: "Open a received purchase and choose Return products." },
  });
}

Object.assign(window, {
  receivePurchase,
  showReturnSplit,
  returnPurchase,
  savePurchase,
  savePurchaseReturn,
  updatePurchaseTotal,
  openPurchase: (id) => openModule("purchase", id),
  editPurchase: (id) => openModule("new-purchase", id),
  addPurchaseSupplier: () =>
    addMaster("supplier", (supplier) => {
      const select = document.getElementById("po-supplier");
      select.add(new Option(supplier.name, supplier.id, true, true));
    }),
  async deletePurchase(id) {
    if (!requirePermission("purchases") || !(await askYesNo("Delete this order? Nothing in it has reached your stock."))) return;
    await deleteRecord(id);
    toast("Order deleted", "ok");
    openModule("purchases");
  },
  async printPurchase(id) {
    const purchase = (await loadPurchases()).find((entry) => entry.id === id);
    const supplier = (await listRecords("supplier")).find((entry) => entry.id === purchase.supplierId);
    printDocument(purchasePaper(purchase, supplier));
  },
});
