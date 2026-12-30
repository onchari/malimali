// Saved lists: create, edit, move items and drag and drop.

import { askYesNo } from "../ui/ask.js?build=8a9d7e993974";
import { publishSetting } from "../settings/shared-settings.js?build=8a9d7e993974";
import { db } from "../db/connection.js?build=8a9d7e993974";
import { dbAll, dbGet, dbPut } from "../db/store.js?build=8a9d7e993974";
import { toast } from "../ui/dom.js?build=8a9d7e993974";
import { askText } from "../ui/form-sheet.js?build=8a9d7e993974";
import {
  KEY_WISHLIST_SAVED_LISTS,
  _activeWishlistSavedList,
  _activeWishlistView,
  _selectedWishlistIds,
  setActiveWishlistSavedList,
  setActiveWishlistView,
  setSelectedSavedWishlistListId,
} from "./state.js?build=8a9d7e993974";
import { isWishlistSaleMonitorEntry, wishStatus } from "./wish-model.js?build=8a9d7e993974";
import { renderWishlistPage } from "./page.js?build=8a9d7e993974";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=8a9d7e993974";

/* ===== wishlist.js ===== */
export function getSavedWishlistLists() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(KEY_WISHLIST_SAVED_LISTS) || "[]",
    );
    return Array.isArray(saved)
      ? saved
          .filter(
            (list) =>
              list &&
              typeof list === "object" &&
              typeof list.name === "string" &&
              list.name.trim() &&
              Array.isArray(list.itemIds),
          )
          .map((list) => ({
            ...list,
            category: String(list.category || "").trim(),
            supply: String(list.supply || "").trim(),
            budget: Number(list.budget || 0) || 0,
            status: ["planned", "ordering", "partial", "complete"].includes(
              list.status,
            )
              ? list.status
              : "planned",
            dueDate: String(list.dueDate || "").trim(),
            itemIds: [
              ...new Set(
                list.itemIds
                  .map((id) => Number(id))
                  .filter((id) => Number.isInteger(id)),
              ),
            ],
          }))
      : [];
  } catch (_) {
    return [];
  }
}

function persistSavedWishlistLists(lists) {
  localStorage.setItem(KEY_WISHLIST_SAVED_LISTS, JSON.stringify(lists));
  publishSetting("saved_lists");
}

export function getWishlistListMembership(itemId, lists) {
  return (
    lists.find((list) =>
      (list.itemIds || []).some((id) => String(id) === String(itemId)),
    ) || null
  );
}

function removeWishlistItemsFromLists(lists, itemIds) {
  const ids = new Set(itemIds.map((id) => String(id)));
  lists.forEach((list) => {
    list.itemIds = (list.itemIds || []).filter((id) => !ids.has(String(id)));
  });
}

export async function runAtomicWishlistOperation(itemIds, updateRecord, updateLists) {
  const ids = [
    ...new Set(
      itemIds.map((id) => Number(id)).filter((id) => Number.isInteger(id)),
    ),
  ];
  const previousRecords = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter(Boolean);
  const previousLists = localStorage.getItem(KEY_WISHLIST_SAVED_LISTS);
  try {
    for (const record of previousRecords) {
      updateRecord(record);
      await dbPut("wishlist", record);
    }
    updateLists();
  } catch (error) {
    for (const record of previousRecords) {
      await dbPut("wishlist", record).catch((problem) => console.error("[wishlist] could not put back", problem));
    }
    if (previousLists === null)
      localStorage.removeItem(KEY_WISHLIST_SAVED_LISTS);
    else localStorage.setItem(KEY_WISHLIST_SAVED_LISTS, previousLists);
    throw error;
  }
}

export function moveWishlistItemsToSavedList(itemIds, targetListId) {
  const lists = getSavedWishlistLists();
  const target = lists.find((list) => list.id === targetListId);
  if (!target) return { ok: false, reason: "Saved list not found" };
  const targetIds = new Set((target.itemIds || []).map((id) => String(id)));
  const ids = [
    ...new Set(
      itemIds.map((id) => Number(id)).filter((id) => Number.isInteger(id)),
    ),
  ];
  const duplicates = ids.filter((id) => targetIds.has(String(id)));
  if (duplicates.length)
    return {
      ok: false,
      reason: "One or more items already exist in the destination list",
    };
  removeWishlistItemsFromLists(lists, ids);
  target.itemIds = [...new Set([...(target.itemIds || []), ...ids])];
  persistSavedWishlistLists(lists);
  return { ok: true, target };
}

