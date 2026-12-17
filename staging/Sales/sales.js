// Sales module logic. Shared database, sync, stock, and business-day services are provided by app.js.

function showSalesTab(tab) {
  const mainView = document.getElementById("sales-main-view");
  if (mainView) mainView.hidden = false;
  ["sales-cart-page", "sales-receipt-page", "quick-sell-page"].forEach((id) => {
    const page = document.getElementById(id);
    if (page) page.hidden = true;
  });
  _activeSalesTab = tab === "history" ? "history" : "sell";
  ["sell", "history"].forEach((name) => {
    const btn = document.getElementById("sales-tab-" + name);
    const slot = document.getElementById("sales-slot-" + name);
    if (btn) btn.classList.toggle("active", name === _activeSalesTab);
    if (slot) slot.classList.toggle("active", name === _activeSalesTab);
  });
  const sub = document.getElementById("sales-sub");
  if (sub) {
    sub.textContent =
      _activeSalesTab === "history"
        ? "Today and past sales records"
        : "Search inventory to sell an item";
  }
  if (_activeSalesTab === "sell") {
    renderSellPage();
    renderList().catch((error) => {
      console.error("[showSalesTab] stock list failed to render", error);
      toast(
        "Inventory list could not be loaded: " +
          (error.message || "Unknown error"),
        "err",
      );
    });
    setTimeout(() => {
      const el = document.getElementById("sell-search");
      if (el) el.focus();
    }, 150);
  } else {
    renderHistoryPage();
  }
  saveLastView();
}

function showSalesSellPage() {
  showSalesTab("sell");
  window.scrollTo(0, 0);
}
window.showSalesSellPage = showSalesSellPage;

function openSalesCartPage() {
  const salesPage = document.getElementById("page-sell");
  if (salesPage && !salesPage.classList.contains("active")) showPage("sell");
  const mainView = document.getElementById("sales-main-view");
  const cartPage = document.getElementById("sales-cart-page");
  const receiptPage = document.getElementById("sales-receipt-page");
  const quickSellPage = document.getElementById("quick-sell-page");
  if (mainView) mainView.hidden = true;
  if (cartPage) cartPage.hidden = false;
  if (receiptPage) receiptPage.hidden = true;
  if (quickSellPage) quickSellPage.hidden = true;
  renderSalesCart();
  window.scrollTo(0, 0);
}
window.openSalesCartPage = openSalesCartPage;

function openSalesReceiptPage() {
  if (!_salesCart.length) return;
  const mainView = document.getElementById("sales-main-view");
  const cartPage = document.getElementById("sales-cart-page");
  const receiptPage = document.getElementById("sales-receipt-page");
  const quickSellPage = document.getElementById("quick-sell-page");
  if (mainView) mainView.hidden = true;
  if (cartPage) cartPage.hidden = true;
  if (receiptPage) receiptPage.hidden = false;
  if (quickSellPage) quickSellPage.hidden = true;
  renderSalesCart();
  window.scrollTo(0, 0);
}
window.openSalesReceiptPage = openSalesReceiptPage;

function getSaleMotivation() {
  const messages = getMotivationMessages();
  if (!messages.length) return "";
  const today = todayDateStr();
  const year = today.slice(0, 4);
  let state = {};
  try {
    state = JSON.parse(localStorage.getItem(MOTIVATION_STATE_KEY) || "{}");
  } catch (_) {}
  if (state.year !== year)
    state = { year, used: [], categoryCounts: {}, lastUsed: {} };
  if (!Array.isArray(state.used)) state.used = [];
  if (!state.categoryCounts || typeof state.categoryCounts !== "object")
    state.categoryCounts = {};
  if (!state.lastUsed || typeof state.lastUsed !== "object")
    state.lastUsed = {};
  const available = messages.filter((m) => !state.used.includes(m.id));
  const pool = available.length ? available : messages;
  if (!available.length) {
    state.used = [];
    state.categoryCounts = {};
  }
  const notToday = pool.filter((m) => state.lastUsed[m.id] !== today);
  const candidates = notToday.length ? notToday : pool;
  const minCount = Math.min(
    ...candidates.map((m) => state.categoryCounts[m.category] || 0),
  );
  const balanced = candidates.filter(
    (m) => (state.categoryCounts[m.category] || 0) === minCount,
  );
  const chosen =
    balanced[Math.floor(Math.random() * balanced.length)] || candidates[0];
  state.used.push(chosen.id);
  state.categoryCounts[chosen.category] =
    (state.categoryCounts[chosen.category] || 0) + 1;
  state.lastUsed[chosen.id] = today;
  localStorage.setItem(MOTIVATION_STATE_KEY, JSON.stringify(state));
  return chosen.category + ": " + chosen.text;
}

function showSaleSuccess(profit, receiptSales = []) {
  const hasProfit = profit != null && Number.isFinite(Number(profit));
  showSplash(
    "",
    hasProfit ? Number(profit) : 0,
    hasProfit ? Number(profit) : null,
    true,
  );
  const msg = document.getElementById("splash-msg");
  const sub = document.getElementById("splash-sub");
  const label = document.querySelector(
    "#splash-profit-wrap .splash-profit-lbl",
  );
  const motivation = document.getElementById("splash-motivation");
  if (msg) msg.textContent = "Congratulations!";
  if (label) label.textContent = hasProfit ? "Profit earned" : "Profit";
  if (sub) {
    sub.textContent = hasProfit
      ? "You earned " + fmt(Number(profit)) + " from this sale."
      : "Sale recorded. Profit is unavailable because the item cost is unknown.";
  }
  const profitWrap = document.getElementById("splash-profit-wrap");
  if (profitWrap) profitWrap.style.display = hasProfit ? "block" : "none";
  if (motivation) {
    motivation.textContent = getSaleMotivation();
    motivation.style.display = "block";
  }
  _lastSalesReceipt = receiptSales;
  const saleActions = document.getElementById("splash-sale-actions");
  const receiptButton = document.getElementById("splash-receipt-btn");
  if (saleActions) saleActions.hidden = !receiptSales.length;
  if (receiptButton) receiptButton.hidden = false;
}

function cancelSuccessToSalesHistory() {
  closeSuccessSplash();
  showPage("sell");
  showSalesTab("history");
}
window.cancelSuccessToSalesHistory = cancelSuccessToSalesHistory;

const _SALE_PAYMENT_METHODS = ["cash", "mpesa", "till"];
let _salesCart = [];
let _salesCheckoutInProgress = false;

async function persistSalesCartDraft() {
  if (typeof dbPut !== "function" || typeof dbDelete !== "function") return;
  try {
    if (!_salesCart.length) {
      await dbDelete("sales_cart_drafts", "active");
      return;
    }
    await dbPut("sales_cart_drafts", {
      id: "active",
      lines: _salesCart,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.warn("[sales-cart] draft could not be saved", error);
  }
}

async function restoreSalesCartDraft() {
  if (typeof dbGet !== "function") return;
  try {
    const draft = await dbGet("sales_cart_drafts", "active");
    if (!draft || !Array.isArray(draft.lines)) return;
    const validLines = draft.lines.filter(
      (line) => line && line.sale && line.item,
    );
    if (validLines.length) {
      _salesCart = validLines;
      renderSalesCart();
    }
  } catch (error) {
    console.warn("[sales-cart] draft could not be restored", error);
  }
}
window.restoreSalesCartDraft = restoreSalesCartDraft;
window.persistSalesCartDraft = persistSalesCartDraft;

window.addEventListener("pagehide", persistSalesCartDraft);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") persistSalesCartDraft();
});

let _managerApprovalResolve = null;
let _lastSalesReceipt = [];

function _moneyCents(value) {
  return Math.round(Number(value) * 100);
}

function _paymentTotal(prefix) {
  if (prefix === "cart")
    return (
      _salesCart.reduce(
        (total, line) => total + _moneyCents(line.sale.revenue),
        0,
      ) / 100
    );
  if (prefix === "sm") {
    const displayed = document
      .getElementById("sm-total-rev")
      ?.textContent.replace(/,/g, "");
    const parsed = Number(displayed);
    if (Number.isFinite(parsed)) return parsed;
    const qty = Number(document.getElementById("sm-qty")?.value || 0);
    const price = Number(document.getElementById("sm-actual")?.value || 0);
    return qty * price;
  }
  return (
    Number(document.getElementById("quick-sell-qty")?.value || 0) *
    Number(document.getElementById("quick-sell-price")?.value || 0)
  );
}

function toggleSplitPayment(prefix) {
  const checkbox = document.getElementById(prefix + "-split-payment");
  const panel = document.getElementById(prefix + "-payment-split");
  if (!checkbox || !panel) return;
  panel.hidden = !checkbox.checked;
  if (!checkbox.checked) return;
  const method =
    document.getElementById(prefix + "-payment-method")?.value || "cash";
  for (const paymentMethod of _SALE_PAYMENT_METHODS) {
    const field = document.getElementById(prefix + "-payment-" + paymentMethod);
    if (field)
      field.value = paymentMethod === method ? _paymentTotal(prefix) : "0";
  }
}
window.toggleSplitPayment = toggleSplitPayment;

function _resetPaymentFields(prefix) {
  const method = document.getElementById(prefix + "-payment-method");
  const split = document.getElementById(prefix + "-split-payment");
  const panel = document.getElementById(prefix + "-payment-split");
  if (method) method.value = "cash";
  if (split) split.checked = false;
  if (panel) panel.hidden = true;
  for (const paymentMethod of _SALE_PAYMENT_METHODS) {
    const field = document.getElementById(prefix + "-payment-" + paymentMethod);
    if (field) field.value = "0";
  }
}

function _readPaymentBreakdown(prefix, total) {
  const split = !!document.getElementById(prefix + "-split-payment")?.checked;
  const method =
    document.getElementById(prefix + "-payment-method")?.value || "cash";
  if (!split) {
    if (!_SALE_PAYMENT_METHODS.includes(method)) {
      toast("Choose a valid payment method.", "err");
      return null;
    }
    return [{ method, amount: Math.round(total * 100) / 100 }];
  }
  const tenders = _SALE_PAYMENT_METHODS.map((paymentMethod) => {
    const input = document.getElementById(prefix + "-payment-" + paymentMethod);
    const amount =
      input && input.value.trim() !== "" ? Number(input.value) : NaN;
    return { method: paymentMethod, amount };
  });
  if (
    tenders.some((entry) => !Number.isFinite(entry.amount) || entry.amount < 0)
  ) {
    toast("Enter a valid non-negative amount for each payment method.", "err");
    return null;
  }
  const used = tenders
    .filter((entry) => entry.amount > 0)
    .map((entry) => ({
      method: entry.method,
      amount: Math.round(entry.amount * 100) / 100,
    }));
  if (
    !used.length ||
    used.reduce((sum, entry) => sum + _moneyCents(entry.amount), 0) !==
      _moneyCents(total)
  ) {
    toast("Split tender amounts must equal the sale total.", "err");
    return null;
  }
  return used;
}

function _setSalePayment(sale, breakdown) {
  sale.paymentBreakdown = breakdown;
  sale.paymentMethod = breakdown.length === 1 ? breakdown[0].method : "split";
}

function _saleUsesPaymentMethod(sale, method) {
  if (Array.isArray(sale.paymentBreakdown))
    return sale.paymentBreakdown.some(
      (entry) => entry.method === method && Number(entry.amount) > 0,
    );
  return (sale.paymentMethod || "cash").toLowerCase() === method;
}

function _salePaymentLabel(sale) {
  if (!Array.isArray(sale.paymentBreakdown))
    return sale.paymentMethod || "cash";
  return sale.paymentBreakdown
    .filter((entry) => Number(entry.amount) > 0)
    .map((entry) => `${entry.method} ${fmt(entry.amount)}`)
    .join(" + ");
}

function _rescalePaymentBreakdown(breakdown, total) {
  const valid = Array.isArray(breakdown)
    ? breakdown.filter((entry) => Number(entry.amount) > 0)
    : [];
  const previousTotal = valid.reduce(
    (sum, entry) => sum + _moneyCents(entry.amount),
    0,
  );
  if (!valid.length || previousTotal <= 0)
    return [{ method: "cash", amount: Math.round(total * 100) / 100 }];
  let assigned = 0;
  return valid.map((entry, index) => {
    const cents =
      index === valid.length - 1
        ? _moneyCents(total) - assigned
        : Math.round(
            (_moneyCents(entry.amount) / previousTotal) * _moneyCents(total),
          );
    assigned += cents;
    return { method: entry.method, amount: cents / 100 };
  });
}

function _newReceiptId() {
  const suffix =
    window.crypto?.randomUUID?.().replace(/-/g, "").slice(0, 10) ||
    Math.random().toString(36).slice(2, 12);
  return (
    "RCT-" + Date.now().toString(36).toUpperCase() + "-" + suffix.toUpperCase()
  );
}

function _allocatePayments(lineTotals, tenders) {
  const remaining = tenders.map((entry) => ({
    method: entry.method,
    cents: _moneyCents(entry.amount),
  }));
  return lineTotals.map((total) => {
    let remainingLine = _moneyCents(total);
    const breakdown = [];
    for (const tender of remaining) {
      if (remainingLine <= 0) break;
      const cents = Math.min(remainingLine, tender.cents);
      if (cents > 0) {
        breakdown.push({ method: tender.method, amount: cents / 100 });
        tender.cents -= cents;
        remainingLine -= cents;
      }
    }
    if (remainingLine !== 0)
      throw new Error("Payment amounts do not cover the cart total.");
    return breakdown;
  });
}

function renderSalesCart() {
  const lines = document.getElementById("sales-cart-lines");
  const count = document.getElementById("sales-cart-count");
  const total = document.getElementById("sales-cart-total");
  if (!lines || !count || !total) return;
  const itemCount = _salesCart.reduce((sum, line) => sum + line.sale.qty, 0);
  count.textContent = `(${itemCount})`;
  const openCount = document.getElementById("sales-cart-open-count");
  if (openCount) openCount.textContent = String(itemCount);
  if (!_salesCart.length) {
    lines.innerHTML =
      '<div class="empty" style="padding:12px">Cart is empty.</div>';
  } else {
    lines.innerHTML = _salesCart
      .map(
        (line, index) => `
          <div class="sales-cart-line">
            <span class="sales-cart-line-main">${escapeHtml(line.sale.itemName)}${line.sale.itemSize ? ` · ${escapeHtml(line.sale.itemSize)}` : ""} × ${line.sale.qty}${line.quickSale ? " · Quick sale" : ""}</span>
            <span class="sales-cart-line-actions"><strong>${fmt(line.sale.revenue)}</strong><button type="button" class="add-cancel-btn" aria-label="Remove ${escapeHtml(line.sale.itemName)}" onclick="removeSalesCartLine(${index})">Remove</button></span>
          </div>`,
      )
      .join("");
  }
  const cartTotal =
    _salesCart.reduce((sum, line) => sum + _moneyCents(line.sale.revenue), 0) /
    100;
  total.textContent = "KES " + fmt(cartTotal);
  const receiptTotal = document.getElementById("sales-receipt-total");
  const receiptCount = document.getElementById("sales-receipt-item-count");
  if (receiptTotal) receiptTotal.textContent = "KES " + fmt(cartTotal);
  if (receiptCount) receiptCount.textContent = String(itemCount);
  const sellButton = document.getElementById("sales-cart-sell-btn");
  if (sellButton)
    sellButton.disabled = !_salesCart.length || _salesCheckoutInProgress;
  const completeButton = document.querySelector(
    "#sales-receipt-page button[onclick='checkoutSalesCart()']",
  );
  if (completeButton)
    completeButton.disabled = !_salesCart.length || _salesCheckoutInProgress;
  document
    .querySelectorAll("#sales-cart-page button, #sales-receipt-page button")
    .forEach((button) => {
      if (button !== sellButton && button !== completeButton)
        button.disabled = _salesCheckoutInProgress;
    });
  persistSalesCartDraft();
}
window.renderSalesCart = renderSalesCart;

