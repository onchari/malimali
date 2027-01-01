// Adds many products at once from a CSV spreadsheet, after showing what each
// row will do.

import { isRealDate } from "../sales/history-range.js";
import { escapeHtml, fmt, fmtN, money, sanitiseCode } from "../core/format.js";
import { downloadCsv, parseCsv } from "../core/csv.js";
import { toast } from "../ui/dom.js";
import { once } from "../ui/once.js";
import { refreshUI } from "../ui/refresh.js";
import { requirePermission } from "../auth/access.js";
import { activeItems, types } from "../inventory/catalog-state.js";
import { isCategoryActive, isFootwearType } from "../inventory/category-tree.js";
import { agreeToImport } from "../inventory/stock-questions.js";
import { takeBusinessFundAllocations } from "../finance/ask-money.js";
import { STOCK_SOURCES, createItem } from "../inventory/stock-transactions.js";
import { getActiveUnits } from "../settings/units.js";

const COLUMNS = ["Code", "Name", "Category", "Brand", "Unit", "Quantity", "Buying price", "Selling price", "Minimum quantity", "Expiry date", "Notes"];
const MAX_ROWS = 2000;
let importRows = [];

export function renderImport(box) {
  importRows = [];
  box.innerHTML = `<section class="card"><h2 class="card-title">1. Fill in the sheet</h2><p class="page-desc">Code, name, category and buying price are needed. Leave the rest empty if you do not know it. Add footwear on the Add item page, because each size is counted on its own.</p>
      <button type="button" class="btn" data-click="downloadImportSample()"><i class="fa-solid fa-download" aria-hidden="true"></i> Download the empty sheet</button></section>
    <section class="card"><h2 class="card-title">2. Choose the file</h2><p class="page-desc">In Excel or Google Sheets, save it as CSV first.</p><input type="file" id="import-file" accept=".csv,text/csv" aria-label="CSV file" data-change="readImportFile(this)" /></section>
    <div id="import-preview"></div>`;
}

/** 1,250.50 and 1.250,50 and 1250.5 are the same amount. null when empty. */
export function amountIn(text) {
  let digits = String(text).replace(/kes|ksh|\/=|\s/gi, "");
  if (digits === "") return null;
  const comma = digits.lastIndexOf(",");
  const dot = digits.lastIndexOf(".");
  const commaIsDecimal = comma > dot ? dot >= 0 || !/^-?\d{1,3}(,\d{3})+$/.test(digits) : false;
  if (commaIsDecimal) digits = digits.replaceAll(".", "").replace(",", ".");
  else digits = digits.replaceAll(",", "");
  if (digits.split(".").length > 2) digits = digits.replaceAll(".", "");
  return Number(digits);
}

const wordsOf = (text) => String(text).toLowerCase().replace(/[^a-z]/g, "");
const HEADINGS = { code: ["code", "itemcode", "sku", "skucode"], name: ["name", "productname", "item"], category: ["category", "type"], brand: ["brand"], unit: ["unit", "productunit"], qty: ["quantity", "qty"], buy: ["buyingprice", "buyprice", "productcost", "cost"], sell: ["sellingprice", "sellprice", "productprice", "price"], min: ["minimumquantity", "minimumqty", "minqty"], expiry: ["expirydate", "expiry"], notes: ["notes", "description"] };

async function readImportFile(input) {
  const file = input.files[0];
  const preview = document.getElementById("import-preview");
  if (!file) return;
  try {
    if (file.size > 5e6) throw new Error("This file is too large. Split it into smaller ones");
    const [head, ...rows] = parseCsv(await file.text());
    if (!head) throw new Error("The file is empty");
    if (rows.length > MAX_ROWS) throw new Error("Import up to " + fmtN(MAX_ROWS) + " products at a time");
    const at = {};
    for (const [field, names] of Object.entries(HEADINGS)) at[field] = head.findIndex((cell) => names.includes(wordsOf(cell)));
    const missing = ["code", "name", "category", "buy"].filter((field) => at[field] < 0);
    if (missing.length) throw new Error("The first row must have the headings from the empty sheet: Code, Name, Category and Buying price");
    const taken = new Set((await activeItems()).map((item) => String(item.code || "").toUpperCase()));
    importRows = rows.map((row) => checkImportRow((field) => (at[field] < 0 ? "" : String(row[at[field]] ?? "").trim()), taken));
    drawImportPreview(preview);
  } catch (error) {
    importRows = [];
    preview.innerHTML = `<div class="error-state" role="alert"><strong>This file could not be read</strong><span>${escapeHtml(error.message)}</span></div>`;
  }
}

