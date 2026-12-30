// The product lines of a purchase, quotation or transfer: find a product, then
// set how many and at what price.

import { escapeHtml, fmt, fmtN, money, jsArg } from "../core/format.js?build=39bb78c9011d";
import { toast } from "../ui/dom.js?build=39bb78c9011d";
import { loadProducts } from "./products.js?build=39bb78c9011d";

let editor = null;

/** options: { box, lines, price: "buy" | "sell" | null, priceLabel, trackedOnly, onChange } */
export async function startLineEditor(options) {
  editor = { lines: [], onChange() {}, ...options, products: await loadProducts() };
  if (editor.trackedOnly) editor.products = editor.products.filter((product) => !product.isRecord);
  editor.box.innerHTML = `<div class="line-search"><div class="search-wrap"><i class="fa-solid fa-magnifying-glass s-icon" aria-hidden="true"></i>
      <input class="search-input" type="search" id="line-search" placeholder="Search by name or scan a code" aria-label="Add a product" autocomplete="off" data-input="lineSearch(this.value)" data-keydown="lineSearchKey(event)" /></div>
      <div class="line-results" id="line-results" hidden></div></div><div id="line-list"></div>`;
  drawLines();
}

export function setEditorLines(lines) {
  editor.lines = lines;
  drawLines();
}

/** Tell the form around the lines that they changed. */
function linesChanged() {
  editor.onChange(editor.lines);
  editor.box.dispatchEvent(new CustomEvent("lines-changed", { bubbles: true }));
}

export const editedLines = () => editor.lines;
export const linesTotal = (lines) => money(lines.reduce((sum, line) => sum + money(line.qty * (line.price || 0)), 0));

function matches(text) {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.length
    ? editor.products.filter((product) => words.every((word) => (product.name + " " + product.code).toLowerCase().includes(word))).slice(0, 8)
    : [];
}

function lineSearch(text) {
  const results = document.getElementById("line-results");
  const found = matches(text);
  results.hidden = !text.trim();
  results.innerHTML = found.length
    ? found
        .map(
          (product) => `<button type="button" class="list-row" data-click="addEditorLine(${jsArg(product.id)})"><span class="list-main"><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.code)}${product.qty == null ? "" : " · " + fmtN(product.qty) + " in stock"}</small></span>${editor.price ? `<span class="list-amount">${fmt(product[editor.price])}</span>` : ""}</button>`,
        )
        .join("")
    : '<div class="empty-state"><span>No product matches. Add it to the stock list first.</span></div>';
}

function lineSearchKey(event) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  const text = event.target.value.trim().toLowerCase();
  const found = matches(text);
  const exact = found.filter((product) => product.code.toLowerCase() === text);
  const chosen = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : null;
  if (chosen) addEditorLine(chosen.id);
}

function addEditorLine(id) {
  const product = editor.products.find((entry) => entry.id === id);
  if (!product) return;
  const same = editor.lines.find((line) => line.itemFbId === product.itemFbId && line.sizeFbId === product.sizeFbId);
  if (same) same.qty += 1;
  else
    editor.lines.push({
      itemFbId: product.itemFbId,
      sizeFbId: product.sizeFbId,
      name: product.name,
      code: product.code,
      qty: 1,
      price: editor.price ? product[editor.price] : product.buy,
    });
  const input = document.getElementById("line-search");
  input.value = "";
  document.getElementById("line-results").hidden = true;
  input.focus();
  drawLines();
}

function drawLines() {
  const list = document.getElementById("line-list");
  list.innerHTML = editor.lines.length
    ? editor.lines
        .map(
          (line, i) => `<div class="edit-line"><div class="edit-line-name"><strong>${escapeHtml(line.name)}</strong><small>${escapeHtml(line.code || "")}</small></div>
          <label>Quantity<input type="number" min="1" step="1" inputmode="numeric" value="${line.qty}" data-input="changeEditorLine(${i}, 'qty', this)" /></label>
          ${editor.price ? `<label>${escapeHtml(editor.priceLabel || "Price each")}<input type="number" min="0" step="0.01" inputmode="decimal" value="${line.price}" data-input="changeEditorLine(${i}, 'price', this)" /></label><strong class="edit-line-total" data-line-total="${i}">${fmt(line.qty * line.price)}</strong>` : ""}
          <button type="button" class="icon-btn" data-click="removeEditorLine(${i})" aria-label="Remove ${escapeHtml(line.name)}"><i class="fa-solid fa-trash" aria-hidden="true"></i></button></div>`,
        )
        .join("")
    : '<div class="empty-state"><i class="fa-solid fa-box-open" aria-hidden="true"></i><strong>No products added</strong><span>Search above to add the first one.</span></div>';
  linesChanged();
}

function changeEditorLine(i, field, input) {
  const line = editor.lines[i];
  line[field] = Number(input.value);
  const total = document.querySelector(`[data-line-total="${i}"]`);
  if (total) total.textContent = fmt(line.qty * line.price);
  linesChanged();
}

/** The lines, or an error message when one of them cannot be saved. */
export function checkedLines() {
  if (!editor.lines.length) throw new Error("Add at least one product");
  for (const line of editor.lines) {
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 999999)
      throw new Error(line.name + ": enter a whole quantity");
    if (editor.price && !(line.price >= 0 && line.price < 1e8)) throw new Error(line.name + ": enter a price");
  }
  return editor.lines.map((line) => ({ ...line, price: money(line.price) }));
}

Object.assign(window, {
  lineSearch,
  lineSearchKey,
  addEditorLine,
  changeEditorLine,
  removeEditorLine(i) {
    const [line] = editor.lines.splice(i, 1);
    drawLines();
    toast(line.name + " removed", "");
  },
});