function removeSalesCartLine(index) {
  if (!Number.isInteger(index) || index < 0 || index >= _salesCart.length)
    return;
  _salesCart.splice(index, 1);
  renderSalesCart();
}
window.removeSalesCartLine = removeSalesCartLine;

function clearSalesCart() {
  _salesCart = [];
  _resetPaymentFields("cart");
  const printReceipt = document.getElementById("sales-print-receipt");
  if (printReceipt) printReceipt.checked = false;
  renderSalesCart();
}
window.clearSalesCart = clearSalesCart;

function _finishManagerApproval(result) {
  const modal = document.getElementById("sales-manager-approval");
  const pin = document.getElementById("sales-manager-pin");
  const error = document.getElementById("sales-manager-error");
  if (modal) modal.hidden = true;
  if (pin) pin.value = "";
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
  const resolve = _managerApprovalResolve;
  _managerApprovalResolve = null;
  if (resolve) resolve(result);
}

function requestManagerApproval() {
  const modal = document.getElementById("sales-manager-approval");
  const pin = document.getElementById("sales-manager-pin");
  const reason = document.getElementById("sales-manager-reason");
  if (!modal || !pin || typeof window.verifyManagerPin !== "function") {
    toast(
      "Manager approval is unavailable. Reload the app and try again.",
      "err",
    );
    return Promise.resolve(null);
  }
  if (reason) reason.value = "";
  modal.hidden = false;
  setTimeout(() => pin.focus(), 0);
  return new Promise((resolve) => {
    _managerApprovalResolve = resolve;
  });
}

async function submitManagerApproval() {
  const pin = document.getElementById("sales-manager-pin");
  const reason = document.getElementById("sales-manager-reason");
  const error = document.getElementById("sales-manager-error");
  const setError = (message) => {
    if (error) {
      error.textContent = message;
      error.hidden = false;
    }
  };
  const rawPin = pin?.value || "";
  const overrideReason = reason?.value.trim() || "";
  if (!rawPin) return setError("Enter a manager PIN.");
  if (!overrideReason)
    return setError("Enter a reason for the price override.");
  const username = await window.verifyManagerPin(rawPin);
  if (!username) return setError("PIN is not authorized to approve this sale.");
  _finishManagerApproval({ username, reason: overrideReason });
}
window.submitManagerApproval = submitManagerApproval;
window.finishManagerApproval = _finishManagerApproval;

function printSalesReceipt(existingWindow = null) {
  if (!_lastSalesReceipt.length) {
    if (existingWindow && !existingWindow.closed) existingWindow.close();
    return;
  }
  const receiptWindow = existingWindow || window.open("", "_blank");
  if (!receiptWindow) {
    toast("Allow pop-ups to print the receipt.", "err");
    return;
  }
  const sales = _lastSalesReceipt;
  const receiptId =
    sales[0].receiptId || "RCT-" + String(sales[0].id || Date.now());
  const receiptDate = sales[0].date
    ? new Date(sales[0].date).toLocaleString()
    : sales[0].businessDate || new Date().toLocaleString();
  const rows = sales
    .map(
      (sale) => `
        <tr>
          <td class="qty">${sale.qty}</td>
          <td>${escapeHtml(sale.itemName || "Item")}${sale.itemSize ? ` (${escapeHtml(sale.itemSize)})` : ""}</td>
          <td class="money">${fmt(sale.actualPrice || sale.sellPrice || sale.priceUsed || 0)}</td>
          <td class="money">${fmt(sale.revenue)}</td>
        </tr>`,
    )
    .join("");
  const minimumRows = 14;
  const blankRows = Array.from(
    { length: Math.max(0, minimumRows - sales.length) },
    () =>
      '<tr><td class="qty">&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>',
  ).join("");
  const total = sales.reduce((sum, sale) => sum + Number(sale.revenue || 0), 0);
  const hasCash = sales.some((sale) => {
    if (Array.isArray(sale.paymentBreakdown))
      return sale.paymentBreakdown.some(
        (payment) => payment.method === "cash" && Number(payment.amount) > 0,
      );
    return (sale.paymentMethod || "cash") === "cash";
  });
  const shortReceiptId = receiptId.replace(/^RCT[-_:]?/i, "");
  receiptWindow.document
    .write(`<!doctype html><html><head><meta charset="utf-8"><title>Cash Sale Receipt ${escapeHtml(receiptId)}</title>
    <style>
      @page{size:A4 portrait;margin:10mm}
      *{box-sizing:border-box}
      body{font:14px Arial,sans-serif;max-width:760px;margin:24px auto;color:#111}
      .logo{height:62px;border:1px solid #111;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800;color:#2446c4;text-transform:uppercase;margin:0 auto 10px}
      .title{text-align:center;font-size:20px;font-weight:800;margin:8px 0 18px}
      .meta{display:flex;justify-content:flex-end;align-items:flex-end;gap:10px;margin-bottom:14px}.meta strong{margin-left:auto}.receipt-no{color:#d90000;font-size:20px;font-weight:700}
      .details{display:grid;grid-template-columns:72px 1fr 52px 1fr;gap:8px;align-items:end;margin:8px 0 14px}.line{border-bottom:1px dotted #111;min-height:18px}
      table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #111;padding:7px 6px}th{text-align:center}td{height:28px}.qty{text-align:center;width:110px;white-space:nowrap;overflow:hidden}.receipt-no,.meta{white-space:nowrap}.money{text-align:right;width:120px;white-space:nowrap}
      .totals td{border-top:1px solid #111;font-weight:700}.totals td:last-child{text-align:right}
      .payment{display:flex;align-items:center;gap:26px;margin-top:24px}.check{display:inline-block;width:18px;height:18px;border:1px solid #111;vertical-align:middle;margin:0 8px}.check.checked{background:linear-gradient(135deg,transparent 42%,#111 42%,#111 55%,transparent 55%)}.cheque-line{display:inline-block;border-bottom:1px solid #111;width:220px;height:18px}
      .actions{text-align:center;margin-top:18px}.actions button{padding:9px 16px;font:700 14px Arial;border:1px solid #111;background:#fff;cursor:pointer}
      @media print{body{margin:0}.actions{display:none}}
    </style></head>
    <body>
      <div class="logo">COMPANY LOGO</div>
      <div class="title">CASH SALE RECEIPT</div>
      <div class="meta"><strong>Receipt No:</strong><span class="receipt-no">${escapeHtml(shortReceiptId)}</span></div>
      <div class="details"><strong>Date:</strong><span class="line">${escapeHtml(receiptDate)}</span><strong>Branch:</strong><span class="line"></span></div>
      <div class="details"><strong>Name:</strong><span class="line"></span><strong></strong><span></span></div>
      <table>
        <colgroup><col style="width:14%"><col style="width:43%"><col style="width:21%"><col style="width:22%"></colgroup>
        <thead><tr><th class="qty">Quantity</th><th>Description</th><th class="money">Unit Price</th><th class="money">Amount</th></tr></thead>
        <tbody>${rows}${blankRows}<tr class="totals"><td colspan="3">Total amount</td><td>${fmt(total)}</td></tr></tbody>
      </table>
      <div class="payment">
        <span>Cash <span class="check ${hasCash ? "checked" : ""}"></span></span>
        <span>Cheque <span class="check"></span></span>
        <span>Cheque No. <span class="cheque-line"></span></span>
      </div>
      <div class="actions"><button onclick="window.print()">Print receipt</button></div>
    </body></html>`);
  receiptWindow.document.close();
  receiptWindow.focus();
  setTimeout(() => receiptWindow.print(), 250);
}
window.printSalesReceipt = printSalesReceipt;

async function refreshSalesAfterSave(refreshDaySessions = false) {
  try {
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    await renderList();
    await renderDashboard();
    await renderStockMonitor();
    await refreshSalesViews();
    if (refreshDaySessions) await renderDaySessionsList();
    if (activeDay) updateDayLiveStats();
    updateHeader();
    updateLowStockBadge();
    scheduleSync();
  } catch (error) {
    console.error(
      "[refreshSalesAfterSave] sale saved but refresh failed",
      error,
    );
    toast(
      "Sale saved, but some views could not refresh. Reload to see the latest data.",
      "err",
    );
  }
}

// ===== MAKE A SALE =====
let currentSellItemId = null;
let _isShoeSale = false;
let _sellShoeItem = null;
let _sellShoeSize = null; // full sizeRec object

async function _legacySearchSell() {
  try {
    const q = (document.getElementById("sell-search").value || "")
      .trim()
      .toLowerCase();
    const results = document.getElementById("sell-results");
    if (!q) {
      results.innerHTML = "";
      return;
    }
    const items = await dbAll("items");
    const matched = items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.code.toLowerCase().includes(q) ||
        (i.size || "").toLowerCase().includes(q),
    );
    if (!matched.length) {
      results.innerHTML =
        '<div class="empty" style="padding:24px 0;"><div class="e-icon" style="font-size:36px;"><i class="fa-solid fa-magnifying-glass"></i></div><p>No items found</p></div>';
      return;
    }
    results.innerHTML = matched
      .map((item) => {
        const t = getTypeObj(item.type);
        const outOfStock = item.qty === 0;
        const stockColor = outOfStock
          ? "var(--red)"
          : item.qty <= 3
            ? "var(--amber)"
            : "var(--green)";
        return `<div class="item-card" onclick="${outOfStock ? "" : "openSellModal(" + item.id + ")"}"
      style="margin-bottom:10px;${outOfStock ? "opacity:0.5;pointer-events:none;" : "cursor:pointer;"}">
      <div class="item-top">
        <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
        <div class="item-body">
          <div class="item-code">${item.code}${item.size ? " - " + item.size : ""}</div>
          <div class="item-name">${item.name || ""}</div>
          <div class="item-tags">
            <span class="tag tag-cyan">${item.type}</span>
            <span class="tag" style="background:${outOfStock ? "var(--red-light)" : item.qty <= 3 ? "var(--amber-light)" : "var(--green-light)"};color:${stockColor};">
              ${outOfStock ? "Out of stock" : item.qty + " pcs"}
            </span>
          </div>
        </div>
        <div class="item-right">
          <div style="font-size:18px;font-weight:800;font-family:var(--mono);color:var(--accent2);">${fmt(item.sell)}</div>
          <div style="font-size:11px;color:var(--green);font-family:var(--mono);margin-top:3px;">+${fmt(item.profit)} profit</div>
          ${!outOfStock ? '<div style="margin-top:8px;background:var(--accent);color:white;border-radius:8px;padding:5px 12px;font-size:12px;font-weight:700;text-align:center;">Sell</div>' : ""}
        </div>
      </div>
    </div>`;
      })
      .join("");
  } catch (e) {
    console.error("[searchSell]", e);
    toast("Error: " + e.message, "err");
  }
}

let _sellSearchTimer = null;

async function searchSell() {
  return _renderSellMatches(_sellSearchVersion);
}

let _sellSearchVersion = 0;
let _sellSearchActiveIndex = -1;
let _quickSellSaving = false;
let _quickSellOutsideHandlerBound = false;
let _quickSellIsRecord = true;
let _quickSellAddToInventory = false;

function _setSellSearchState(state, message) {
  const input = document.getElementById("sell-search");
  const status = document.getElementById("sell-search-status");
  const results = document.getElementById("sell-results");
  if (!input || !status || !results) return;
  input.classList.remove("is-found", "is-missing");
  if (state === "found") input.classList.add("is-found");
  if (state === "missing") input.classList.add("is-missing");
  status.textContent = message;
  status.className =
    "sell-search-status is-screen-reader-only" + (state ? " is-" + state : "");
}

function _hideSellResults() {
  const results = document.getElementById("sell-results");
  const input = document.getElementById("sell-search");
  if (results) {
    results.hidden = true;
    results.innerHTML = "";
  }
  if (input) {
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  _sellSearchActiveIndex = -1;
}

function _bindSellSearchDismissal() {
  if (_quickSellOutsideHandlerBound) return;
  _quickSellOutsideHandlerBound = true;
  document.addEventListener("click", (event) => {
    const container = document.querySelector("[data-stocklist-sales]");
    if (container && !container.contains(event.target)) _hideSellResults();
  });
}

function onSellSearch(val, input = document.getElementById("sell-search")) {
  if (!input || !input.closest("[data-stocklist-sales]")) return;
  const version = ++_sellSearchVersion;
  clearTimeout(_sellSearchTimer);
  _bindSellSearchDismissal();
  const raw = String(val || "").trim();
  if (raw.length < 2) {
    _hideSellResults();
    _setSellSearchState("", "Search item to sell");
    return;
  }
  _setSellSearchState("", "Searching inventory…");
  const results = document.getElementById("sell-results");
  if (results) {
    results.hidden = false;
    results.innerHTML =
      '<div class="sell-search-loading">Searching inventory…</div>';
  }
  _sellSearchTimer = setTimeout(() => _renderSellMatches(version), 150);
}
window.onSellSearch = onSellSearch;

function clearSellSearch() {
  const inp = document.getElementById("sell-search");
  if (inp) inp.value = "";
  if (inp) onInventorySearch("", inp);
  if (inp) inp.focus();
}
window.clearSellSearch = clearSellSearch;

function onSellSearchKeydown(event, input) {
  if (!input?.closest("[data-stocklist-sales]")) return;
  if (event.key === "Enter") {
    const scannedCode = input.value.trim().toUpperCase();
    const exactItem = scannedCode
      ? (allItems || []).find(
          (item) =>
            String(item.code || "")
              .trim()
              .toUpperCase() === scannedCode,
        )
      : null;
    if (exactItem) {
      event.preventDefault();
      _hideSellResults();
      openSellModal(exactItem.id);
      return;
    }
  }
  const results = document.getElementById("sell-results");
  if (!results || results.hidden) {
    if (event.key === "Escape") _hideSellResults();
    return;
  }
  const options = Array.from(results.querySelectorAll('[role="option"]'));
  if (!options.length) return;
  if (event.key === "Escape") {
    event.preventDefault();
    _hideSellResults();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    _sellSearchActiveIndex =
      (_sellSearchActiveIndex + direction + options.length) % options.length;
    options.forEach((option, index) => {
      const selected = index === _sellSearchActiveIndex;
      option.setAttribute("aria-selected", String(selected));
      option.classList.toggle("is-active", selected);
    });
    const active = options[_sellSearchActiveIndex];
    const input = document.getElementById("sell-search");
    if (input && active) input.setAttribute("aria-activedescendant", active.id);
    if (active) active.scrollIntoView({ block: "nearest" });
    return;
  }
  if (event.key === "Enter" && _sellSearchActiveIndex >= 0) {
    event.preventDefault();
    const active = options[_sellSearchActiveIndex];
    if (active) active.click();
  }
}
window.onSellSearchKeydown = onSellSearchKeydown;

function _normaliseSellName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function _saleQuantity(sale) {
  if (sale.qty == null || sale.qty === "") return 1;
  const quantity = Number(sale.qty);
  return Number.isFinite(quantity) && quantity >= 0 ? quantity : 0;
}

function _saleUnitPrice(sale) {
  for (const value of [sale.actualPrice, sale.priceUsed, sale.sellPrice]) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return 0;
}

function _saleBuyPrice(sale) {
  for (const value of [sale.buyPrice, sale.buy]) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return null;
}

function _saleProfit(sale) {
  const recordedProfit =
    sale.profit == null || sale.profit === "" ? NaN : Number(sale.profit);
  if (Number.isFinite(recordedProfit)) return recordedProfit;
  const buyPrice = _saleBuyPrice(sale);
  if (buyPrice == null) return null;
  for (const value of [
    sale.actualPrice,
    sale.priceUsed,
    sale.sellPrice,
    sale.sell,
  ]) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price > 0)
      return _saleQuantity(sale) * (price - buyPrice);
  }
  return null;
}

function _firstSalePrice(...values) {
  for (const value of values) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return null;
}