function checkImportRow(cell, taken) {
  const number = (field) => amountIn(cell(field));
  const category = types.find((type) => type.name.toLowerCase() === cell("category").toLowerCase() && isCategoryActive(type));
  const units = getActiveUnits();
  const row = {
    code: sanitiseCode(cell("code")),
    name: cell("name").replace(/\s+/g, " "),
    type: category?.name || cell("category"),
    brand: cell("brand"),
    unit: units.find((unit) => [unit.abbr, unit.name].some((name) => name.toLowerCase() === cell("unit").toLowerCase()))?.abbr || units[0]?.abbr || "Pcs",
    qty: number("qty") ?? 0,
    buyPrice: number("buy"),
    sellPrice: number("sell") ?? 0,
    minQty: number("min"),
    expiryDate: importDate(cell("expiry")),
    notes: cell("notes").slice(0, 300),
  };
  row.problem =
    (!row.code && "No code") ||
    (taken.has(row.code) && "This code is already used") ||
    (!row.name && "No name") ||
    (!category && "No category called " + (cell("category") || "(empty)")) ||
    (isFootwearType(row.type) && "Add footwear on the Add item page") ||
    (!(Number.isInteger(row.qty) && row.qty >= 0 && row.qty <= 999999) && "Quantity must be a whole number") ||
    (!(row.buyPrice > 0) && "No buying price") ||
    (!(row.sellPrice >= 0) && "Selling price is not a number") ||
    (row.sellPrice > 0 && row.sellPrice <= row.buyPrice && "Selling price is not above the buying price") ||
    (row.minQty != null && !(Number.isInteger(row.minQty) && row.minQty >= 0) && "Minimum quantity must be a whole number") ||
    (row.expiryDate === null && "Write the expiry date as 2027-03-31") ||
    "";
  if (row.code) taken.add(row.code);
  return row;
}

/** "" when empty, null when it cannot be read. */
function importDate(text) {
  if (!text) return "";
  const day = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const iso = day ? `${day[3]}-${day[2].padStart(2, "0")}-${day[1].padStart(2, "0")}` : text;
  return isRealDate(iso) ? iso : null;
}

function drawImportPreview(preview) {
  const good = importRows.filter((row) => !row.problem);
  const value = money(good.reduce((sum, row) => sum + row.qty * row.buyPrice, 0));
  const sources = Object.entries(STOCK_SOURCES).map(([key, label]) => `<option value="${key}"${key === "owned" ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
  preview.innerHTML = `<section class="card"><h2 class="card-title">3. Check and import</h2>
    <p>${fmtN(good.length)} ready, worth ${fmt(value)} at buying price.${importRows.length > good.length ? ` <strong class="is-owed">${fmtN(importRows.length - good.length)} will be skipped.</strong>` : ""}</p>
    <div class="table-scroll import-table"><table class="data-table"><thead><tr><th>Code</th><th>Name</th><th>Category</th><th class="num">Quantity</th><th class="num">Buying</th><th class="num">Selling</th><th>Result</th></tr></thead><tbody>${importRows
      .slice(0, 200)
      .map((row) => `<tr><td data-label="Code">${escapeHtml(row.code)}</td><td data-label="Name"><strong>${escapeHtml(row.name)}</strong></td><td data-label="Category">${escapeHtml(row.type)}</td><td class="num" data-label="Quantity">${escapeHtml(String(row.qty))}</td><td class="num" data-label="Buying">${escapeHtml(String(row.buyPrice ?? ""))}</td><td class="num" data-label="Selling">${escapeHtml(String(row.sellPrice))}</td><td data-label="Result"><span class="badge badge-${row.problem ? "error" : "success"}">${escapeHtml(row.problem || "Ready")}</span></td></tr>`)
      .join("")}</tbody></table></div>${importRows.length > 200 ? `<p class="page-desc">Showing the first 200 of ${fmtN(importRows.length)}.</p>` : ""}
    <div class="form-grid"><div class="form-field"><label class="form-label" for="import-source">This stock was</label><select id="import-source">${sources}</select><small class="add-hint">Bought stock takes its cost off your available funds.</small></div>
      <div class="form-actions is-wide"><button type="button" class="btn btn-filled" data-click="importProducts()"${good.length ? "" : " disabled"}>Import ${fmtN(good.length)} products</button></div></div></section>`;
}

const importProducts = once(async function () {
  if (!requirePermission("editStock")) return;
  const source = document.getElementById("import-source").value;
  const good = importRows.filter((row) => !row.problem);
  const agreed = await agreeToImport(source, money(good.reduce((sum, row) => sum + row.qty * row.buyPrice, 0)));
  if (!agreed) return;
  const shared = { ...agreed };
  const hasFunding = !!shared.funding;
  let remainingAllocations = shared.funding?.allocations || [];
  const fundingFor = (amount) => {
    if (!hasFunding) return undefined;
    const split = takeBusinessFundAllocations(remainingAllocations, amount);
    remainingAllocations = split.remaining;
    return {
      ...shared.funding,
      amount,
      allocations: split.allocations,
      shortfall: split.shortfall,
      maxShortfall: split.shortfall,
    };
  };
  let done = 0;
  const failed = [];
  for (const { problem: _problem, qty, ...row } of good) {
    const funding = fundingFor(money(qty * row.buyPrice));
    try {
      await createItem(
        { ...row, minQty: row.minQty ?? undefined, expiryDate: row.expiryDate || undefined, brand: row.brand || undefined, variant: "", profit: money(row.sellPrice - row.buyPrice), isRecord: false, createdAt: new Date().toISOString() },
        { qty, source, unitBuy: row.buyPrice, label: "Imported stock", ...shared, funding },
      );
      done += 1;
    } catch (error) {
      failed.push(row.code + ": " + error.message);
    }
  }
  importRows = [];
  await refreshUI();
  document.getElementById("import-preview").innerHTML = `<div class="card empty-state"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><strong>${fmtN(done)} products imported</strong><span>${escapeHtml(failed.length ? "Not imported: " + failed.join("; ") : "They are in your stock list.")}</span></div>`;
  toast(done + " products imported", failed.length ? "err" : "ok");
});

Object.assign(window, {
  readImportFile,
  importProducts,
  downloadImportSample: () => downloadCsv("products-to-import.csv", [COLUMNS]),
});