export function moveWishlistItemsToGeneralList(itemIds) {
  const lists = getSavedWishlistLists();
  removeWishlistItemsFromLists(lists, itemIds);
  persistSavedWishlistLists(lists);
}

export function assignWishlistItemToSavedList(itemId, listId) {
  return moveWishlistItemsToSavedList([itemId], listId).ok;
}

export function getSavedWishlistListForAdd() {
  if (_activeWishlistView !== "saved") return null;
  const lists = getSavedWishlistLists();
  return lists.find((list) => list.name === _activeWishlistSavedList) || null;
}

async function createSavedWishlistList() {
  const rawName = await askText({ title: "New list", label: "Name" });
  if (rawName === null) return;
  const name = String(rawName).trim();
  if (!name) return toast("Enter a name for the list", "err");
  const lists = getSavedWishlistLists();
  if (lists.some((list) => list.name.toLowerCase() === name.toLowerCase())) {
    return toast('"' + name + '" already exists', "info");
  }
  lists.push({
    id:
      "wish-list-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
    name,
    category: "",
    supply: "",
    budget: 0,
    status: "planned",
    dueDate: "",
    itemIds: [],
  });
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast('Stock list "' + name + '" created', "ok");
}
window.createSavedWishlistList = createSavedWishlistList;

async function editSavedWishlistList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  const rawName = await askText({ title: "Rename list", label: "Name", value: list.name });
  if (rawName === null) return;
  const name = String(rawName).trim();
  if (!name) return toast("Enter a name for the list", "err");
  if (
    lists.some(
      (entry) =>
        entry.id !== listId && entry.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return toast('"' + name + '" already exists', "info");
  }
  const previousName = list.name;
  list.name = name;
  if (_activeWishlistSavedList === previousName)
    setActiveWishlistSavedList(name);
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast("Saved list renamed", "ok");
}
window.editSavedWishlistList = editSavedWishlistList;
window.renameSavedWishlistList = editSavedWishlistList;

function duplicateSavedWishlistList(listId) {
  const lists = getSavedWishlistLists();
  const source = lists.find((list) => list.id === listId);
  if (!source) return toast("Saved list not found", "err");
  const copyName = source.name + " copy";
  if (
    lists.some((list) => list.name.toLowerCase() === copyName.toLowerCase())
  ) {
    return toast('"' + copyName + '" already exists', "info");
  }
  lists.push({
    ...source,
    id:
      "wish-list-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
    name: copyName,
    status: "planned",
    itemIds: [...source.itemIds],
  });
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast('Stock list "' + copyName + '" duplicated', "ok");
}
window.duplicateSavedWishlistList = duplicateSavedWishlistList;

async function deleteSavedWishlistList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  const wishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const liveIds = (list.itemIds || []).filter((id) => {
    const wish = wishes.find((entry) => String(entry.id) === String(id));
    return (
      wish && wishStatus(wish) !== "stocked" && wishStatus(wish) !== "discarded"
    );
  });
  const stockedIds = (list.itemIds || []).filter((id) => {
    const wish = wishes.find((entry) => String(entry.id) === String(id));
    return wish && wishStatus(wish) === "stocked";
  });
  const transferMessage = [
    "Items in this list will be moved across:",
    liveIds.length +
      " live item" +
      (liveIds.length === 1 ? "" : "s") +
      " to Main list",
    stockedIds.length +
      " item" +
      (stockedIds.length === 1 ? "" : "s") +
      " marked as stocked to Stocked list",
  ].join("\n");
  if (!(await askYesNo(transferMessage + '\n\nDelete wishlist "' + list.name + '"?')))
    return;
  removeWishlistItemsFromLists(lists, [...liveIds, ...stockedIds]);
  persistSavedWishlistLists(lists.filter((entry) => entry.id !== listId));
  if (_activeWishlistSavedList === list.name) {
    setActiveWishlistSavedList("");
    setActiveWishlistView("saved");
  }
  _selectedWishlistIds.clear();
  renderWishlistPage();
  const movedSummary = [
    liveIds.length
      ? liveIds.length +
        " live item" +
        (liveIds.length === 1 ? "" : "s") +
        " moved to General List"
      : "",
    stockedIds.length
      ? stockedIds.length +
        " stocked item" +
        (stockedIds.length === 1 ? "" : "s") +
        " kept in Stocked"
      : "",
  ]
    .filter(Boolean)
    .join("; ");
  toast(
    movedSummary ? "Saved list deleted. " + movedSummary : "Saved list deleted",
    "ok",
  );
}
window.deleteSavedWishlistList = deleteSavedWishlistList;