async function _renderSellMatches(version) {
  try {
    const input = document.getElementById("sell-search");
    const results = document.getElementById("sell-results");
    if (!input || !results || version !== _sellSearchVersion) return;
    const raw = input.value.trim();
    const query = _normaliseSellName(raw);
    if (query.length < 2) return;
    const items =
      Array.isArray(allItems) && allItems.length
        ? allItems
        : await dbAll("items");
    if (version !== _sellSearchVersion || input.value.trim() !== raw) return;
    const itemScores = new Map();
    const itemById = new Map(items.map((item) => [String(item.id), item]));
    const itemByCode = new Map(items.map((item) => [String(item.code), item]));
    for (const item of items) {
      const score = _gscScore(item, raw);
      if (score > 0) itemScores.set(String(item.id), { item, score });
    }
    const shoeItems = items.filter((item) => item.isShoe);
    if (shoeItems.length) {
      const shoeSizes = await dbAll("shoe_sizes");
      for (const size of shoeSizes) {
        const parent =
          itemById.get(String(size.itemId)) ||
          itemByCode.get(String(size.itemCode));
        if (!parent) continue;
        if (!parent.isShoe) continue;
        const score = _gscScore(
          { ...parent, variant: String(size.size ?? "") },
          raw,
        );
        const key = String(parent.id);
        if (score > 0 && score > (itemScores.get(key)?.score || 0))
          itemScores.set(key, { item: parent, score, matchedSize: size });
      }
    }
    const matchedItems = [...itemScores.values()].sort(
      (a, b) =>
        b.score - a.score ||
        String(a.item.name || "").localeCompare(String(b.item.name || "")),
    );
    const totalMatches = matchedItems.length;
    const maxMatches = matchedItems.slice(0, 8);
    if (!totalMatches) {
      _setSellSearchState("missing", "Item does not exist.");
      results.hidden = false;
      results.innerHTML = `
        <button type="button" class="sell-search-new" role="option" id="sell-option-new">
          <strong>“${escapeHtml(raw)}” is NOT in the inventory.</strong>
          <span>Click to open Quick Sale. It will not be added to inventory unless you check “Add this item to inventory.”</span>
        </button>`;
      results
        .querySelector("#sell-option-new")
        .addEventListener("click", () => {
          const itemName = input.value.trim();
          _hideSellResults();
          openQuickSell(null, itemName);
        });
      input.setAttribute("aria-expanded", "true");
      _sellSearchActiveIndex = 0;
      return;
    }

    _setSellSearchState(
      "found",
      `${totalMatches} match${totalMatches === 1 ? "" : "es"} in inventory. Select one.`,
    );
    const rows = [];
    for (const { item, matchedSize } of maxMatches) {
      const category = item.type || "No category";
      const price = matchedSize
        ? (matchedSize.sellPrice ?? item.sellPrice ?? item.sell ?? null)
        : (item.sellPrice ?? item.sell ?? null);
      const quantity = item.isRecord
        ? null
        : matchedSize
          ? await readableStockQty(matchedSize, matchedSize.id)
          : await displayStockQty(item);
      rows.push({
        item,
        size: matchedSize?.size,
        name: item.name || item.code || "Unnamed item",
        code: item.code || "No code",
        category,
        quantity,
        price,
        recordOnly: !!item.isRecord,
      });
    }
    if (version !== _sellSearchVersion || input.value.trim() !== raw) return;
    results.innerHTML = `
      <div class="sell-search-message is-found">Showing ${Math.min(rows.length, 8)} of ${totalMatches} match${totalMatches === 1 ? "" : "es"} in inventory. Select one.</div>
      ${rows
        .slice(0, 8)
        .map(
          (row, index) => `
        <button type="button" class="sell-search-option" role="option" aria-selected="false" id="sell-option-${index}" data-item-id="${Number(row.item.id)}" data-shoe-size="${row.size == null ? "" : escapeHtml(row.size)}">
          <span class="sell-search-option-main">
            <span class="sell-search-name">${escapeHtml(row.name)}</span>
            <span class="sell-search-meta">${escapeHtml(row.code)} · ${escapeHtml(row.category)}${row.size == null ? "" : ` · Size ${escapeHtml(row.size)}`}</span>
          </span>
          <span class="sell-search-option-data">
            <span class="sell-search-stock">${row.recordOnly ? "Record Only" : `${Number(row.quantity || 0)} in stock`}</span>
            <span class="sell-search-price">${row.price == null ? "Price not set" : fmt(row.price)}</span>
            ${row.item.incomplete ? '<span class="sell-search-badge is-incomplete">Incomplete</span>' : '<span class="sell-search-badge">In inventory</span>'}
          </span>
        </button>`,
        )
        .join("")}
      ${totalMatches > rows.length ? `<div class="sell-search-more">${totalMatches - rows.length} more inventory match${totalMatches - rows.length === 1 ? "" : "es"} not shown</div>` : ""}
    `;
    results.querySelectorAll(".sell-search-option").forEach((button) => {
      button.addEventListener("click", () => {
        const item = items.find(
          (entry) => String(entry.id) === button.dataset.itemId,
        );
        if (!item) {
          toast(
            "This inventory item is no longer available. Search again.",
            "err",
          );
          return;
        }
        _hideSellResults();
        if (item.incomplete) {
          openQuickSell(item);
        } else if (item.isShoe && button.dataset.shoeSize) {
          openSellShoeModal(item.id, Number(button.dataset.shoeSize));
        } else {
          openSellModal(item.id);
        }
      });
    });
    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
    _sellSearchActiveIndex = -1;
    _bindSellSearchDismissal();
  } catch (error) {
    console.error("[searchSell]", error);
    const results = document.getElementById("sell-results");
    if (results) {
      results.hidden = false;
      results.innerHTML =
        '<div class="sell-search-error">Could not search inventory. Please try again.</div>';
    }
    _setSellSearchState("", "Inventory search failed. Please try again.");
    toast(
      "Could not search inventory: " + (error.message || "Unknown error"),
      "err",
    );
  }
}

function openQuickSell(item, typedName) {
  const page = document.getElementById("quick-sell-page");
  const salesView = document.getElementById("sales-main-view");
  if (!page || !salesView) return;
  const title = document.getElementById("quick-sell-title");
  const note = document.getElementById("quick-sell-note");
  if (title)
    title.textContent = item
      ? "Sell incomplete item"
      : "Sell item not in inventory";
  if (note) {
    note.textContent = item
      ? "Record this sale and update the item's available details."
      : "Record this sale without adding the item to inventory. Add it only if you choose to.";
  }
  _quickSellAddToInventory = !!item;
  const addInventoryField = document.getElementById(
    "quick-sell-add-inventory-field",
  );
  const addInventoryToggle = document.getElementById(
    "quick-sell-add-inventory",
  );
  if (addInventoryField) {
    addInventoryField.hidden = !!item;
    addInventoryField.style.display = item ? "none" : "block";
  }
  if (addInventoryToggle) addInventoryToggle.checked = !!item;
  const setValue = (id, value) => {
    const field = document.getElementById(id);
    if (field) field.value = value == null ? "" : String(value);
  };
  setValue("quick-sell-item-id", item ? item.id : "");
  setValue("quick-sell-name", item ? item.name : typedName || "");
  setValue("quick-sell-qty", "0");
  setValue("quick-sell-stock-qty", item && !item.isRecord ? item.qty || 0 : 0);
  setValue("quick-sell-price", item ? (item.sellPrice ?? item.sell ?? "") : "");
  const existingBuyPrice = item ? (item.buyPrice ?? item.buy) : 0;
  setValue("quick-sell-buy", existingBuyPrice ?? 0);
  setValue("quick-sell-code", item ? item.code || "" : "");
  const category = document.getElementById("quick-sell-category");
  if (category) {
    const options = ['<option value="">Choose category...</option>'];
    walkCategoryTree((type, depth) => {
      if (!isCategoryActive(type) || _categoryHasActiveChildren(type.id))
        return;
      const prefix = depth ? "\u2003".repeat(depth) + "\u21b3 " : "";
      options.push(
        `<option value="${escapeHtml(type.name)}">${escapeHtml(prefix + (type.emoji || "📦") + " " + type.name)}</option>`,
      );
    });
    category.innerHTML = options.join("");
    category.value = item?.type || "";
  }
  const buyUnknown = document.getElementById("quick-sell-buy-unknown");
  if (buyUnknown) {
    buyUnknown.checked = !!item && existingBuyPrice == null;
    toggleQuickSellBuyUnknown(buyUnknown.checked);
  }
  setQuickSellMode(item ? item.isRecord !== false : true);
  _quickSellSaving = false;
  const submit = document.getElementById("quick-sell-submit");
  if (submit) {
    submit.disabled = false;
    submit.innerHTML = '<i class="fa-solid fa-cart-plus"></i> Add to cart';
  }
  const error = document.getElementById("quick-sell-error");
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
  salesView.hidden = true;
  page.hidden = false;
  window.scrollTo(0, 0);
  setTimeout(() => document.getElementById("quick-sell-name")?.focus(), 80);
}
window.openQuickSell = openQuickSell;

function toggleQuickSellBuyUnknown(isUnknown) {
  const input = document.getElementById("quick-sell-buy");
  if (input) input.disabled = !!isUnknown;
  const addToInventory =
    !!document.getElementById("quick-sell-item-id")?.value ||
    _quickSellAddToInventory;
  _setQuickSellRequired(
    "quick-sell-buy",
    "quick-sell-buy-required",
    addToInventory && !isUnknown,
  );
}
window.toggleQuickSellBuyUnknown = toggleQuickSellBuyUnknown;

function closeQuickSell() {
  const page = document.getElementById("quick-sell-page");
  const salesView = document.getElementById("sales-main-view");
  if (page) page.hidden = true;
  if (salesView) salesView.hidden = false;
  document.getElementById("sell-search")?.focus();
}
window.closeQuickSell = closeQuickSell;

function _setQuickSellRequired(fieldId, indicatorId, isRequired) {
  const field = document.getElementById(fieldId);
  if (field) field.setAttribute("aria-required", isRequired ? "true" : "false");
  const indicator = document.getElementById(indicatorId);
  if (indicator) indicator.hidden = !isRequired;
}

function quickSellInventoryChanged(addToInventory) {
  _quickSellAddToInventory = !!addToInventory;
  setQuickSellMode(true);
}
window.quickSellInventoryChanged = quickSellInventoryChanged;

function setQuickSellMode(isRecord) {
  _quickSellIsRecord = !!isRecord;
  const isExistingItem = !!document.getElementById("quick-sell-item-id")?.value;
  const includeInventoryControls = isExistingItem || _quickSellAddToInventory;
  const buyIsUnknown = !!document.getElementById("quick-sell-buy-unknown")
    ?.checked;
  _setQuickSellRequired(
    "quick-sell-category",
    "quick-sell-category-required",
    includeInventoryControls,
  );
  _setQuickSellRequired(
    "quick-sell-code",
    "quick-sell-code-required",
    includeInventoryControls,
  );
  _setQuickSellRequired(
    "quick-sell-buy",
    "quick-sell-buy-required",
    includeInventoryControls && !buyIsUnknown,
  );
  _setQuickSellRequired(
    "quick-sell-stock-qty",
    "quick-sell-stock-required",
    includeInventoryControls && !_quickSellIsRecord,
  );
  const toolbar = document.querySelector(".quick-sell-mode-toolbar");
  if (toolbar) {
    toolbar.hidden = !includeInventoryControls;
    toolbar.style.display = includeInventoryControls ? "" : "none";
  }
  const toggle = document.getElementById("quick-sell-mode-toggle");
  if (toggle) toggle.checked = !_quickSellIsRecord;
  const modeBar = document.getElementById("quick-sell-item-mode");
  if (modeBar) modeBar.classList.toggle("record-mode", _quickSellIsRecord);
  document
    .getElementById("quick-sell-mode-record")
    ?.classList.toggle("mode-opt-active", _quickSellIsRecord);
  document
    .getElementById("quick-sell-mode-track")
    ?.classList.toggle("mode-opt-active", !_quickSellIsRecord);
  const stockField = document.getElementById("quick-sell-stock-field");
  if (stockField) {
    const showStock = includeInventoryControls && !_quickSellIsRecord;
    stockField.hidden = !showStock;
    stockField.style.display = showStock ? "" : "none";
  }
  const note = document.getElementById("quick-sell-mode-note");
  const message = document.getElementById("quick-sell-mode-message");
  const subtitle = document.getElementById("quick-sell-note");
  if (note) note.classList.toggle("track-mode-note", !_quickSellIsRecord);
  if (note) {
    note.hidden = !includeInventoryControls;
    note.style.display = includeInventoryControls ? "" : "none";
  }
  if (message) {
    message.textContent = _quickSellIsRecord
      ? "Qty not tracked - item always shows as available for sale."
      : "Qty is tracked - enter the stock available before this sale.";
  }
  if (subtitle) {
    subtitle.textContent = isExistingItem
      ? _quickSellIsRecord
        ? "Record this sale and update the item's available details."
        : "Record this sale and reduce the item's tracked stock by the quantity sold."
      : !_quickSellAddToInventory
        ? "Record this sale without adding the item to inventory. Add it only if you choose to."
        : _quickSellIsRecord
          ? "Add this item to inventory as Record Only; its quantity will not be tracked."
          : "Add this item with tracked stock; the available quantity will be reduced by the amount sold.";
  }
}
window.setQuickSellMode = setQuickSellMode;

function _quickSellValidationError({
  name,
  qty,
  stockQty,
  sellPrice,
  buyPrice,
  buyIsUnknown,
  category,
  code,
  itemIdRaw,
  addToInventory,
  isRecord,
}) {
  if (!name) return "Enter an item name.";
  if (name.length > 120) return "Item name must be 120 characters or fewer.";
  if (!Number.isInteger(qty) || qty < 1 || qty > 999999)
    return "Quantity must be a whole number from 1 to 999,999.";
  if (!Number.isFinite(sellPrice) || sellPrice <= 0)
    return "Enter a sell price greater than zero.";
  if (!buyIsUnknown && (!Number.isFinite(buyPrice) || buyPrice < 0))
    return addToInventory
      ? "Enter a buy price or mark it as unknown."
      : "Buy price must be 0 or more, or mark it as unknown.";
  if (addToInventory && !category)
    return "Choose a category before adding this item to inventory.";
  if (addToInventory && !code)
    return "Enter a code before adding this item to inventory.";
  if (addToInventory && !isRecord) {
    if (!Number.isInteger(stockQty) || stockQty < 0 || stockQty > 999999)
      return "Stock quantity must be a whole number from 0 to 999,999.";
    if (stockQty < qty)
      return "Stock quantity must be at least the quantity being sold.";
  }
  if (code && code.length > 40) return "Code must be 40 characters or fewer.";
  if (
    itemIdRaw &&
    (!Number.isInteger(Number(itemIdRaw)) || Number(itemIdRaw) <= 0)
  )
    return "This inventory item is invalid. Search again.";
  return null;
}

