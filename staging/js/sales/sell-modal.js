// Opens the sale form for an inventory item or footwear size.

import { dbAll, dbGet } from "../db/store.js?build=8a9d7e993974";
import { toast } from "../ui/dom.js?build=8a9d7e993974";
import { readableStockQty, sizesOfItem } from "../inventory/stock-ledger.js?build=8a9d7e993974";
import { openQuickSell } from "./quick-sell.js?build=8a9d7e993974";

export async function openSellModal(itemId) {
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      toast("Warning: Item not found", "err");
      return;
    }
    const availableQty = item.isRecord ? 0 : await readableStockQty(item);
    // The form asks for the stock of an unfinished item.
    if (availableQty <= 0 && !item.isRecord && !item.incomplete) {
      toast(
        "Warning: " +
          (item.name || item.code) +
          " is out of stock - restock first",
        "err",
      );
      return;
    }
    openQuickSell(item, "", null, availableQty);
  } catch (e) {
    console.error("[openSellModal]", e);
    toast("Error: " + e.message, "err");
  }
}

export async function openSellShoeModal(itemId, size) {
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    const sizes = sizesOfItem(item, await dbAll("shoe_sizes"));
    const sizeRec = sizes.find((entry) => String(entry.size) === String(size));
    const availableQty = sizeRec
      ? await readableStockQty(sizeRec, sizeRec.id)
      : 0;
    if (!sizeRec || availableQty <= 0) {
      toast("Size " + size + " is out of stock", "err");
      return;
    }
    openQuickSell(item, "", sizeRec, availableQty);
  } catch (error) {
    console.error("[openSellShoeModal]", error);
    toast("Could not open sale form: " + (error.message || "Unknown error"), "err");
  }
}
window.openSellShoeModal = openSellShoeModal;
