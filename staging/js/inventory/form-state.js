// State shared by the item, restock and footwear forms.

/* ===== item-form.js ===== */
export const CODE_MAX_QTY = 9999;
export let _shoeCollectionRestockItemId = null;

export let _addFormIsRecord = true; // Record Only is the default mode

export let _editingItemId = null; // tracks current edit ID reliably (backup to hidden input)
export let _addFormWasFootwear = false;
export let _preloadShoeCode = "";
export let _selectedShoeSize = null;
export let _selectedShoeSizes = new Set();
export let _bulkShoeRestock = null;

// Imported variables are read-only, so other modules change these through setters.
export function setEditingItemId(value) {
  _editingItemId = value;
  return value;
}
export function setShoeCollectionRestockItemId(value) {
  _shoeCollectionRestockItemId = value;
  return value;
}
export function setAddFormWasFootwear(value) {
  _addFormWasFootwear = value;
  return value;
}
export function setAddFormIsRecord(value) {
  _addFormIsRecord = value;
  return value;
}
export function setPreloadShoeCode(value) {
  _preloadShoeCode = value;
  return value;
}
export function setSelectedShoeSize(value) {
  _selectedShoeSize = value;
  return value;
}
export function setBulkShoeRestock(value) {
  _bulkShoeRestock = value;
  return value;
}
export function setSelectedShoeSizes(value) {
  _selectedShoeSizes = value;
  return value;
}

// Quantity shown when the edit form was opened.
export let _editShownQty = null;
export function setEditShownQty(value) {
  _editShownQty = value;
  return value;
}