async function submitQuickSell() {
  if (_quickSellSaving) return;
  const name =
    document
      .getElementById("quick-sell-name")
      ?.value.trim()
      .replace(/\s+/g, " ") || "";
  const qtyRaw = document.getElementById("quick-sell-qty")?.value ?? "";
  const qty = Number(qtyRaw);
  const stockQtyRaw =
    document.getElementById("quick-sell-stock-qty")?.value ?? "0";
  const stockQty = Number(stockQtyRaw);
  const priceRaw = document.getElementById("quick-sell-price")?.value ?? "";
  const sellPrice = priceRaw.trim() === "" ? NaN : Number(priceRaw);
  const buyRaw = document.getElementById("quick-sell-buy")?.value ?? "";
  const buyIsUnknown = !!document.getElementById("quick-sell-buy-unknown")
    ?.checked;
  const buyPrice = buyIsUnknown
    ? null
    : buyRaw.trim() === ""
      ? NaN
      : Number(buyRaw);
  const category =
    document.getElementById("quick-sell-category")?.value.trim() || "";
  const code = sanitiseCode(
    document.getElementById("quick-sell-code")?.value || "",
  );
  const itemIdRaw = document.getElementById("quick-sell-item-id")?.value || "";
  const errorBox = document.getElementById("quick-sell-error");
  const showError = (message) => {
    if (errorBox) {
      errorBox.textContent = String(message).toLowerCase();
      errorBox.hidden = false;
    }
  };
  const saleQty = qty;
  const addToInventory = !!itemIdRaw || _quickSellAddToInventory;
  const validationError = _quickSellValidationError({
    name,
    qty: saleQty,
    stockQty,
    sellPrice,
    buyPrice,
    buyIsUnknown,
    category,
    code,
    itemIdRaw,
    addToInventory,
    isRecord: _quickSellIsRecord,
  });
  if (validationError) return showError(validationError);

  const item = {
    id: itemIdRaw ? Number(itemIdRaw) : null,
    name,
    code,
    type: category,
    buyPrice,
    sellPrice,
    isRecord: addToInventory ? _quickSellIsRecord : true,
    stockQty: addToInventory && !_quickSellIsRecord ? stockQty : 0,
  };
  _quickSellSaving = true;
  if (errorBox) {
    errorBox.hidden = true;
    errorBox.textContent = "";
  }
  const submit = document.getElementById("quick-sell-submit");
  if (submit) {
    submit.disabled = true;
    submit.innerHTML =
      '<i class="fa-solid fa-spinner fa-spin"></i> Adding to cart…';
  }
  try {
    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    const existingItem = item.id ? await dbGet("items", item.id) : null;
    const minimumPrice = Number(existingItem?.sellPriceMin || 0);
    let priceApproval = null;
    if (minimumPrice > 0 && sellPrice < minimumPrice) {
      priceApproval = await requestManagerApproval();
      if (!priceApproval) return;
    }
    const sale = {
      itemName: name,
      itemCode: code,
      itemType: category,
      qty: saleQty,
      sellPrice,
      actualPrice: sellPrice,
      revenue: saleQty * sellPrice,
      profit: buyIsUnknown ? 0 : saleQty * (sellPrice - buyPrice),
      businessDate,
    };
    if (priceApproval) {
      sale.minPriceOverride = true;
      sale.overrideApprovedBy = priceApproval.username;
      sale.overrideReason = priceApproval.reason;
    }
    const totalCost = buyPrice == null ? null : saleQty * buyPrice;
    if (
      !Number.isFinite(sale.revenue) ||
      (totalCost != null && !Number.isFinite(totalCost)) ||
      (sale.profit != null && !Number.isFinite(sale.profit))
    ) {
      showError("Sale totals are too large to record.");
      return;
    }
    _salesCart.push({
      item: { ...item },
      shoeSize: null,
      sale,
      buyPriceEntered: false,
      quickSale: true,
      addToInventory,
    });
    renderSalesCart();
    closeQuickSell();
    toast(name + " added to cart", "ok");
    openSalesCartPage();
  } catch (error) {
    console.error("[submitQuickSell]", error);
    showError(
      "Could not add item to cart. " + (error.message || "Please try again."),
    );
    toast(
      "Could not add item to cart: " + (error.message || "Please try again"),
      "err",
    );
  } finally {
    _quickSellSaving = false;
    if (submit) {
      submit.disabled = false;
      submit.innerHTML = '<i class="fa-solid fa-cart-plus"></i> Add to cart';
    }
  }
}
window.submitQuickSell = submitQuickSell;

// Shows the "enter buy price" field only when the item/size has no cost on record yet.
function _toggleSmBuyField(currentBuy) {
  const field = document.getElementById("sm-buy-field");
  const input = document.getElementById("sm-buy");
  if (input) input.value = "";
  if (field) field.style.display = currentBuy > 0 ? "none" : "";
}

function _populateSellShoeSizeOptions(item, sizes, sizeStocks) {
  const field = document.getElementById("sm-shoe-size-field");
  const select = document.getElementById("sm-shoe-size");
  if (field) field.style.display = "";
  if (!select) return;
  select.innerHTML =
    '<option value="">Choose an in-stock size...</option>' +
    sizes
      .map((size, index) => {
        const stock = sizeStocks[index];
        const price = _firstSalePrice(
          size.sellPrice,
          item.sellPrice,
          item.sell,
        );
        return `<option value="${escapeHtml(size.size)}"${stock <= 0 ? " disabled" : ""}>Size ${escapeHtml(size.size)} · ${stock} in stock${price == null ? "" : " · " + fmt(price)}</option>`;
      })
      .join("");
}

function _showSellFormPage() {
  const sellPage = document.getElementById("sell-modal");
  if (!sellPage?.classList.contains("active")) {
    const activePage = document.querySelector(".page.active");
    const pageId = activePage?.id || "page-sell";
    window._sellFormReturnPage =
      pageId === "detail-sheet"
        ? "item-detail"
        : pageId === "sell-modal"
          ? "sell"
          : pageId.replace(/^page-/, "") || "sell";
  }
  showPage("sell-form");
}

async function openSellModal(itemId) {
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      toast("Warning: Item not found", "err");
      return;
    }
    let shoeSizes = [];
    let availableQty =
      item.isRecord || item.isShoe ? 0 : await readableStockQty(item);
    const shoeSizeField = document.getElementById("sm-shoe-size-field");
    const shoeSizeSelect = document.getElementById("sm-shoe-size");
    if (item.isShoe && !item.isRecord) {
      shoeSizes = await getShoeSizes(item.code);
      const sizeStocks = await Promise.all(
        shoeSizes.map((size) => readableStockQty(size, size.id)),
      );
      if (!sizeStocks.some((qty) => qty > 0)) {
        toast(
          "Warning: " + (item.name || item.code) + " has no in-stock sizes",
          "err",
        );
        return;
      }
      _populateSellShoeSizeOptions(item, shoeSizes, sizeStocks);
      if (shoeSizeSelect) shoeSizeSelect.value = "";
    } else {
      if (shoeSizeField) shoeSizeField.style.display = "none";
      if (shoeSizeSelect) shoeSizeSelect.innerHTML = "";
    }
    if (availableQty <= 0 && !item.isRecord && !item.isShoe) {
      toast(
        "Warning: " +
          (item.name || item.code) +
          " is out of stock - restock first",
        "err",
      );
      return;
    }
    _isShoeSale = false;
    _sellShoeItem = item.isShoe ? item : null;
    _sellShoeSize = null;
    currentSellItemId = itemId;
    const t = getTypeObj(item.type);
    document.getElementById("sm-icon").textContent = t.emoji;
    document.getElementById("sm-icon").style.background =
      t.color || "var(--surface2)";
    document.getElementById("sm-name").textContent = item.name;
    document.getElementById("sm-meta").textContent =
      item.code +
      (item.size ? " - " + item.size : "") +
      (item.isRecord ? " · Record" : "");
    document.getElementById("sm-stock").textContent = item.isRecord
      ? "∞"
      : item.isShoe
        ? "Choose size"
        : availableQty;
    const _itemSell = _firstSalePrice(item.sellPrice, item.sell) || 0;
    const _itemBuy = _firstSalePrice(item.buyPrice, item.buy);
    const _itemSellMin = item.sellPriceMin || 0;
    document.getElementById("sm-sell").textContent = fmt(_itemSell);
    const _smPriceRange = document.getElementById("sm-price-range");
    const _smMinVal = document.getElementById("sm-price-min-val");
    if (_smPriceRange) {
      if (_itemSellMin > 0 && _itemSellMin < _itemSell) {
        if (_smMinVal) _smMinVal.textContent = fmt(_itemSellMin);
        _smPriceRange.style.display = "block";
      } else {
        _smPriceRange.style.display = "none";
      }
    }
    const _maxProfit = _itemBuy == null ? null : _itemSell - _itemBuy;
    const _minProfit =
      _itemBuy == null
        ? null
        : _itemSellMin > 0
          ? _itemSellMin - _itemBuy
          : _maxProfit;
    const _smProfit = document.getElementById("sm-profit");
    if (_smProfit) {
      _smProfit.textContent =
        _maxProfit == null
          ? "N/A"
          : _itemSellMin > 0 && _itemSellMin < _itemSell
            ? "+" + fmt(_minProfit) + " – +" + fmt(_maxProfit)
            : (_maxProfit >= 0 ? "+" : "") + fmt(_maxProfit);
    }
    const _smProfitRange = document.getElementById("sm-profit-range");
    if (_smProfitRange) _smProfitRange.style.display = "none";
    const _tpel = document.getElementById("sm-total-profit");
    if (_tpel)
      _tpel.textContent =
        _maxProfit == null
          ? "N/A"
          : (_maxProfit >= 0 ? "+" : "") + fmt(_maxProfit);
    document.getElementById("sm-cur").textContent = currency;
    document.getElementById("sm-qty").value = 0;
    document.getElementById("sm-qty").min = 0;
    document.getElementById("sm-qty").max = item.isRecord
      ? 999999
      : availableQty;
    document.getElementById("sm-actual").value = "";
    _resetPaymentFields("sm");
    if (item.isShoe) {
      const buyField = document.getElementById("sm-buy-field");
      if (buyField) buyField.style.display = "none";
    } else {
      _toggleSmBuyField(_itemBuy);
    }
    updateSellModal();
    _showSellFormPage();
  } catch (e) {
    console.error("[openSellModal]", e);
    toast("Error: " + e.message, "err");
  }
}

async function selectSellShoeSize(sizeValue) {
  if (!currentSellItemId) return;
  if (sizeValue) {
    await openSellShoeModal(currentSellItemId, Number(sizeValue));
    return;
  }
  _isShoeSale = false;
  _sellShoeSize = null;
  const item = await dbGet("items", currentSellItemId);
  if (!item) return;
  const name = document.getElementById("sm-name");
  const meta = document.getElementById("sm-meta");
  const stock = document.getElementById("sm-stock");
  const sell = document.getElementById("sm-sell");
  const qty = document.getElementById("sm-qty");
  if (name) name.textContent = item.name || item.code;
  if (meta) meta.textContent = item.code || "";
  if (stock) stock.textContent = "Choose size";
  if (sell) sell.textContent = "—";
  if (qty) {
    qty.value = "0";
    qty.max = "0";
  }
  const buyField = document.getElementById("sm-buy-field");
  if (buyField) buyField.style.display = "none";
  await updateSellModal();
}
window.selectSellShoeSize = selectSellShoeSize;

function closeSellModal() {
  const modal = document.getElementById("sell-modal");
  const wasActive = modal?.classList.contains("active");
  currentSellItemId = null;
  _isShoeSale = false;
  _sellShoeItem = null;
  _sellShoeSize = null;
  if (wasActive) showPage(window._sellFormReturnPage || "sell");
}

async function updateSellModal() {
  try {
    if (!currentSellItemId) return;
    const item = await dbGet("items", currentSellItemId);
    // For shoe sales use the specific size record prices & stock
    const requiresShoeSize = !!(item.isShoe && !item.isRecord);
    const shoeSizeSelected = !!(
      requiresShoeSize &&
      _isShoeSale &&
      _sellShoeSize
    );
    const basePrice = requiresShoeSize
      ? shoeSizeSelected
        ? _firstSalePrice(_sellShoeSize.sellPrice, item.sellPrice, item.sell) ||
          0
        : 0
      : _firstSalePrice(item.sellPrice, item.sell) || 0;
    const buyOnRecord = requiresShoeSize
      ? shoeSizeSelected
        ? _firstSalePrice(_sellShoeSize.buyPrice, item.buyPrice, item.buy)
        : null
      : _firstSalePrice(item.buyPrice, item.buy);
    const buyInput = document.getElementById("sm-buy")?.value.trim() || "";
    const buyRaw = buyInput === "" ? null : Number(buyInput);
    const baseBuy =
      buyRaw != null && Number.isFinite(buyRaw) && buyRaw >= 0
        ? buyRaw
        : buyOnRecord;
    const maxStock = item.isRecord
      ? 999999
      : requiresShoeSize
        ? shoeSizeSelected
          ? await readableStockQty(_sellShoeSize, _sellShoeSize.id)
          : 0
        : await readableStockQty(item);
    const qtyEl = document.getElementById("sm-qty");
    const rawQty = qtyEl?.value ?? "";
    let qty = Number(rawQty);
    if (rawQty === "" || !Number.isFinite(qty) || qty < 0) qty = 0;
    if (qty > maxStock) {
      qty = maxStock;
      if (qtyEl) qtyEl.value = String(qty);
      toast("Only " + maxStock + " in stock", "err");
    }
    if (qtyEl) {
      qtyEl.min = 0;
      qtyEl.max = maxStock;
    }
    const actualRaw = parseFloat(document.getElementById("sm-actual").value);
    const priceUsed =
      !isNaN(actualRaw) && actualRaw > 0 ? actualRaw : basePrice;
    const totalRev = qty * priceUsed;
    const totalProfit = baseBuy == null ? null : qty * (priceUsed - baseBuy);
    const overridden =
      !isNaN(actualRaw) && actualRaw > 0 && actualRaw !== basePrice;
    document.getElementById("sm-price-used").textContent =
      fmt(priceUsed) + (overridden ? " (custom)" : " (default)");
    document.getElementById("sm-total-rev").textContent = fmt(totalRev);
    document.getElementById("sm-total-profit").textContent =
      totalProfit == null
        ? "N/A"
        : (totalProfit >= 0 ? "+" : "") + fmt(totalProfit);
    document.getElementById("sm-total-profit").style.color =
      totalProfit == null
        ? "var(--muted)"
        : totalProfit >= 0
          ? "var(--green)"
          : "var(--red)";
    document.getElementById("sm-qty").max = maxStock;
    // Update per-item profit display + warn if below cost
    const profitPerItem = baseBuy == null ? null : priceUsed - baseBuy;
    const smProfit = document.getElementById("sm-profit");
    if (smProfit) {
      smProfit.textContent =
        profitPerItem == null
          ? "N/A"
          : (profitPerItem >= 0 ? "+" : "") + fmt(profitPerItem);
      smProfit.style.color =
        profitPerItem == null
          ? "var(--muted)"
          : profitPerItem >= 0
            ? "var(--green)"
            : "var(--red)";
    }
    // ── Min-price floor warning ────────────────────────────────────
    const sellMin =
      requiresShoeSize && shoeSizeSelected
        ? _sellShoeSize.sellPriceMin || 0
        : requiresShoeSize
          ? 0
          : item.sellPriceMin || 0;
    const minWarn = document.getElementById("sm-min-warn");
    const belowMin = sellMin > 0 && priceUsed > 0 && priceUsed < sellMin;
    if (minWarn) minWarn.style.display = belowMin ? "block" : "none";

    const addToCartBtn = document.getElementById("sales-cart-add-btn");
    if (addToCartBtn)
      addToCartBtn.disabled = requiresShoeSize && !shoeSizeSelected;
  } catch (e) {
    console.error("[updateSellModal]", e);
    toast("Error: " + e.message, "err");
  }
}

function adjSellQty(d) {
  const inp = document.getElementById("sm-qty");
  if (!inp) return;
  let v = (parseInt(inp.value) || 0) + d;
  const parsedMax = parseInt(inp.max, 10);
  const max = Number.isFinite(parsedMax) ? Math.max(0, parsedMax) : 999999;
  if (v > max) {
    toast("Warning: Only " + max + " in stock", "err");
    v = max;
  }
  inp.value = Math.max(0, v);
  updateSellModal();
}

async function confirmSale() {
  return addCurrentSaleToCart();
}

async function addCurrentSaleToCart() {
  if (!currentSellItemId) return;
  await confirmSaleUnlocked(true);
}
window.addCurrentSaleToCart = addCurrentSaleToCart;

