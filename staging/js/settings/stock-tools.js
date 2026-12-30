// Stock check and repair, and the list of archived items.

import { askYesNo } from "../ui/ask.js?build=f2f2b6aaa7da";
import { _hlcCompare } from "../db/sync-clock.js?build=f2f2b6aaa7da";
import { escapeHtml, fmtN } from "../core/format.js?build=f2f2b6aaa7da";
import { dbAll } from "../db/store.js?build=f2f2b6aaa7da";
import { STOCK_STORES, commit } from "../db/commit.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { once } from "../ui/once.js?build=f2f2b6aaa7da";
import { activeItems, setAllItems } from "../inventory/catalog-state.js?build=f2f2b6aaa7da";
import { sizesOfItem, _moveStamp } from "../inventory/stock-ledger.js?build=f2f2b6aaa7da";
import { setArchived } from "../inventory/item-detail.js?build=f2f2b6aaa7da";
import { renderList } from "../inventory/stock-list.js?build=f2f2b6aaa7da";
import { renderDashboard } from "../reports/dashboard.js?build=f2f2b6aaa7da";
import { currentUser } from "../auth/session.js?build=f2f2b6aaa7da";
import { requirePermission } from "../auth/access.js?build=f2f2b6aaa7da";

/** Every tracked item and size, with why its number may be wrong. */
async function stockRows() {
  const [items, sizes, moves] = [await activeItems(), await dbAll("shoe_sizes"), await dbAll("stock_moves")];
  const byTarget = new Map();
  for (const move of moves) {
    const key = move.itemId + "|" + (move.sizeId ?? "");
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key).push(move);
  }
  /** What the movements before the upgrade add up to. */
  const oldHistory = (target, key) => {
    const old = (byTarget.get(key) || []).filter(
      (move) => _hlcCompare(_moveStamp(move), target.stockBase.at) <= 0,
    );
    return old.length ? old.reduce((sum, move) => sum + Number(move.delta || 0), 0) : null;
  };
  const rows = [];
  for (const item of items) {
    if (item.isRecord) continue;
    for (const size of item.isShoe ? sizesOfItem(item, sizes) : [null]) {
      const target = size || item;
      const reasons = [];
      if (item.needsCount) reasons.push("added on two phones");
      if (Number(target.qty) < 0) reasons.push("more was sold than recorded");
      // The old version could show one number and store another.
      if (target.stockBase?.legacy) {
        const history = oldHistory(target, item.id + "|" + (size ? size.id : ""));
        if (history != null && history !== Number(target.stockBase.qty))
          reasons.push("history says " + fmtN(history));
      }
      rows.push({
        itemId: item.id,
        sizeId: size?.id ?? null,
        name: (item.name || item.code) + (size ? " · size " + size.size : ""),
        code: item.code || "",
        qty: Number(target.qty) || 0,
        reasons,
      });
    }
  }
  return rows.sort((a, b) => b.reasons.length - a.reasons.length || a.name.localeCompare(b.name));
}

async function openStockCheck() {
  if (!requirePermission("editStock")) return;
  const rows = await stockRows();
  const doubtful = rows.filter((row) => row.reasons.length).length;
  document.getElementById("stock-check-summary").textContent =
    doubtful +
    " of " +
    rows.length +
    " need a count. Type what is really on the shelf; leave the rest blank.";
  document.getElementById("stock-check-list").innerHTML = rows
    .map(
      (row) => `<label class="stock-check-row${row.reasons.length ? " needs-count" : ""}">
        <span><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.code)}${row.reasons.length ? " · " + escapeHtml(row.reasons.join(", ")) : ""}</small></span>
        <span class="stock-check-now">${fmtN(row.qty)}</span>
        <input class="add-input" type="number" min="0" max="999999" step="1" inputmode="numeric" placeholder="Count"
          data-item="${row.itemId}" data-size="${row.sizeId ?? ""}" data-was="${row.qty}" data-name="${escapeHtml(row.name)}" aria-label="Counted ${escapeHtml(row.name)}" />
      </label>`,
    )
    .join("");
  document.getElementById("stock-check-sheet").classList.add("open");
}
window.openStockCheck = openStockCheck;
window.closeStockCheck = () => document.getElementById("stock-check-sheet").classList.remove("open");

window.saveStockCheck = once(async function () {
  if (!requirePermission("editStock")) return;
  const counts = [...document.querySelectorAll("#stock-check-list input")].filter((input) => input.value !== "");
  if (!counts.length) return toast("Type at least one count", "");
  const wrong = counts.find((input) => !/^\d{1,6}$/.test(input.value));
  if (wrong) {
    wrong.focus();
    return toast("Counts must be whole numbers", "err");
  }
  const changes = counts.filter((input) => Number(input.value) !== Number(input.dataset.was));
  const report = changes
    .slice(0, 15)
    .map((input) => input.dataset.name + ": " + input.dataset.was + " → " + input.value)
    .join("\n");
  if (
    !(await askYesNo(
      counts.length + " counted, " + changes.length + " will change." +
        (report ? "\n\n" + report : "") +
        (changes.length > 15 ? "\n...and " + (changes.length - 15) + " more" : "") +
        "\n\nSave these counts?",
    ))
  )
    return;
  try {
    await commit(STOCK_STORES, async (t) => {
      for (const input of counts) {
        const item = await t.get("items", Number(input.dataset.item));
        const size = input.dataset.size ? await t.get("shoe_sizes", Number(input.dataset.size)) : null;
        delete item.needsCount;
        await t.count({ item, size, qty: Number(input.value), actor: currentUser.username });
      }
    });
    window.closeStockCheck();
    setAllItems(await activeItems());
    renderList();
    renderDashboard();
    toast(changes.length + " stock figures corrected", "ok");
  } catch (error) {
    console.error("[saveStockCheck]", error);
    toast("Counts were not saved: " + error.message, "err");
  }
});

export async function renderArchived() {
  const list = document.getElementById("archived-list");
  if (!list) return;
  const archived = (await dbAll("items")).filter((item) => item.archived && !item.mergedInto);
  list.innerHTML = archived.length
    ? archived
        .map(
          (item) => `<div class="staff-row"><span><strong>${escapeHtml(item.name || item.code)}</strong><small>${escapeHtml(item.code || "")}</small></span>
          <button type="button" class="settings-btn settings-btn--ghost" data-click="restoreArchivedItem(${Number(item.id)})">Restore</button></div>`,
        )
        .join("")
    : '<p class="settings-hint">Nothing is archived.</p>';
}

window.restoreArchivedItem = async function (id) {
  if (!requirePermission("removeStock")) return;
  const item = (await dbAll("items")).find((entry) => entry.id === id);
  const taken = (await activeItems()).some(
    (other) => item.code && String(other.code || "").toLowerCase() === item.code.toLowerCase(),
  );
  if (taken) return toast("Another item now uses code " + item.code + ". Change that code first", "err");
  await setArchived(id, false);
  setAllItems(await activeItems());
  renderList();
  renderArchived();
  toast("Item restored", "ok");
};
