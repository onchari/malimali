// The loaded items and categories, and the stock-level limits.

import { dbAll } from "../db/store.js?build=f2f2b6aaa7da";

export const SHOE_SIZE_RANGE_DEFAULTS = Object.freeze({ min: 18, max: 45 });
export const LOW_STOCK_LEVEL = 1;

/** Every item except archived ones, which stay only for old sales and reports. */
export async function activeItems() {
  return (await dbAll("items")).filter((item) => !item.archived);
}

// Shared inventory-domain helpers used by Inventory, Sales, and app workflows.
export let types = [];
export let allItems = [];

// Imported variables are read-only, so other modules change these through setters.
export function setTypes(value) {
  types = value;
  return value;
}
export function setAllItems(value) {
  allItems = value;
  return value;
}