async function confirmSaleUnlocked(addToCart = false) {
  if (!currentSellItemId) return;
  if (!(await requireCurrentOpenDay())) return;

  // Gray out confirm button + show progress overlay
  const _confirmBtn = document.getElementById(
    addToCart ? "sales-cart-add-btn" : "confirm-sale-btn",
  );
  _overlay.show(
    addToCart ? "Adding to cart..." : "Processing Sale...",
    _confirmBtn,
  );

  try {
    const item = await dbGet("items", currentSellItemId);
    if (!item) {
      toast("Item not found", "err");
      closeSellModal();
      _overlay.hide();
      return;
    }
    if (item.isShoe && !item.isRecord && (!_isShoeSale || !_sellShoeSize)) {
      toast("Choose a footwear size before adding this sale.", "err");
      _overlay.hide();
      return;
    }
    if (_isShoeSale && _sellShoeSize) {
      const currentSizes = await getShoeSizes(item.code);
      const currentSize = currentSizes.find(
        (size) => String(size.id) === String(_sellShoeSize.id),
      );
      if (!currentSize) {
        toast("Shoe size is no longer available", "err");
        closeSellModal();
        return;
      }
      _sellShoeSize = currentSize;
    }

    // ── Read form values ───────────────────────────────────────────
    const qtyEl = document.getElementById("sm-qty");
    const actualEl = document.getElementById("sm-actual");
    const buyEl = document.getElementById("sm-buy");
    const qty = Number(qtyEl?.value || "0");
    const actualInput = actualEl?.value.trim() || "";
    const buyInput = buyEl?.value.trim() || "";
    const actualRaw = actualInput === "" ? NaN : Number(actualInput);
    const buyEntered = buyInput === "" ? null : Number(buyInput);

    // ── Prices - use normalized sellPrice/buyPrice ─────────────────
    const sellPrice =
      _isShoeSale && _sellShoeSize
        ? _sellShoeSize.sellPrice || item.sellPrice || item.sell || 0
        : item.sellPrice || item.sell || 0;
    const buyOnRecordRaw =
      _isShoeSale && _sellShoeSize
        ? _firstSalePrice(_sellShoeSize.buyPrice, item.buyPrice, item.buy)
        : _firstSalePrice(item.buyPrice, item.buy);
    if (
      buyEntered !== null &&
      (!Number.isFinite(buyEntered) || buyEntered < 0)
    ) {
      Validate.fail("Buy price must be 0 or more", "sm-buy");
      _overlay.hide();
      return;
    }
    if (
      !Number.isNaN(actualRaw) &&
      (!Number.isFinite(actualRaw) || actualRaw <= 0)
    ) {
      Validate.fail("Actual sale price must be greater than zero", "sm-actual");
      _overlay.hide();
      return;
    }
    // If there was no buy price on record, use whatever the user entered at sell time and save it.
    const buyPriceEntered =
      (buyOnRecordRaw == null || buyOnRecordRaw === 0) && buyEntered !== null;
    const buyPrice = buyPriceEntered ? buyEntered : buyOnRecordRaw;

    const priceUsed =
      Number.isFinite(actualRaw) && actualRaw > 0 ? actualRaw : sellPrice;

    // ── Validate stock ─────────────────────────────────────────────
    const maxQty =
      _isShoeSale && _sellShoeSize
        ? await readableStockQty(_sellShoeSize, _sellShoeSize.id)
        : await readableStockQty(item);
    const itemLabel = item.name || item.code;
    if (!Number.isInteger(qty) || qty < 1 || qty > 999999) {
      Validate.fail("Enter a whole quantity from 1 to 999,999", "sm-qty");
      _overlay.hide();
      return;
    }
    if (!item.isRecord) {
      const reservedQty = addToCart
        ? _salesCart
            .filter(
              (line) =>
                String(line.item.id) === String(item.id) &&
                String(line.shoeSize?.id || "") ===
                  String(_isShoeSale ? _sellShoeSize?.id || "" : ""),
            )
            .reduce((sum, line) => sum + line.sale.qty, 0)
        : 0;
      if (qty + reservedQty > maxQty) {
        Validate.fail(
          "Only " +
            maxQty +
            " in stock; " +
            reservedQty +
            " already in the cart",
          "sm-qty",
        );
        _overlay.hide();
        return;
      }
      if (qty > maxQty) {
        Validate.fail(
          "Only " + maxQty + " in stock - cannot sell " + qty,
          "sm-qty",
        );
        _overlay.hide();
        return;
      }
      if (!Validate.stock(qty, maxQty, itemLabel)) {
        _overlay.hide();
        return;
      }
    }

    // ── Validate sale price and cost ────────────────────────────────
    if (!Number.isFinite(sellPrice) || sellPrice <= 0) {
      Validate.fail("Sale price must be greater than zero", "sm-actual");
      _overlay.hide();
      return;
    }
    if (buyPrice != null && (!Number.isFinite(buyPrice) || buyPrice < 0)) {
      Validate.fail("Buy price must be 0 or more", "sm-buy");
      _overlay.hide();
      return;
    }
    if (!Number.isFinite(priceUsed) || priceUsed <= 0) {
      Validate.fail("Sale price must be greater than zero", "sm-actual");
      _overlay.hide();
      return;
    }
    if (buyPrice != null && buyPrice >= priceUsed) {
      Validate.fail("Buy price must be less than sale price", "sm-buy");
      _overlay.hide();
      return;
    }
    const _sellMin =
      _isShoeSale && _sellShoeSize
        ? _sellShoeSize.sellPriceMin || 0
        : item.sellPriceMin || 0;
    let priceApproval = null;
    if (_sellMin > 0 && priceUsed < _sellMin) {
      _overlay.hide();
      priceApproval = await requestManagerApproval();
      if (!priceApproval) return;
      _overlay.show(
        addToCart ? "Adding to cart..." : "Processing Sale...",
        _confirmBtn,
      );
    }

    const revenue = qty * priceUsed;
    const profit = buyPrice == null ? null : qty * (priceUsed - buyPrice);
    const cost = buyPrice == null ? null : qty * buyPrice;
    if (
      !Number.isFinite(revenue) ||
      (cost != null && !Number.isFinite(cost)) ||
      (profit != null && !Number.isFinite(profit))
    ) {
      Validate.fail("Sale totals are too large to record", "sm-actual");
      _overlay.hide();
      return;
    }

    const sale = {
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name || item.code,
      itemType: item.type || "",
      itemSize:
        _isShoeSale && _sellShoeSize
          ? String(_sellShoeSize.size)
          : item.variant || item.size || "",
      qty,
      buyPrice,
      sellPrice,
      actualPrice: priceUsed,
      revenue,
      profit,
      overridden: !isNaN(actualRaw) && actualRaw > 0 && actualRaw !== sellPrice,
      soldBy: currentUser ? currentUser.username : "system",
      businessDate: todayDateStr(),
      date: new Date().toISOString(),
      receiptId: _newReceiptId(),
    };
    if (priceApproval) {
      sale.minPriceOverride = true;
      sale.overrideApprovedBy = priceApproval.username;
      sale.overrideReason = priceApproval.reason;
    }
    if (!addToCart) {
      const paymentBreakdown = _readPaymentBreakdown("sm", revenue);
      if (!paymentBreakdown) {
        _overlay.hide();
        return;
      }
      _setSalePayment(sale, paymentBreakdown);
    }

    // ── Persist a newly-entered buy price so future sales use it ────
    if (buyPriceEntered) {
      if (_isShoeSale && _sellShoeSize) {
        _sellShoeSize.buyPrice = buyPrice;
        _sellShoeSize.profit = buyPrice == null ? null : sellPrice - buyPrice;
      } else {
        item.buyPrice = buyPrice;
        item.profit = buyPrice == null ? null : sellPrice - buyPrice;
      }
    }

    if (addToCart) {
      const line = {
        item: { ...item },
        shoeSize: _isShoeSale && _sellShoeSize ? { ..._sellShoeSize } : null,
        sale: { ...sale },
        buyPriceEntered,
      };
      _salesCart.push(line);
      renderSalesCart();
      closeSellModal();
      closeSheet();
      closeShoeSizeActions();
      toast(itemLabel + " added to cart", "ok");
      openSalesCartPage();
      return;
    }

    // ── Deduct stock (skip for record-only items) ─────────────────
    if (!item.isRecord) {
      if (_isShoeSale && _sellShoeSize) {
        _sellShoeSize.qty = Math.max(0, (_sellShoeSize.qty || 0) - qty);
        _sellShoeSize.updatedAt = new Date().toISOString();
        const allSz = await getShoeSizes(item.code);
        item.qty = allSz.reduce((t, s) => t + s.qty, 0);
        _sellShoeSize.qtyCache = Number(_sellShoeSize.qty || 0);
        item.qtyCache = Number(item.qty || 0);
      } else {
        item.qty = Math.max(0, item.qty - qty);
        item.qtyCache = Number(item.qty || 0);
      }
    }

    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    sale.businessDate = businessDate;

    // ── Record sale ────────────────────────────────────────────────
    // Pre-assign fbId so IndexedDB stores it immediately
    sale.fbId = stableSaleFbId(sale);
    await persistSaleAtomically({
      item,
      shoeSize: !item.isRecord && _isShoeSale ? _sellShoeSize : null,
      sale,
      delta: item.isRecord ? 0 : -qty,
      actor: currentUser ? currentUser.username : "system",
    });

    // Sales are the source of truth for revenue - no duplicate finance row.
    closeSellModal(); // sell modal
    closeSheet(); // detail sheet (if open)
    closeShoeSizeActions(); // size action sheet (if open)
    const sellSearch = document.getElementById("sell-search");
    const sellResults = document.getElementById("sell-results");
    if (sellSearch) sellSearch.value = "";
    if (sellResults) sellResults.innerHTML = "";
    showPage("history");
    toast(fmt(revenue) + " - Sale saved", "ok");
    showSaleSuccess(profit, [sale]);
    await refreshSalesAfterSave();
  } catch (err) {
    console.error("[confirmSale]", err);
    toast("Warning: Sale failed: " + (err.message || "Unknown error"), "err");
  } finally {
    _overlay.hide();
  }
}

async function checkoutSalesCart() {
  if (!_salesCart.length || _salesCheckoutInProgress) return;
  _salesCheckoutInProgress = true;
  const printRequested = !!document.getElementById("sales-print-receipt")
    ?.checked;
  let receiptWindow = null;
  if (printRequested) {
    receiptWindow = window.open("", "_blank");
    if (!receiptWindow)
      toast(
        "Pop-ups are blocked. You can print the receipt after the sale.",
        "err",
      );
  }
  const closeReceiptWindow = () => {
    if (receiptWindow && !receiptWindow.closed) receiptWindow.close();
    receiptWindow = null;
  };
  renderSalesCart();

  try {
    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    const total =
      _salesCart.reduce(
        (sum, line) => sum + _moneyCents(line.sale.revenue),
        0,
      ) / 100;
    const tenders = [{ method: "cash", amount: total }];
    let allocated;
    try {
      allocated = _allocatePayments(
        _salesCart.map((line) => line.sale.revenue),
        tenders,
      );
    } catch (error) {
      toast(error.message, "err");
      return;
    }

    const reservations = new Map();
    try {
      for (const line of _salesCart) {
        if (line.quickSale) continue;
        const item = await dbGet("items", line.item.id);
        if (!item) {
          toast(
            `${line.sale.itemName} is no longer in inventory. Remove it from the cart.`,
            "err",
          );
          return;
        }
        if (item.isRecord) continue;
        let stockRecord = item;
        if (line.shoeSize) {
          const sizes = await getShoeSizes(item.code);
          stockRecord = sizes.find(
            (size) => String(size.id) === String(line.shoeSize.id),
          );
          if (!stockRecord) {
            toast(
              `${line.sale.itemName} size ${line.sale.itemSize} is no longer available.`,
              "err",
            );
            return;
          }
        }
        const key = `${item.id}:${line.shoeSize?.id || ""}`;
        const reservation = reservations.get(key) || {
          requested: 0,
          available: await readableStockQty(stockRecord, stockRecord.id),
          label: `${line.sale.itemName}${line.sale.itemSize ? " size " + line.sale.itemSize : ""}`,
        };
        reservation.requested += line.sale.qty;
        reservations.set(key, reservation);
      }
    } catch (error) {
      console.error("[checkoutSalesCart] stock validation failed", error);
      toast(
        "Cart stock could not be verified. No items were saved. " +
          (error.message || "Please retry."),
        "err",
      );
      return;
    }
    for (const reservation of reservations.values()) {
      if (reservation.requested > reservation.available) {
        toast(
          `${reservation.label}: ${reservation.available} available, ${reservation.requested} requested. Cart was not saved.`,
          "err",
        );
        return;
      }
    }

    const receiptId = _newReceiptId();
    const completed = [];
    let failure = null;
    for (let index = 0; index < _salesCart.length; index += 1) {
      const line = _salesCart[index];
      try {
        const committedDate = await requireCurrentOpenDay();
        if (!committedDate)
          throw new Error("Today's business day is no longer open.");
        const sale = {
          ...line.sale,
          businessDate: committedDate,
          receiptId,
        };
        _setSalePayment(sale, allocated[index]);
        if (line.quickSale) {
          const result = await persistQuickSellAtomically({
            item: line.item,
            sale,
            addToInventory: line.addToInventory,
          });
          completed.push({ index, sale: result.sale });
          continue;
        }
        await withSaleLock(line.item.id, async () => {
          const item = await dbGet("items", line.item.id);
          if (!item)
            throw new Error(`${line.sale.itemName} is no longer in inventory.`);
          let shoeSize = null;
          if (line.shoeSize) {
            const sizes = await getShoeSizes(item.code);
            shoeSize = sizes.find(
              (size) => String(size.id) === String(line.shoeSize.id),
            );
            if (!shoeSize)
              throw new Error(
                `${line.sale.itemName} size is no longer available.`,
              );
          }
          const minimumPrice = Number(
            (shoeSize && shoeSize.sellPriceMin) || item.sellPriceMin || 0,
          );
          if (
            minimumPrice > 0 &&
            sale.actualPrice < minimumPrice &&
            !sale.minPriceOverride
          ) {
            const approval = await requestManagerApproval();
            if (!approval) throw new Error("Manager approval was cancelled.");
            sale.minPriceOverride = true;
            sale.overrideApprovedBy = approval.username;
            sale.overrideReason = approval.reason;
          }
          if (!item.isRecord) {
            const stockRecord = shoeSize || item;
            const available = await readableStockQty(
              stockRecord,
              stockRecord.id,
            );
            if (sale.qty > available)
              throw new Error(
                `${line.sale.itemName}: only ${available} remain in stock.`,
              );
            if (shoeSize) {
              shoeSize.qty = Math.max(0, Number(shoeSize.qty || 0) - sale.qty);
              shoeSize.updatedAt = new Date().toISOString();
              const allSizes = await getShoeSizes(item.code);
              item.qty = allSizes.reduce(
                (sum, size) =>
                  sum +
                  Number(
                    String(size.id) === String(shoeSize.id)
                      ? shoeSize.qty
                      : size.qty || 0,
                  ),
                0,
              );
              item.qtyCache = Number(item.qty || 0);
            } else {
              item.qty = Math.max(0, Number(item.qty || 0) - sale.qty);
              item.qtyCache = Number(item.qty || 0);
            }
          }
          if (line.buyPriceEntered) {
            if (shoeSize) {
              shoeSize.buyPrice = sale.buyPrice;
              shoeSize.profit =
                sale.buyPrice == null ? null : sale.sellPrice - sale.buyPrice;
            } else {
              item.buyPrice = sale.buyPrice;
              item.profit =
                sale.buyPrice == null ? null : sale.sellPrice - sale.buyPrice;
            }
          }
          sale.fbId = stableSaleFbId(sale);
          await persistSaleAtomically({
            item,
            shoeSize: !item.isRecord ? shoeSize : null,
            sale,
            delta: item.isRecord ? 0 : -sale.qty,
            actor: currentUser ? currentUser.username : "system",
          });
          completed.push({ index, sale });
        });
      } catch (error) {
        failure = error;
        break;
      }
    }

    if (!completed.length) {
      toast(
        "Cart was not saved. " + (failure?.message || "Please try again."),
        "err",
      );
      return;
    }
    const completedIndexes = new Set(completed.map((entry) => entry.index));
    _salesCart = _salesCart.filter((_, index) => !completedIndexes.has(index));
    _resetPaymentFields("cart");
    const printReceipt = document.getElementById("sales-print-receipt");
    if (printReceipt) printReceipt.checked = false;
    renderSalesCart();
    const savedSales = completed.map((entry) => entry.sale);
    const knownProfit = savedSales.every(
      (sale) => sale.profit != null && Number.isFinite(Number(sale.profit)),
    );
    const totalProfit = knownProfit
      ? savedSales.reduce((sum, sale) => sum + Number(sale.profit), 0)
      : null;
    const mainView = document.getElementById("sales-main-view");
    if (mainView) mainView.hidden = false;
    ["sales-cart-page", "sales-receipt-page", "quick-sell-page"].forEach(
      (id) => {
        const page = document.getElementById(id);
        if (page) page.hidden = true;
      },
    );
    showPage("history");
    if (failure) {
      showSaleSuccess(totalProfit, savedSales);
      const msg = document.getElementById("splash-msg");
      const sub = document.getElementById("splash-sub");
      if (msg) msg.textContent = "Partial checkout";
      if (sub)
        sub.textContent = `Saved ${completed.length} of ${completed.length + _salesCart.length} items. Unprocessed items remain in the cart.`;
      toast(
        `Saved ${completed.length} cart item(s); remaining items are still in the cart. ${failure.message}`,
        "err",
      );
    } else {
      toast(`${completed.length} cart item(s) saved`, "ok");
      showSaleSuccess(totalProfit, savedSales);
    }
    if (receiptWindow) {
      printSalesReceipt(receiptWindow);
      receiptWindow = null;
    }
    await refreshSalesAfterSave();
  } catch (error) {
    console.error("[checkoutSalesCart] checkout failed", error);
    toast(
      "Cart checkout failed: " + (error.message || "Please try again."),
      "err",
    );
  } finally {
    closeReceiptWindow();
    _salesCheckoutInProgress = false;
    renderSalesCart();
  }
}
window.checkoutSalesCart = checkoutSalesCart;

