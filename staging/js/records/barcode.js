// Draws Code 128 barcodes and prints label sheets.

import { escapeHtml, fmt } from "../core/format.js?build=8a9d7e993974";
import { toast } from "../ui/dom.js?build=8a9d7e993974";
import { printDocument } from "../ui/print.js?build=8a9d7e993974";
import { businessDetails } from "../settings/business.js?build=8a9d7e993974";
import { editedLines, startLineEditor } from "./line-editor.js?build=8a9d7e993974";
import { findProduct, loadProducts } from "./products.js?build=8a9d7e993974";

// Bar and space widths of the 107 Code 128 symbols, from the ISO/IEC 15417 table.
const CODE128 =
  "212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232233111".slice(0, 106 * 6) + "2";
const symbolWidths = (value) => (value === 106 ? "2331112" : CODE128.slice(value * 6, value * 6 + 6));

/** An SVG barcode of letters, digits and dashes. */
export function barcodeSvg(text) {
  const values = [104, ...[...text].map((letter) => letter.charCodeAt(0) - 32)];
  if (values.some((value) => value < 0 || value > 105)) return "";
  const check = values.reduce((sum, value, i) => sum + value * Math.max(1, i), 0) % 103;
  let x = 10;
  let bars = "";
  for (const value of [...values, check, 106])
    [...symbolWidths(value)].forEach((width, i) => {
      if (i % 2 === 0) bars += `<rect x="${x}" width="${width}" height="50"/>`;
      x += Number(width);
    });
  return `<svg viewBox="0 0 ${x + 10} 50" preserveAspectRatio="none" class="barcode" role="img" aria-label="Barcode ${escapeHtml(text)}">${bars}</svg>`;
}

export async function renderLabels(box) {
  box.innerHTML = `<section class="card"><h2 class="card-title">Products to label</h2><p class="page-desc">Quantity is how many labels to print. A code scanner reads the item code on the label.</p><div id="lb-lines"></div></section>
    <section class="card form-grid"><div class="form-field"><label class="form-label" for="lb-size">Label size</label><select id="lb-size"><option value="38">38 mm wide</option><option value="50" selected>50 mm wide</option><option value="70">70 mm wide</option></select></div>
      <label class="form-field is-check"><input type="checkbox" id="lb-price" checked /> <span>Show the selling price</span></label>
      <label class="form-field is-check"><input type="checkbox" id="lb-shop" checked /> <span>Show the shop name</span></label>
      <div class="form-actions is-wide"><button type="button" class="btn btn-filled" data-click="printLabels()">Print labels</button></div></section>`;
  await startLineEditor({ box: document.getElementById("lb-lines") });
}

const MOST_LABELS = 500;

window.printLabels = async function () {
  const products = await loadProducts();
  const width = document.getElementById("lb-size").value;
  const shop = document.getElementById("lb-shop").checked ? businessDetails().name : "";
  const price = document.getElementById("lb-price").checked;
  const labels = [];
  for (const line of editedLines()) {
    const product = findProduct(products, line);
    const code = String(line.code || "").toUpperCase();
    if (!code || !barcodeSvg(code)) return toast(line.name + " has no code to print", "err");
    const label = `<div class="label" style="width:${width}mm">${shop ? `<small>${escapeHtml(shop)}</small>` : ""}<strong>${escapeHtml(line.name)}</strong>${barcodeSvg(code)}<span>${escapeHtml(code)}</span>${price && product?.sell ? `<b>${fmt(product.sell)}</b>` : ""}</div>`;
    if (!(Number.isInteger(line.qty) && line.qty >= 1)) return toast(line.name + ": enter how many labels", "err");
    if (line.qty > MOST_LABELS) return toast("Print at most " + MOST_LABELS + " labels of one product at a time", "err");
    for (let i = 0; i < line.qty; i++) labels.push(label);
  }
  if (!labels.length) return toast("Add at least one product", "err");
  printDocument(`<div class="label-sheet">${labels.join("")}</div>`, { heading: false });
};
