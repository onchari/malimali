// State shared by the wishlist and purchase screens.

// ===================================================================
// CUSTOMERS MODULE  — credit tracking, balances, transaction history
// ===================================================================

// ── Generate next customer ID: C-0001, C-0002, … ──────────────────

export let _wishStockingFromId = null;
export let _activeWishlistSection = "list";

export let _currentWishDetailId = null;
export let _editingWishlistId = null;
export let _activeWishlistView = "saved";
export let _activeWishlistSavedList = "";
export let _wishlistAddToSavedListId = "";
export let _selectedSavedWishlistListId = "";
export const KEY_WISHLIST_SAVED_LISTS = "mgs_wishlist_saved_lists";
export const _selectedWishlistIds = new Set();

export let _selectedPurchaseBudgetId = "";
export let _purchaseProcessing = null;

// Imported variables are read-only, so other modules change these through setters.
export function setWishStockingFromId(value) {
  _wishStockingFromId = value;
  return value;
}
export function setPurchaseProcessing(value) {
  _purchaseProcessing = value;
  return value;
}
export function setActiveWishlistSavedList(value) {
  _activeWishlistSavedList = value;
  return value;
}
export function setActiveWishlistView(value) {
  _activeWishlistView = value;
  return value;
}
export function setSelectedSavedWishlistListId(value) {
  _selectedSavedWishlistListId = value;
  return value;
}
export function setWishlistAddToSavedListId(value) {
  _wishlistAddToSavedListId = value;
  return value;
}
export function setActiveWishlistSection(value) {
  _activeWishlistSection = value;
  return value;
}
export function setCurrentWishDetailId(value) {
  _currentWishDetailId = value;
  return value;
}
export function setEditingWishlistId(value) {
  _editingWishlistId = value;
  return value;
}
export function setSelectedPurchaseBudgetId(value) {
  _selectedPurchaseBudgetId = value;
  return value;
}