async function renderSellPage() {
  try {
    renderSalesCart();
    await searchSell();
  } catch (e) {
    console.error("[renderSellPage]", e);
    toast("Error: " + e.message, "err");
  }
}

async function refreshSalesViews() {
  try {
    await renderSellPage();
  } catch (_) {
    /* intentionally ignored */
  }
  try {
    await renderHistoryPage();
  } catch (_) {
    /* intentionally ignored */
  }
}

async function deleteSale(saleId) {
  return voidSale(saleId);
}

// ═══════════════════════════════════════════════════════════
// SALES EXPORT BY DATE FILTER
// ═══════════════════════════════════════════════════════════

function filterSalesByPeriod(sales, period) {
  const today = todayDateStr();
  const range = _historyFilterRange(period, today, "", "");
  return sales.filter((sale) => _saleMatchesHistoryRange(sale, range, today));
}

// ═══════════════════════════════════════════════════════════

let _histFocusedDate = null;
let _histNavigationStack = [];
let _histLastRenderedState = null;
let _histRenderGeneration = 0;
let _histScrollToRestore = null;
let _histTableRowCount = 0;
let _histPage = 1;
const _HIST_PAGE_SIZE = 100;

function _captureHistoryState() {
  return {
    filter: document.getElementById("hist-period-filter")?.value || "today",
    customFrom: document.getElementById("hist-custom-from")?.value || "",
    customTo: document.getElementById("hist-custom-to")?.value || "",
    focusedDate: _histFocusedDate,
    sort: { ..._histSort },
    scrollY: window.scrollY,
  };
}

function _rememberRenderedHistoryState() {
  _histLastRenderedState = _captureHistoryState();
}

function _restoreHistoryScroll() {
  if (_histScrollToRestore == null) return;
  const scrollY = _histScrollToRestore;
  _histScrollToRestore = null;
  requestAnimationFrame(() => {
    window.scrollTo(0, scrollY);
    if (_histLastRenderedState) _histLastRenderedState.scrollY = scrollY;
  });
}

function _updateHistoryNavigation(filterVal, isDayFocused) {
  const controls = document.getElementById("hist-navigation-controls");
  const back = document.getElementById("hist-back-button");
  const home = document.getElementById("hist-home-button");
  const hasPrevious = _histNavigationStack.length > 0;
  const showHome = isDayFocused || filterVal !== "today" || hasPrevious;
  if (controls) controls.hidden = hasPrevious || showHome ? false : true;
  if (back) back.hidden = !hasPrevious;
  if (home) home.hidden = !showHome;
}

