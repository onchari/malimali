// Moves stock between this shop and other stores. Each transfer changes this
// shop's quantities; what the other stores hold is worked out from transfers.

import { escapeHtml, money, todayDateStr } from "../core/format.js?build=d9bfc86dade7";
import { STOCK_STORES, commit } from "../db/commit.js?build=d9bfc86dade7";
import { toast } from "../ui/dom.js?build=d9bfc86dade7";
import { once } from "../ui/once.js?build=d9bfc86dade7";
import { refreshUI } from "../ui/refresh.js?build=d9bfc86dade7";
import { renderDataTable } from "../ui/data-table.js?build=d9bfc86dade7";
import { requirePermission } from "../auth/access.js?build=d9bfc86dade7";
import { saveAverageCost, stockActor } from "../inventory/stock-transactions.js?build=d9bfc86dade7";
import { businessDetails } from "../settings/business.js?build=d9bfc86dade7";
import { RECORD_STORE, listRecords, newRecordId, newReference, putRecord } from "./store.js?build=d9bfc86dade7";
import { clearDraft } from "./drafts.js?build=d9bfc86dade7";
import { checkedLines, startLineEditor } from "./line-editor.js?build=d9bfc86dade7";
import { findProduct, loadProducts } from "./products.js?build=d9bfc86dade7";
import { openModule } from "./pages.js?build=d9bfc86dade7";

const HERE = "";
const lineKey = (line) => line.itemFbId + "|" + (line.sizeFbId || "");

/** store ID -> { pieces, value, lines: Map(lineKey -> { ...line, qty }) } */
export async function storeHoldings() {
  const stores = new Map();
  const move = (store, line, sign) => {
    if (store === HERE) return;
    if (!stores.has(store)) stores.set(store, { pieces: 0, value: 0, lines: new Map() });
    const held = stores.get(store);
    const known = held.lines.get(lineKey(line)) || { ...line, qty: 0, value: 0 };
    known.qty += sign * line.qty;
    const value = line.value ?? line.qty * line.unitCost;
    known.value = money(known.value + sign * value);
    held.lines.set(lineKey(line), known);
    held.pieces += sign * line.qty;
    held.value = money(held.value + sign * value);
  };
  for (const transfer of await listRecords("transfer"))
    for (const line of transfer.lines) {
      move(transfer.from, line, -1);
      move(transfer.to, line, 1);
    }
  return stores;
}

/** Buying cost of everything held at other stores. It still belongs to the business. */
export const stockElsewhere = async () =>
  money([...(await storeHoldings()).values()].reduce((sum, store) => sum + store.value, 0));

async function storeNames() {
  return new Map([[HERE, businessDetails().name + " (this shop)"], ...(await listRecords("store")).map((store) => [store.id, store.name])]);
}

export async function renderTransfers(box) {
  const names = await storeNames();
  renderDataTable(box, "transfer", {
    title: "Transfers",
    rows: await listRecords("transfer"),
    date: (row) => row.date,
    sort: { key: "date", dir: -1 },
    columns: [
      { key: "date", label: "Date", type: "date", value: (row) => row.date },
      { key: "ref", label: "Reference", value: (row) => row.ref, html: (row) => `<strong>${escapeHtml(row.ref)}</strong>` },
      { key: "from", label: "From", value: (row) => names.get(row.from) || "Deleted store" },
      { key: "to", label: "To", value: (row) => names.get(row.to) || "Deleted store" },
      { key: "products", label: "Products", value: (row) => row.lines.map((line) => line.name + " x " + line.qty).join(", ") },
      { key: "pieces", label: "Pieces", type: "number", total: true, value: (row) => row.lines.reduce((sum, line) => sum + line.qty, 0) },
      { key: "value", label: "Stock cost", type: "money", total: true, value: (row) => money(row.lines.reduce((sum, line) => sum + (line.value ?? line.qty * line.unitCost), 0)) },
      { key: "by", label: "By", value: (row) => row.createdBy },
    ],
    empty: { icon: "right-left", title: "No transfers yet", note: "Add your other stores first, then move stock between them." },
  });
}