function setWishlistView(view, savedListName) {
  const nextView = ["main", "stocked", "saved"].includes(view) ? view : "main";
  setActiveWishlistView(nextView);
  if (nextView === "saved" && savedListName)
    setActiveWishlistSavedList(String(savedListName));
  _selectedWishlistIds.clear();
  renderWishlistPage();
}
window.setWishlistView = setWishlistView;

function chooseWishlistSavedList() {
  setWishlistView("saved", _activeWishlistSavedList);
}
window.chooseWishlistSavedList = chooseWishlistSavedList;

function openSavedWishlistList(listId) {
  const list = getSavedWishlistLists().find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  if (_activeWishlistSavedList === list.name) {
    setActiveWishlistSavedList("");
    _selectedWishlistIds.clear();
    renderWishlistPage();
    return;
  }
  setWishlistView("saved", list.name);
}
window.openSavedWishlistList = openSavedWishlistList;

async function toggleSavedWishlistListSelection(listId, checked) {
  const list = getSavedWishlistLists().find((entry) => entry.id === listId);
  if (!list) return;
  setSelectedSavedWishlistListId(checked ? listId : "");
  const wishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const liveIds = wishes
    .filter(
      (wish) =>
        (list.itemIds || []).some((id) => String(id) === String(wish.id)) &&
        wishStatus(wish) !== "stocked" &&
        wishStatus(wish) !== "discarded",
    )
    .map((wish) => wish.id);
  liveIds.forEach((id) => {
    if (checked) _selectedWishlistIds.add(id);
    else _selectedWishlistIds.delete(id);
  });
  renderWishlistPage();
}
window.toggleSavedWishlistListSelection = toggleSavedWishlistListSelection;

function toggleSavedWishlistMoveButton(select) {
  const button = select
    ?.closest(".wish-saved-list-transfer")
    ?.querySelector("button");
  if (button) button.disabled = !select.value;
}
window.toggleSavedWishlistMoveButton = toggleSavedWishlistMoveButton;

function moveAllItemsFromSavedWishlistList(sourceListId, targetListId) {
  const lists = getSavedWishlistLists();
  const source = lists.find((list) => list.id === sourceListId);
  const target = lists.find(
    (list) => list.id === targetListId && list.id !== sourceListId,
  );
  if (!source) return toast("Source list not found", "err");
  if (!target) return toast("Choose another active list", "info");
  const sourceIds = [
    ...new Set(
      (source.itemIds || [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id)),
    ),
  ];
  if (!sourceIds.length)
    return toast("There are no items in this list", "info");
  const existingTargetIds = [...(target.itemIds || [])];
  removeWishlistItemsFromLists(lists, sourceIds);
  target.itemIds = [...new Set([...existingTargetIds, ...sourceIds])];
  persistSavedWishlistLists(lists.filter((list) => list.id !== sourceListId));
  setSelectedSavedWishlistListId("");
  _selectedWishlistIds.clear();
  setActiveWishlistSavedList(target.name);
  renderWishlistPage();
  toast(
    sourceIds.length +
      " item" +
      (sourceIds.length === 1 ? "" : "s") +
      ' moved to "' +
      target.name +
      '". Empty source list deleted.',
    "ok",
  );
}
window.moveAllItemsFromSavedWishlistList = moveAllItemsFromSavedWishlistList;