function _historyDateOffset(today, offsetDays) {
  const [year, month, day] = today.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function _weekStartDate(dateStr) {
  const daysSinceSunday = new Date(dateStr + "T12:00:00Z").getUTCDay();
  return _historyDateOffset(dateStr, -daysSinceSunday);
}

function _historyFilterRange(filterVal, today, customFrom, customTo) {
  if (filterVal === "today")
    return {
      from: today,
      to: today,
      label: new Date(today + "T12:00:00Z").toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  if (filterVal === "yesterday") {
    const yesterday = _historyDateOffset(today, -1);
    return {
      from: yesterday,
      to: yesterday,
      label: new Date(yesterday + "T12:00:00Z").toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  }
  if (filterVal === "prev_week" || filterVal === "last_week") {
    const to = _historyDateOffset(_weekStartDate(today), -1);
    const from = _historyDateOffset(to, -6);
    return { from, to, label: from + " – " + to };
  }
  if (filterVal === "week") {
    const from = _weekStartDate(today);
    return { from, to: today, label: from + " – " + today };
  }
  if (filterVal === "month") {
    const from = today.slice(0, 8) + "01";
    return { from, to: today, label: from + " – " + today };
  }
  if (filterVal === "prev_month") {
    const currentMonthStart = today.slice(0, 8) + "01";
    const to = _historyDateOffset(currentMonthStart, -1);
    const from = to.slice(0, 8) + "01";
    return { from, to, label: from + " – " + to };
  }
  if (filterVal === "custom") {
    if (!customFrom || !customTo)
      return {
        from: "9999-12-31",
        to: today,
        label: "Choose a date range",
        message: "Choose both a start date and an end date.",
      };
    if (customFrom > customTo)
      return {
        from: "9999-12-31",
        to: today,
        label: "Invalid date range",
        message: "Start date must be on or before the end date.",
      };
    return {
      from: customFrom,
      to: customTo,
      label: customFrom + " – " + customTo,
    };
  }
  return { from: null, to: today, label: "All records" };
}

function _saleMatchesHistoryRange(sale, range, today) {
  const date = _historySaleDate(sale);
  if (!date || date > today) return false;
  if (range.from && date < range.from) return false;
  if (range.to && date > range.to) return false;
  return true;
}

function _historySaleDate(sale) {
  const businessDate = sale.businessDate || sale.business_date;
  if (businessDate && /^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
    const [year, month, day] = businessDate.split("-").map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    )
      return businessDate;
  }
  if (!sale.date) return null;
  const date = new Date(sale.date);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function _histCountLabel(count, singular) {
  return `${fmtN(count)} ${singular}${count === 1 ? "" : "s"}`;
}

function _historyDateStartIso(dateStr) {
  const [year, month, day] = dateStr.split("-").map(Number);
  return new Date(
    Date.UTC(year, month - 1, day) - 3 * 60 * 60 * 1000,
  ).toISOString();
}

async function _historySalesForRange(range, today) {
  if (range.from && range.from > today) return [];

  if (!db) throw new Error("Sales database is not ready");
  if (!db.objectStoreNames.contains("sales")) return [];
  const salesStore = db.transaction("sales", "readonly").objectStore("sales");
  if (
    !salesStore.indexNames.contains("idx_business_date") ||
    !salesStore.indexNames.contains("idx_date")
  ) {
    return (await dbAll("sales")).filter((sale) =>
      _saleMatchesHistoryRange(sale, range, today),
    );
  }

  const upperDate = range.to && range.to < today ? range.to : today;
  const businessDateRange = range.from
    ? IDBKeyRange.bound(range.from, upperDate)
    : IDBKeyRange.upperBound(upperDate);
  const upperTimestamp = _historyDateStartIso(_historyDateOffset(upperDate, 1));
  const timestampRange = range.from
    ? IDBKeyRange.bound(
        _historyDateStartIso(range.from),
        upperTimestamp,
        false,
        true,
      )
    : IDBKeyRange.upperBound(upperTimestamp, true);
  const readIndex = (indexName, keyRange) =>
    new Promise((resolve, reject) => {
      try {
        const request = db
          .transaction("sales", "readonly")
          .objectStore("sales")
          .index(indexName)
          .getAll(keyRange);
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
      } catch (error) {
        reject(error);
      }
    });
  const [businessDateSales, timestampSales] = await Promise.all([
    readIndex("idx_business_date", businessDateRange),
    readIndex("idx_date", timestampRange),
  ]);
  const indexedSales = new Map();
  const unkeyedSales = [];
  const visited = new Set();
  for (const sale of [...businessDateSales, ...timestampSales]) {
    if (!_saleMatchesHistoryRange(sale, range, today)) continue;
    if (sale.id == null) {
      if (!visited.has(sale)) {
        visited.add(sale);
        unkeyedSales.push(sale);
      }
    } else indexedSales.set(String(sale.id), sale);
  }
  return [...indexedSales.values(), ...unkeyedSales];
}

async function _renderHistoryPage(generation) {
  const today = todayDateStr();
  // Ensure allItems is fresh for inventory status badges
  if (!allItems.length) allItems = await dbAll("items");

  const filterEl = UI.el("hist-period-filter");
  const filterVal = filterEl ? filterEl.value : "today";

  const customRangeEl = document.getElementById("hist-custom-range");
  const customFromEl = document.getElementById("hist-custom-from");
  const customToEl = document.getElementById("hist-custom-to");
  const historyRange = _historyFilterRange(
    filterVal,
    today,
    customFromEl?.value || "",
    customToEl?.value || "",
  );
  const allSales = await _historySalesForRange(historyRange, today);
  if (generation !== _histRenderGeneration) return;

  const byDate = {};
  allSales.forEach((s) => {
    const d = _historySaleDate(s);
    if (!_saleMatchesHistoryRange(s, historyRange, today)) return;
    if (!byDate[d])
      byDate[d] = {
        sales: [],
        revenue: 0,
        profit: 0,
        cost: 0,
        qty: 0,
        unknownProfit: 0,
        unknownCost: 0,
      };
    byDate[d].sales.push(s);
    const qty = _saleQuantity(s);
    byDate[d].revenue += _saleUnitPrice(s) * qty;
    const profit = _saleProfit(s);
    if (profit == null) byDate[d].unknownProfit++;
    else byDate[d].profit += profit;
    const buyPrice = _saleBuyPrice(s);
    if (buyPrice != null) byDate[d].cost += buyPrice * qty;
    else byDate[d].unknownCost++;
    byDate[d].qty += qty;
  });

  if (_histFocusedDate && !byDate[_histFocusedDate]) _histFocusedDate = null;
  const isDayFocused = Boolean(_histFocusedDate);
  document
    .getElementById("sales-slot-history")
    ?.classList.toggle("hist-day-focused", isDayFocused);
  if (customRangeEl)
    customRangeEl.style.display = filterVal === "custom" ? "flex" : "none";

  const rangeEl = document.getElementById("hist-range-label");
  if (rangeEl) {
    rangeEl.textContent = isDayFocused
      ? new Date(_histFocusedDate + "T12:00:00Z").toLocaleDateString("en-GB", {
          timeZone: "Africa/Nairobi",
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      : historyRange.label;
  }

  const datesSorted = Object.keys(byDate).sort((a, b) => b.localeCompare(a));
  const isSingleDateFilter =
    filterVal === "today" ||
    filterVal === "yesterday" ||
    (filterVal === "custom" && historyRange.from === historyRange.to);
  const recList = UI.el("hist-records-list");
  if (!recList) return;
  _updateHistoryNavigation(filterVal, isDayFocused);

  if (isDayFocused) {
    recList.innerHTML = `
      <div class="hist-focused-context">${escapeHtml(filterEl?.selectedOptions[0]?.textContent.trim() || "Selected period")}</div>
      ${_histTable(byDate[_histFocusedDate].sales)}`;
    window._histByDate = byDate;
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }

  if (!datesSorted.length) {
    recList.innerHTML = `
      <div class="hist-empty-state">${escapeHtml(historyRange.message || "No sales recorded for this period.")}</div>
      ${_histTable([])}`;
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }
  if (isSingleDateFilter) {
    recList.innerHTML = _histTable(byDate[datesSorted[0]].sales);
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }
  const periodTotals = _histSalesTotals(
    datesSorted.flatMap((date) => byDate[date].sales),
  );

  // Insights are calculated from the records currently included by the filter.
  const bestRevDay = datesSorted.reduce(
    (best, d) => (byDate[d].revenue > (byDate[best]?.revenue || 0) ? d : best),
    datesSorted[0],
  );
  const itemTotals = {};
  Object.values(byDate).forEach((day) =>
    day.sales.forEach((s) => {
      const key = s.itemCode || s.itemName || "Item";
      if (!itemTotals[key])
        itemTotals[key] = {
          name: s.itemName || s.itemCode || "Item",
          qty: 0,
          profit: 0,
          unknownProfit: 0,
        };
      itemTotals[key].qty += _saleQuantity(s);
      const profit = _saleProfit(s);
      if (profit == null) itemTotals[key].unknownProfit++;
      else itemTotals[key].profit += profit;
    }),
  );
  const itemStats = Object.values(itemTotals);
  const hasUnknownProfit = itemStats.some((item) => item.unknownProfit > 0);
  const bestEarning = itemStats.reduce(
    (best, item) =>
      !hasUnknownProfit && item.profit > (best?.profit || -Infinity)
        ? item
        : best,
    null,
  );
  const bestSold = itemStats.reduce(
    (best, item) => (item.qty > (best?.qty || 0) ? item : best),
    null,
  );
  const insightText =
    [
      bestEarning
        ? `<div class="pr-insight-line pr-insight-earning"><span class="pr-insight-label">Top earning</span><strong>${escapeHtml(bestEarning.name)}</strong><span>${_fmtNum(bestEarning.profit)}</span></div>`
        : hasUnknownProfit
          ? '<div class="pr-insight-line">Top earning is unavailable for sales with unknown costs.</div>'
          : "",
      bestSold
        ? `<div class="pr-insight-line pr-insight-sold"><span class="pr-insight-label">Best seller</span><strong>${escapeHtml(bestSold.name)}</strong><span>${fmtN(bestSold.qty)} sold</span></div>`
        : "",
    ].join("") ||
    '<div class="pr-insight-line">No item sales in this period.</div>';

  // Store byDate for click access
  window._histByDate = byDate;

  // Day table rows, newest first
  const dayRows = datesSorted
    .map((date) => {
      const day = byDate[date];
      const safeId = date.replace(/-/g, "");
      const dt = new Date(date + "T12:00:00Z");
      const label = dt.toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
      const earningColor = day.profit >= 0 ? "#16a34a" : "#dc2626";
      const isBest = date === bestRevDay && datesSorted.length > 1;
      const isToday = date === today;
      const rowCls = isToday
        ? " hist-row-today"
        : isBest
          ? " hist-row-best"
          : "";
      return `<tr class="hist-day-tr${rowCls}" onclick="expandHistDay('${safeId}')" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();expandHistDay('${safeId}');}" style="cursor:pointer;">
      <td class="hdt-date">${label}${isBest ? " ★" : ""}</td>
      <td class="hdt-num">${day.sales.length}</td>
      <td class="hdt-num">${fmtN(day.qty)}</td>
      <td class="hdt-num">${day.unknownCost ? `Unavailable for ${fmtN(day.unknownCost)} sale${day.unknownCost === 1 ? "" : "s"}` : _fmtNum(day.cost)}</td>
      <td class="hdt-num">${_fmtNum(day.revenue)}</td>
      <td class="hdt-num" style="color:${day.unknownProfit ? "var(--muted)" : earningColor};font-weight:800;">${day.unknownProfit ? `Unavailable for ${fmtN(day.unknownProfit)} sale${day.unknownProfit === 1 ? "" : "s"}` : _fmtNum(day.profit)}</td>
      <td class="hdt-chev"><i class="fa-solid fa-chevron-right"></i></td>
    </tr>`;
    })
    .join("");
  const periodTotalsRow = `<tr class="hist-totals-top hist-days-total-row">
      <td><strong class="hist-total-label">Totals</strong></td>
      <td>${fmtN(periodTotals.transactions)}</td>
      <td><span class="hist-total-meta">${fmtN(periodTotals.qty)} items sold</span></td>
      <td>${periodTotals.unknownCost ? `Unavailable for ${fmtN(periodTotals.unknownCost)} sale${periodTotals.unknownCost === 1 ? "" : "s"}` : _fmtNum(periodTotals.buy)}</td>
      <td>${_fmtNum(periodTotals.sale)}</td>
      <td class="${periodTotals.unknownProfit ? "" : periodTotals.profit >= 0 ? "hp-pos" : "hp-neg"}">${periodTotals.unknownProfit ? `Unavailable for ${fmtN(periodTotals.unknownProfit)} sale${periodTotals.unknownProfit === 1 ? "" : "s"}` : _fmtNum(periodTotals.profit)}</td>
      <td></td>
    </tr>`;
  const dayCards = `<div class="hist-days-table-wrap"><table class="hist-days-table">
    <thead><tr>
      <th class="hdt-date">Date</th>
      <th class="hdt-num">Transactions</th>
      <th class="hdt-num">Items</th>
      <th class="hdt-num">Buy</th>
      <th class="hdt-num">Sale</th>
      <th class="hdt-num">Profit</th>
      <th class="hdt-chev"></th>
    </tr></thead>
    <tbody>${periodTotalsRow}${dayRows}</tbody>
  </table></div>`;
  recList.innerHTML = `
  <!-- Day list rows -->
  <div class="pr-days-list">${dayCards}</div>

  <!-- Expanded detail area -->
    <div id="hist-expanded-area" class="hist-expanded-area" style="display:none;"></div>

    <!-- Insights + export -->
    <div class="pr-insights">
      <div class="pr-insights-icon"><i class="fa-solid fa-lightbulb"></i></div>
      <div class="pr-insights-body">
        <div class="pr-insights-title">Insights</div>
        <div class="pr-insights-text">${insightText}</div>
      </div>
      <button class="pr-export-btn" onclick="exportSalesReport()">
        <i class="fa-solid fa-download"></i> Export Report
      </button>
    </div>

    </div>`;

  _rememberRenderedHistoryState();
  _restoreHistoryScroll();
}

async function renderHistoryPage() {
  const generation = ++_histRenderGeneration;
  const recList = UI.el("hist-records-list");
  const filterVal =
    document.getElementById("hist-period-filter")?.value || "today";
  _updateHistoryNavigation(filterVal, Boolean(_histFocusedDate));
  window._histByDate = {};
  if (recList)
    recList.innerHTML =
      '<div class="hist-loading-state" role="status">Loading sales…</div>';
  try {
    await _renderHistoryPage(generation);
  } catch (error) {
    if (generation !== _histRenderGeneration) return;
    console.error("[renderHistoryPage]", error);
    if (recList)
      recList.innerHTML = `
        <div class="hist-error-state" role="alert">
          <span>Sales could not be loaded. Check your connection and try again.</span>
          <button type="button" onclick="renderHistoryPage()">Retry</button>
        </div>`;
  }
}

// Money formatted for a table cell (no currency prefix - shown once in the header instead)
function _fmtNum(n) {
  return (parseFloat(n) || 0).toLocaleString("en-KE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

let _histSort = { key: "date", dir: -1 };

function _histSortArrow(key) {
  if (_histSort.key !== key) return '<span class="hist-sort-arrow">↕</span>';
  return `<span class="hist-sort-arrow hist-sort-arrow-active">${_histSort.dir === 1 ? "↑" : "↓"}</span>`;
}

function _histSortButton(label, key, title = label) {
  return `<button type="button" class="hist-sort-btn" title="${title}" aria-label="${title}" onclick="sortHistTable('${key}')">${label}${_histSortArrow(key)}</button>`;
}

function sortHistTable(key) {
  if (_histSort.key === key) _histSort.dir *= -1;
  else {
    _histSort.key = key;
    _histSort.dir = key === "item" ? 1 : -1;
  }
  renderHistoryPage();
}
window.sortHistTable = sortHistTable;

function _histSalesTotals(sales) {
  return sales.reduce(
    (sum, sale) => {
      const qty = _saleQuantity(sale);
      sum.transactions += 1;
      sum.qty += qty;
      const buyPrice = _saleBuyPrice(sale);
      if (buyPrice != null) sum.buy += buyPrice * qty;
      else sum.unknownCost += 1;
      sum.sale += _saleUnitPrice(sale) * qty;
      const profit = _saleProfit(sale);
      if (profit == null) sum.unknownProfit += 1;
      else sum.profit += profit;
      return sum;
    },
    {
      transactions: 0,
      qty: 0,
      buy: 0,
      unknownCost: 0,
      sale: 0,
      profit: 0,
      unknownProfit: 0,
    },
  );
}

function _histTotalsRow(totals) {
  const costTotal =
    totals.unknownCost > 0
      ? `Unavailable for ${fmtN(totals.unknownCost)} sale${totals.unknownCost === 1 ? "" : "s"}`
      : _fmtNum(totals.buy);
  const profitTotal =
    totals.unknownProfit > 0
      ? `Unavailable for ${fmtN(totals.unknownProfit)} sale${totals.unknownProfit === 1 ? "" : "s"}`
      : _fmtNum(totals.profit);
  return `<tr class="hist-totals-top"><td></td><td><strong class="hist-total-label">Totals</strong><span class="hist-total-meta">${_histCountLabel(totals.transactions, "transaction")} · ${_histCountLabel(totals.qty, "item")}</span></td><td></td><td>${costTotal}</td><td>${_fmtNum(totals.sale)}</td><td class="${totals.unknownProfit ? "" : totals.profit >= 0 ? "hp-pos" : "hp-neg"}">${profitTotal}</td><td></td></tr>`;
}

function _histPagerMarkup(totalPages) {
  if (totalPages <= 1) return "";
  const start = (_histPage - 1) * _HIST_PAGE_SIZE + 1;
  const end = Math.min(_histPage * _HIST_PAGE_SIZE, _histTableRowCount);
  return `<nav class="ui-pagination" aria-label="Sales history pagination">
    <button type="button" class="ui-icon-button" aria-label="Previous sales page" title="Previous page" onclick="changeSalesHistoryPage(-1)" ${_histPage <= 1 ? "disabled" : ""}><i class="fa-solid fa-chevron-left"></i></button>
    <span>Page ${_histPage} of ${totalPages} · ${start}-${end} records</span>
    <button type="button" class="ui-icon-button" aria-label="Next sales page" title="Next page" onclick="changeSalesHistoryPage(1)" ${_histPage >= totalPages ? "disabled" : ""}><i class="fa-solid fa-chevron-right"></i></button>
  </nav>`;
}

function changeSalesHistoryPage(delta) {
  _histPage = Math.max(1, _histPage + delta);
  renderHistoryPage();
}
window.changeSalesHistoryPage = changeSalesHistoryPage;

// ── Tabular sale record renderer ────────────────────────────────────
function _histTable(sales) {
  const totals = _histSalesTotals(sales);
  const sorted = [...sales].sort((a, b) => {
    const qtyA = _saleQuantity(a),
      qtyB = _saleQuantity(b);
    const values =
      {
        date: [
          new Date(a.date || 0).getTime(),
          new Date(b.date || 0).getTime(),
        ],
        item: [
          (a.itemName || a.itemCode || "Item").toLowerCase(),
          (b.itemName || b.itemCode || "Item").toLowerCase(),
        ],
        unitCost: [_saleBuyPrice(a) ?? -1, _saleBuyPrice(b) ?? -1],
        cost: [(_saleBuyPrice(a) ?? 0) * qtyA, (_saleBuyPrice(b) ?? 0) * qtyB],
        revenue: [_saleUnitPrice(a) * qtyA, _saleUnitPrice(b) * qtyB],
        earning: [_saleProfit(a) ?? 0, _saleProfit(b) ?? 0],
      }[_histSort.key] || [];
    const result = values[0] < values[1] ? -1 : values[0] > values[1] ? 1 : 0;
    return result * _histSort.dir;
  });

  const totalPages = Math.max(1, Math.ceil(sorted.length / _HIST_PAGE_SIZE));
  _histTableRowCount = sorted.length;
  _histPage = Math.min(_histPage, totalPages);
  const pageStart = (_histPage - 1) * _HIST_PAGE_SIZE;
  const pagedSorted = sorted.slice(pageStart, pageStart + _HIST_PAGE_SIZE);

  const detailRows = pagedSorted
    .map((s, i) => {
      const qty = _saleQuantity(s);
      const unitCost = _saleBuyPrice(s);
      const hasCost = unitCost != null;
      const buy = unitCost * qty;
      const sell = _saleUnitPrice(s) * qty;
      const profitValue = _saleProfit(s);
      const hasProfit = profitValue != null;
      const profit = hasProfit ? profitValue : 0;
      const rawName =
        (s.itemName || s.itemCode || "Item") +
        (s.itemSize ? " · Sz " + s.itemSize : "") +
        (qty > 1 ? " ×" + qty : "");
      const click = s.id ? `onclick="openSaleDetail(${s.id})"` : "";
      const profCls = !hasProfit ? "" : profit >= 0 ? "hp-pos" : "hp-neg";
      const inInv = allItems.some(
        (item) =>
          (s.itemId && item.id === s.itemId) ||
          (s.itemCode && item.code === s.itemCode),
      );
      const invBadge = inInv
        ? '<span class="inv-circle inv-circle-found" title="In inventory">✓</span>'
        : '<span class="inv-circle inv-circle-missing" title="Not in inventory">✕</span>';
      // Row number: 1 = most recent (top), n = oldest (bottom)
      return (
        `<tr class="hist-clickable-row" ${click}>` +
        `<td class="hist-num">${pageStart + i + 1}</td>` +
        `<td>${escapeHtml(rawName)}</td>` +
        `<td>${hasCost ? _fmtNum(unitCost) : "N/A"}</td>` +
        `<td>${hasCost ? _fmtNum(buy) : "N/A"}</td>` +
        `<td>${_fmtNum(sell)}</td>` +
        `<td class="${profCls}">${hasProfit ? _fmtNum(profit) : "N/A"}</td>` +
        `<td class="hist-td-chevron">${invBadge}</td>` +
        `</tr>`
      );
    })
    .join("");

  return (
    `<div class="hist-table-wrap"><table class="hist-table hist-table-lined">` +
    `<thead>` +
    _histTotalsRow(totals) +
    `<tr>` +
    `<th class="hist-num">#</th>` +
    `<th>${_histSortButton("Item", "item")}</th>` +
    `<th>${_histSortButton("@", "unitCost", "Unit cost per item")}</th>` +
    `<th>${_histSortButton("Buy", "cost")}</th>` +
    `<th>${_histSortButton("Sale", "revenue")}</th>` +
    `<th>${_histSortButton("Profit", "earning")}</th>` +
    `<th></th>` +
    `</tr>` +
    `</thead>` +
    `<tbody>${detailRows}</tbody>` +
    `</table></div>${_histPagerMarkup(totalPages)}`
  );
}
window.renderHistoryPage = renderHistoryPage;

function expandHistDay(safeId) {
  const date = safeId.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
  focusHistoryDay(date);
}
window.expandHistDay = expandHistDay;

function focusHistoryDay(date) {
  if (!(window._histByDate || {})[date]) return;
  const previous = _histLastRenderedState || _captureHistoryState();
  if (previous.focusedDate !== date)
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  _histFocusedDate = date;
  _histScrollToRestore = null;
  renderHistoryPage();
}
window.focusHistoryDay = focusHistoryDay;

function historyBack() {
  const previous = _histNavigationStack.pop();
  if (!previous) {
    _histFocusedDate = null;
    renderHistoryPage();
    return;
  }
  const filter = document.getElementById("hist-period-filter");
  const customFrom = document.getElementById("hist-custom-from");
  const customTo = document.getElementById("hist-custom-to");
  if (filter) filter.value = previous.filter;
  if (customFrom) customFrom.value = previous.customFrom;
  if (customTo) customTo.value = previous.customTo;
  _histFocusedDate = previous.focusedDate;
  _histSort = { ...previous.sort };
  _histScrollToRestore = previous.scrollY;
  renderHistoryPage();
}
window.historyBack = historyBack;
window.returnToHistoryFilter = historyBack;

function showTodaySalesHistory() {
  _histNavigationStack = [];
  _histFocusedDate = null;
  const filter = document.getElementById("hist-period-filter");
  const customFrom = document.getElementById("hist-custom-from");
  const customTo = document.getElementById("hist-custom-to");
  if (filter) filter.value = "today";
  if (customFrom) customFrom.value = "";
  if (customTo) customTo.value = "";
  _histSort = { key: "date", dir: -1 };
  _histScrollToRestore = 0;
  renderHistoryPage();
}
window.showTodaySalesHistory = showTodaySalesHistory;

function changeSalesHistoryFilter(filterValue) {
  _histPage = 1;
  const previous = _histLastRenderedState || _captureHistoryState();
  if (previous.filter !== filterValue)
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  _histFocusedDate = null;
  const filter = document.getElementById("hist-period-filter");
  if (filter) filter.value = filterValue;
  _histScrollToRestore = 0;
  renderHistoryPage();
}
window.changeSalesHistoryFilter = changeSalesHistoryFilter;

function changeSalesCustomRange() {
  _histPage = 1;
  const previous = _histLastRenderedState || _captureHistoryState();
  const customFrom = document.getElementById("hist-custom-from")?.value || "";
  const customTo = document.getElementById("hist-custom-to")?.value || "";
  if (previous.customFrom !== customFrom || previous.customTo !== customTo)
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  _histFocusedDate = null;
  _histScrollToRestore = 0;
  renderHistoryPage();
}
window.changeSalesCustomRange = changeSalesCustomRange;

async function exportSalesReport() {
  // Export only the currently visible period + filters
  const filterVal =
    document.getElementById("hist-period-filter")?.value || "all";
  const today = todayDateStr();
  const historyRange = _historyFilterRange(
    filterVal,
    today,
    document.getElementById("hist-custom-from")?.value || "",
    document.getElementById("hist-custom-to")?.value || "",
  );
  const allSales = await _historySalesForRange(historyRange, today);
  const _histPay = window._histPayFilter || "all";
  const _histSearch = (document.getElementById("hist-item-search")?.value || "")
    .toLowerCase()
    .trim();

  const filtered = [...allSales]
    .filter((s) => {
      if (!_saleMatchesHistoryRange(s, historyRange, today)) return false;
      if (_histPay !== "all" && !_saleUsesPaymentMethod(s, _histPay))
        return false;
      if (
        _histSearch &&
        !(s.itemName || "").toLowerCase().includes(_histSearch) &&
        !(s.itemCode || "").toLowerCase().includes(_histSearch)
      )
        return false;
      return true;
    })
    .sort((a, b) => _historySaleDate(b).localeCompare(_historySaleDate(a)));

  const periodLabel = filterVal.replace("_", " ");
  const rows = [
    [
      "Date",
      "Item",
      "Code",
      "Qty",
      "Buy Price",
      "Revenue",
      "Profit",
      "Payment",
    ],
  ];
  filtered.forEach((s) =>
    rows.push([
      _historySaleDate(s),
      s.itemName || "",
      s.itemCode || "",
      _saleQuantity(s),
      _saleBuyPrice(s) ?? "",
      _saleUnitPrice(s) * _saleQuantity(s),
      _saleProfit(s) ?? "",
      _salePaymentLabel(s),
    ]),
  );
  const csv = rows
    .map((r) =>
      r
        .map((value) => {
          const text = String(value ?? "");
          const safeText =
            typeof value === "string" && /^[\t\r\n ]*[=+\-@]/.test(text)
              ? "'" + text
              : text;
          return '"' + safeText.replace(/"/g, '""') + '"';
        })
        .join(","),
    )
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: "sales-" + periodLabel + ".csv",
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  toast(filtered.length + " records exported", "ok");
}
window.exportSalesReport = exportSalesReport;

/** Payment method chip selector */
function histSetPay(method) {
  window._histPayFilter = method;
  document.querySelectorAll(".hist-pay-chip").forEach((b) => {
    b.classList.toggle("active", b.dataset.pay === method);
  });
  renderHistoryPage();
}
window.histSetPay = histSetPay;

function collapseHistDay() {
  historyBack();
}
window.collapseHistDay = collapseHistDay;

function toggleHistDay(safeId) {
  expandHistDay(safeId);
}
window.toggleHistDay = toggleHistDay;

// ══════════════════════════════════════════════════════════════════
// SALE DETAIL SHEET
// ══════════════════════════════════════════════════════════════════

async function openSaleDetail(saleId) {
  const sale = await dbGet("sales", saleId);
  if (!sale) {
    toast("Sale not found", "err");
    return;
  }
  const linkedItem =
    sale.itemId == null ? null : await dbGet("items", sale.itemId);

  document.getElementById("sds-id").value = saleId;

  // Populate view
  const qty = _saleQuantity(sale);
  const price = _saleUnitPrice(sale);
  const buy = _saleBuyPrice(sale);
  const profit = _saleProfit(sale);
  const hasProfit = profit != null;
  const dateStr = sale.date
    ? new Date(sale.date).toLocaleString("en-GB", {
        timeZone: "Africa/Nairobi",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : sale.businessDate || "—";

  document.getElementById("sds-name").textContent = sale.itemName || "—";
  document.getElementById("sds-code").textContent = sale.itemCode || "";
  document.getElementById("sds-qty").textContent = fmtN(qty);
  document.getElementById("sds-price").textContent = fmt(price);
  document.getElementById("sds-revenue").textContent = fmt(qty * price);
  const profEl = document.getElementById("sds-profit");
  profEl.textContent = hasProfit
    ? (profit >= 0 ? "+" : "") + fmt(profit)
    : "N/A - cost unknown";
  profEl.style.color = hasProfit
    ? profit >= 0
      ? "var(--green)"
      : "var(--red)"
    : "var(--muted)";
  document.getElementById("sds-date").textContent = dateStr;

  const pm = (
    sale.paymentMethod === "split"
      ? _salePaymentLabel(sale)
      : sale.paymentMethod || "cash"
  ).toUpperCase();
  const pmBadge = document.getElementById("sds-payment-badge");
  pmBadge.textContent = pm;
  pmBadge.className =
    "sds-item-badge sds-pm-" + (sale.paymentMethod || "cash").toLowerCase();

  // Pre-fill edit form
  document.getElementById("sds-edit-qty").value = qty;
  document.getElementById("sds-edit-price").value = price;
  const pmSel = document.getElementById("sds-edit-payment");
  if (pmSel) pmSel.value = sale.paymentMethod || "cash";

  const canMutate = canMutateSale(sale);
  const editButton = document.getElementById("sds-edit-btn");
  const deleteButton = document.getElementById("sds-delete-btn");
  const addButton = document.getElementById("sds-add-btn");
  if (editButton) {
    editButton.style.display = "flex";
    editButton.disabled = false;
    editButton.style.opacity = "1";
    editButton.style.cursor = "pointer";
    editButton.title = canMutate
      ? "Edit this sale"
      : "Editing is restricted until the business day is open and an authorized account is signed in";
  }
  if (deleteButton) {
    deleteButton.style.display = "flex";
    deleteButton.disabled = false;
    deleteButton.style.opacity = "1";
    deleteButton.style.cursor = "pointer";
    deleteButton.title = canMutate
      ? "Delete or void this sale"
      : "Deletion is restricted until the business day is open and an authorized account is signed in";
  }
  if (addButton) {
    addButton.style.display = "flex";
    addButton.disabled = false;
    addButton.title = linkedItem
      ? "This sale is already linked to inventory"
      : "Add this sale to inventory";
  }

  // Reset to view mode
  document.getElementById("sds-edit-form").style.display = "none";
  document.getElementById("sds-view").style.display = "block";
  document.getElementById("sds-actions").style.display = "flex";

  document.getElementById("sale-detail-sheet").classList.add("open");
}
window.openSaleDetail = openSaleDetail;

function closeSaleDetailSheet() {
  const sheet = document.getElementById("sale-detail-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeSaleDetailSheet = closeSaleDetailSheet;

function toggleSaleEditForm() {
  const saleId = Number(document.getElementById("sds-id")?.value);
  if (!currentUser || !["super", "user"].includes(currentUser.role)) {
    toast("Only authorized users can edit sales", "err");
    return;
  }
  if (!activeDay || activeDay.status !== "OPEN") {
    toast("Open the business day before editing a sale", "err");
    return;
  }
  if (!Number.isInteger(saleId) || saleId <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  const form = document.getElementById("sds-edit-form");
  const view = document.getElementById("sds-view");
  const acts = document.getElementById("sds-actions");
  const showing = form.style.display !== "none";
  form.style.display = showing ? "none" : "block";
  view.style.display = "block";
  // Hide action buttons while editing to reduce clutter
  if (!showing) acts.style.display = "none";
  else acts.style.display = "flex";
}
window.toggleSaleEditForm = toggleSaleEditForm;

function discardSaleEdit() {
  document.getElementById("sds-edit-form").style.display = "none";
  document.getElementById("sds-actions").style.display = "flex";
}
window.discardSaleEdit = discardSaleEdit;
function adjEditedSaleQty(delta) {
  const input = document.getElementById("sds-edit-qty");
  if (!input) return;
  const current = parseInt(input.value, 10) || 1;
  input.value = String(Math.max(1, Math.min(999999, current + delta)));
}
window.adjEditedSaleQty = adjEditedSaleQty;

async function saveSaleEdit() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  try {
    const sale = await dbGet("sales", id);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    const lockId = sale.itemId == null ? "unlinked:" + id : sale.itemId;
    await withSaleLock(lockId, () => _saveSaleEditUnlocked(id));
  } catch (error) {
    console.error("[saveSaleEdit]", error);
    toast("Sale update failed: " + (error.message || "Unknown error"), "err");
  }
}

async function _saveSaleEditUnlocked(id) {
  try {
    if (!currentUser || !["super", "user"].includes(currentUser.role)) {
      toast("You do not have permission to edit sales", "err");
      return;
    }
    if (!activeDay || activeDay.status !== "OPEN") {
      toast("Sales can only be edited while the business day is open", "err");
      return;
    }

    const qtyInput = document.getElementById("sds-edit-qty").value;
    const priceInput = document.getElementById("sds-edit-price").value;
    const qty = Number(qtyInput);
    const price = Number(priceInput);
    const pm = document.getElementById("sds-edit-payment").value || "cash";
    if (!Number.isInteger(id) || id <= 0) {
      toast("Sale record not found", "err");
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 999999) {
      toast("Quantity must be a whole number from 1 to 999,999", "err");
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      toast("Price must be greater than zero", "err");
      return;
    }
    if (!["cash", "mpesa", "till", "split", "credit"].includes(pm)) {
      toast("Invalid payment method", "err");
      return;
    }

    const sale = await dbGet("sales", id);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    const saleDate = sale.businessDate || sale.business_date;
    const activeDate = activeDay.businessDate || activeDay.business_date;
    if (saleDate && saleDate !== activeDate) {
      toast("Only sales from the open business day can be edited", "err");
      return;
    }

    const item = sale.itemId == null ? null : await dbGet("items", sale.itemId);
    const saleSize = sale.itemSize || sale.size;
    const size =
      item?.isShoe && saleSize
        ? (await getShoeSizes(item.code)).find(
            (record) => String(record.size) === String(saleSize),
          )
        : null;
    const buy =
      _saleBuyPrice(sale) ??
      _firstSalePrice(size?.buyPrice, item?.buyPrice, item?.buy);
    const minimumPrice =
      _firstSalePrice(size?.sellPriceMin, item?.sellPriceMin) || 0;
    let priceApproval = null;
    if (minimumPrice > 0 && price < minimumPrice) {
      priceApproval = await requestManagerApproval();
      if (!priceApproval) return;
    }
    if (buy != null && price <= buy) {
      toast("Price must be greater than the buy price", "err");
      return;
    }
    const revenue = qty * price;
    const profit = buy == null ? null : qty * (price - buy);
    const cost = buy == null ? null : qty * buy;
    if (
      !Number.isFinite(revenue) ||
      (cost != null && !Number.isFinite(cost)) ||
      (profit != null && !Number.isFinite(profit))
    ) {
      toast("Sale totals are too large to record", "err");
      return;
    }

    const oldQty = _saleQuantity(sale);
    if (!Number.isInteger(oldQty) || oldQty < 1 || oldQty > 999999) {
      toast(
        "The original sale quantity is invalid; it cannot be edited",
        "err",
      );
      return;
    }
    const stockDelta = oldQty - qty;
    if (stockDelta !== 0 && item?.isShoe && !size) {
      toast("The original shoe size could not be found", "err");
      return;
    }
    if (stockDelta < 0 && item && !item.isRecord) {
      const available = size
        ? await readableStockQty(size, size.id)
        : await readableStockQty(item);
      if (-stockDelta > available) {
        toast("Not enough stock for the increased sale quantity", "err");
        return;
      }
    }
    if (stockDelta !== 0 && item && !item.isRecord) {
      if (size) {
        size.qty = Math.max(0, Number(size.qty || 0) + stockDelta);
        size.qtyCache = Number(size.qty);
        size.updatedAt = new Date().toISOString();
        const allSizes = await getShoeSizes(item.code);
        item.qty = allSizes.reduce(
          (total, record) => total + Number(record.qty || 0),
          0,
        );
      } else {
        item.qty = Math.max(0, Number(item.qty || 0) + stockDelta);
      }
      item.qtyCache = Number(item.qty || 0);
      item.updatedAt = new Date().toISOString();
    }

    const monitorRows =
      sale.offStock && db.objectStoreNames.contains("wishlist")
        ? (await dbAll("wishlist"))
            .filter(
              (wish) =>
                wish.source === "sale-monitor" &&
                String(wish.saleId) === String(sale.id),
            )
            .map((wish) => ({
              ...wish,
              qty,
              estimatedCost: buy == null ? null : buy * qty,
              updatedAt: new Date().toISOString(),
            }))
        : [];

    sale.qty = qty;
    sale.buyPrice = buy;
    sale.actualPrice = price;
    sale.sellPrice =
      _firstSalePrice(
        sale.sellPrice,
        size?.sellPrice,
        item?.sellPrice,
        item?.sell,
        sale.priceUsed,
      ) ?? price;
    sale.overridden = price !== sale.sellPrice;
    if (pm === "split")
      _setSalePayment(
        sale,
        _rescalePaymentBreakdown(sale.paymentBreakdown, revenue),
      );
    else
      _setSalePayment(sale, [
        { method: pm, amount: Math.round(revenue * 100) / 100 },
      ]);
    if (priceApproval) {
      sale.minPriceOverride = true;
      sale.overrideApprovedBy = priceApproval.username;
      sale.overrideReason = priceApproval.reason;
    } else {
      delete sale.minPriceOverride;
      delete sale.overrideApprovedBy;
      delete sale.overrideReason;
    }
    sale.priceUsed = price;
    sale.revenue = revenue;
    sale.profit = profit;
    sale.updatedAt = new Date().toISOString();
    await persistSaleEditAtomically({
      item,
      shoeSize: size && item && !item.isRecord ? size : null,
      sale,
      delta: item?.isRecord ? 0 : stockDelta,
      actor: currentUser.username,
      monitorRows,
    });
    closeSaleDetailSheet();
    toast("Sale updated", "ok");
    await refreshSalesAfterSave();
  } catch (error) {
    console.error("[_saveSaleEditUnlocked]", error);
    toast("Sale update failed: " + (error.message || "Unknown error"), "err");
  }
}
window.saveSaleEdit = saveSaleEdit;

async function deleteSaleFromDetail() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  await voidSale(id);
}
window.deleteSaleFromDetail = deleteSaleFromDetail;

async function saleAddToInventoryFromDetail() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  const button = document.getElementById("sds-add-btn");
  if (button) button.disabled = true;
  try {
    const sale = await dbGet("sales", id);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    if (sale.itemId != null && (await dbGet("items", sale.itemId))) {
      toast("This sale is already linked to inventory", "");
      return;
    }
    const buy = _saleBuyPrice(sale);
    const matchType = types.find(
      (type) => type.name === sale.itemType && isCategoryActive(type),
    );
    const useType = matchType
      ? sale.itemType
      : types.find((type) => type.name === "General" && isCategoryActive(type))
        ? "General"
        : "";

    closeSaleDetailSheet();
    showPage("add");
    await new Promise((resolve) => setTimeout(resolve, 100));
    setAddFormType(useType, { skipTypeChange: false });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const el = (fieldId) => document.getElementById(fieldId);
    if (el("f-code")) el("f-code").value = sale.itemCode || "";
    if (el("f-name")) el("f-name").value = sale.itemName || "";
    if (el("f-qty")) el("f-qty").value = _saleQuantity(sale);
    if (el("f-buy")) el("f-buy").value = buy == null ? "" : buy;
    if (el("f-sell")) el("f-sell").value = _saleUnitPrice(sale) || "";
    updateProfitPreview();
    setItemMode(false);
    toast("Pre-filled from sale — save to link across system", "");
  } catch (error) {
    console.error("[saleAddToInventoryFromDetail]", error);
    try {
      showPage("history");
      await openSaleDetail(id);
    } catch (restoreError) {
      console.error(
        "[saleAddToInventoryFromDetail] could not restore detail",
        restoreError,
      );
    }
    toast(
      "Could not open the inventory form. Sale details are preserved; retry the action.",
      "err",
    );
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}
window.saleAddToInventoryFromDetail = saleAddToInventoryFromDetail;

async function openSellShoeModal(itemId, size) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  const sizes = await getShoeSizes(item.code);
  const sizeStocks = await Promise.all(
    sizes.map((record) => readableStockQty(record, record.id)),
  );
  const sizeIndex = sizes.findIndex(
    (record) => String(record.size) === String(size),
  );
  const sizeRec = sizeIndex >= 0 ? sizes[sizeIndex] : null;
  const availableQty = sizeRec ? sizeStocks[sizeIndex] : 0;
  if (!sizeRec || availableQty <= 0) {
    toast("Size " + size + " is out of stock", "err");
    return;
  }
  _isShoeSale = true;
  _sellShoeItem = item;
  _sellShoeSize = sizeRec;
  currentSellItemId = itemId;
  _populateSellShoeSizeOptions(item, sizes, sizeStocks);
  const shoeSizeSelect = document.getElementById("sm-shoe-size");
  if (shoeSizeSelect) shoeSizeSelect.value = String(sizeRec.size);
  const t = getTypeObj(item.type);
  const el = (id) => document.getElementById(id);
  if (el("sm-icon")) {
    el("sm-icon").textContent = t.emoji;
    el("sm-icon").style.background = t.color || "var(--surface2)";
  }
  if (el("sm-name"))
    el("sm-name").textContent = item.name + " (Size " + size + ")";
  if (el("sm-meta")) el("sm-meta").textContent = item.code + " - Size " + size;
  if (el("sm-stock")) el("sm-stock").textContent = availableQty;
  if (el("sm-sell"))
    el("sm-sell").textContent = fmt(sizeRec.sellPrice || item.sellPrice || 0);
  if (el("sm-cur")) el("sm-cur").textContent = currency;
  if (el("sm-qty")) {
    el("sm-qty").value = 0;
    el("sm-qty").min = 0;
    el("sm-qty").max = availableQty;
  }
  if (el("sm-actual")) el("sm-actual").value = "";
  _resetPaymentFields("sm");
  _toggleSmBuyField(sizeRec.buyPrice || item.buyPrice || 0);
  _showSellFormPage();
  updateSellModal();
}
window.openSellShoeModal = openSellShoeModal;

window.showSalesTab = showSalesTab;
window.openSellShoeModal = openSellShoeModal;
window.deleteSale = deleteSale;