export async function renderTransferForm(box) {
  const names = [...(await storeNames())];
  if (names.length < 2) {
    box.innerHTML = '<div class="card empty-state"><i class="fa-solid fa-store" aria-hidden="true"></i><strong>Add a store first</strong><span>You need somewhere to move the stock to.</span><button type="button" class="btn btn-filled" data-click="openModule(\'stores\')">Open Stores</button></div>';
    return;
  }
  const options = (chosen) => names.map(([id, name], i) => `<option value="${escapeHtml(id)}"${i === chosen ? " selected" : ""}>${escapeHtml(name)}</option>`).join("");
  box.innerHTML = `<section class="card form-grid"><div class="form-field"><label class="form-label" for="tr-from">From</label><select id="tr-from">${options(0)}</select></div>
      <div class="form-field"><label class="form-label" for="tr-to">To</label><select id="tr-to">${options(1)}</select></div></section>
    <section class="card"><h2 class="card-title">Products</h2><div id="tr-lines"></div></section>
    <section class="card form-grid"><div class="form-field is-wide"><label class="form-label" for="tr-note">Notes</label><input id="tr-note" maxlength="200" /></div>
      <div class="form-actions is-wide"><button type="button" class="btn btn-filled" data-click="saveTransfer()">Move stock</button></div></section>`;
  await startLineEditor({ box: document.getElementById("tr-lines"), trackedOnly: true });
}

const saveTransfer = once(async function () {
  if (!requirePermission("editStock")) return;
  try {
    const from = document.getElementById("tr-from").value;
    const to = document.getElementById("tr-to").value;
    if (from === to) throw new Error("Choose two different stores");
    const products = await loadProducts();
    const held = (await storeHoldings()).get(from);
    const lines = checkedLines().map((line) => {
      const product = findProduct(products, line);
      if (!product) throw new Error(line.name + " is not in the stock list any more");
      let unitCost = product.buy;
      if (from !== HERE) {
        const there = held?.lines.get(lineKey(line));
        if (line.qty > (there?.qty || 0)) throw new Error(line.name + ": that store has only " + (there?.qty || 0));
        unitCost = there.value / there.qty;
      }
      // The last pieces to leave a store take what is left of its value.
      const all = from !== HERE && line.qty === held.lines.get(lineKey(line)).qty;
      const value = all ? held.lines.get(lineKey(line)).value : money(line.qty * unitCost);
      return { itemFbId: line.itemFbId, sizeFbId: line.sizeFbId || null, name: line.name, code: line.code, qty: line.qty, unitCost, value, product };
    });
    const record = {
      id: newRecordId("transfer"),
      ref: newReference("TR"),
      date: todayDateStr(),
      from,
      to,
      note: document.getElementById("tr-note").value.trim(),
    };
    await commit([...STOCK_STORES, RECORD_STORE], async (t) => {
      const sign = from === HERE ? -1 : to === HERE ? 1 : 0;
      for (const line of sign ? lines : []) {
        const item = await t.get("items", line.product.itemId);
        const size = line.product.sizeId == null ? null : await t.get("shoe_sizes", line.product.sizeId);
        try {
          const { moved, now } = await t.stock({
            item,
            size,
            delta: sign * line.qty,
            reason: "transfer",
            refId: record.id,
            actor: stockActor(),
            ...(sign > 0 && { worth: { value: line.value, noCost: line.value ? 0 : line.qty } }),
          });
          // What leaves here is exactly what arrives there.
          if (sign < 0) line.value = moved.value;
          else await saveAverageCost(t, item, size, now);
        } catch (error) {
          throw new Error(line.name + ": " + error.message, { cause: error });
        }
      }
      await putRecord(t, { ...record, lines: lines.map(({ product: _product, ...line }) => line) });
    });
    clearDraft();
    toast("Transfer " + record.ref + " saved", "ok");
    await refreshUI();
    await openModule("transfers");
  } catch (error) {
    toast(error.message, "err");
  }
});
window.saveTransfer = saveTransfer;

/** What one store holds now, shown under its details. */
export async function renderStoreStock(box) {
  const names = await storeNames();
  const rows = [];
  for (const [store, held] of await storeHoldings())
    for (const [key, line] of held.lines)
      if (line.qty) rows.push({ id: store + key, store: names.get(store) || "Deleted store", name: line.name, code: line.code, qty: line.qty, value: line.value });
  renderDataTable(box, "store_stock", {
    title: "Stock at other stores",
    rows,
    sort: { key: "store", dir: 1 },
    columns: [
      { key: "store", label: "Store", value: (row) => row.store },
      { key: "name", label: "Product", value: (row) => row.name, html: (row) => `<strong>${escapeHtml(row.name)}</strong>` },
      { key: "code", label: "Code", value: (row) => row.code },
      { key: "qty", label: "Pieces", type: "number", total: true, value: (row) => row.qty },
      { key: "value", label: "Stock cost", type: "money", total: true, value: (row) => row.value },
    ],
    filters: [{ key: "store", label: "Store", value: (row) => row.store }],
    empty: { icon: "store", title: "No stock at other stores", note: "Transfers from this shop show here." },
  });
}