async function addActiveWishlistItemsToSavedList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  const wishes = await dbAll("wishlist");
  const activeIds = wishes
    .filter(
      (wish) =>
        !isWishlistSaleMonitorEntry(wish) &&
        wishStatus(wish) !== "stocked" &&
        wishStatus(wish) !== "cancelled" &&
        wishStatus(wish) !== "discarded",
    )
    .map((wish) => wish.id);
  const existing = new Set(list.itemIds || []);
  const added = activeIds.filter((id) => !existing.has(id));
  for (const other of lists) {
    other.itemIds = (other.itemIds || []).filter(
      (id) => !activeIds.includes(id),
    );
  }
  list.itemIds = [...new Set([...(list.itemIds || []), ...activeIds])];
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast(
    added.length +
      " active item" +
      (added.length === 1 ? "" : "s") +
      ' added to "' +
      list.name +
      '"',
    "ok",
  );
}
window.addActiveWishlistItemsToSavedList = addActiveWishlistItemsToSavedList;
export function getWishlistListMetrics(list, wishesById, includeStocked = false) {
  const items = (list.itemIds || [])
    .map((id) => wishesById.get(id))
    .filter(
      (wish) =>
        wish &&
        (includeStocked || wishStatus(wish) !== "stocked") &&
        wishStatus(wish) !== "discarded",
    );
  const quantity = items.reduce((sum, wish) => sum + Number(wish.qty || 0), 0);
  const estimated = items.reduce(
    (sum, wish) =>
      sum + Number(wish.qty || 0) * Number(wish.estimatedCost || 0),
    0,
  );
  return {
    items,
    quantity,
    estimated,
    remaining: Math.max(0, Number(list.budget || 0) - estimated),
    stocked: items.filter((wish) => wishStatus(wish) === "stocked").length,
  };
}

function removeWishlistItemFromSavedList(listId, itemId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return;
  list.itemIds = (list.itemIds || []).filter(
    (id) => String(id) !== String(itemId),
  );
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast("Item removed from list", "ok");
}
window.removeWishlistItemFromSavedList = removeWishlistItemFromSavedList;

function clearStockedItemsFromSavedList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  dbAll("wishlist").then((wishes) => {
    const stocked = wishes.filter(
      (wish) =>
        list.itemIds.some((id) => String(id) === String(wish.id)) &&
        wishStatus(wish) === "stocked",
    );
    if (!stocked.length) return toast("No stocked items to clear", "info");
    const ids = new Set(stocked.map((wish) => String(wish.id)));
    list.itemIds = list.itemIds.filter((id) => !ids.has(String(id)));
    persistSavedWishlistLists(lists);
    stocked.forEach((wish) => _selectedWishlistIds.delete(Number(wish.id)));
    renderWishlistPage();
    toast(
      stocked.length +
        " stocked item" +
        (stocked.length === 1 ? "" : "s") +
        " cleared from " +
        list.name,
      "ok",
    );
  });
}
window.clearStockedItemsFromSavedList = clearStockedItemsFromSavedList;

function moveWishlistItemToList(itemId, targetListId) {
  if (!targetListId) return;
  const result = moveWishlistItemsToSavedList([itemId], targetListId);
  if (!result.ok) return toast(result.reason, "info");
  renderWishlistPage();
  toast('Item moved to "' + result.target.name + '"', "ok");
}
window.moveWishlistItemToList = moveWishlistItemToList;

function beginWishlistItemDrag(event, itemId) {
  if (event.dataTransfer)
    event.dataTransfer.setData("text/plain", String(itemId));
}

function dropWishlistItem(event, listId, beforeItemId) {
  event.preventDefault();
  const itemId = event.dataTransfer?.getData("text/plain");
  if (!itemId || itemId === String(beforeItemId)) return;
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return;
  const current = (list.itemIds || []).find((id) => String(id) === itemId);
  if (current === undefined) return;
  list.itemIds = list.itemIds.filter((id) => String(id) !== itemId);
  const index = list.itemIds.findIndex(
    (id) => String(id) === String(beforeItemId),
  );
  list.itemIds.splice(index < 0 ? list.itemIds.length : index, 0, current);
  persistSavedWishlistLists(lists);
  renderWishlistPage();
}
window.beginWishlistItemDrag = beginWishlistItemDrag;
window.dropWishlistItem = dropWishlistItem;
