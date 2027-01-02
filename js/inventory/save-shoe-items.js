// Reads and saves the footwear part of the add-item form.

import { readItemExtras } from "./item-extras.js";
import { money } from "../core/format.js";
import { UI, toast } from "../ui/dom.js";
import { Validate } from "../ui/validation.js";
import { setItemPhoto } from "../photos/photo-store.js";
import { agreeToReceive, askForStockCount } from "./stock-questions.js";
import { saveFootwear } from "./stock-transactions.js";
import { readProductNotes, readStockSource } from "./item-form.js";
import { _addFormPhotoData } from "./item-photo.js";
import { _shoeState, getShoeSizeRange } from "./shoe-form.js";

export async function saveShoeItems(baseCode, baseName, type, { isRecord, openingCount = false } = {}) {
  const productNotes = readProductNotes();
  if (productNotes === null) return false;
  if (_shoeState.sizes.size === 0) {
    toast("Warning: Select at least one size", "err");
    return false;
  }
  const { min, max } = getShoeSizeRange();
  const invalidSize = _shoeState.sortedSizes.find(
    (size) => size < min || size > max,
  );
  if (invalidSize != null) {
    toast(
      "Size " + invalidSize + " is outside the supported range 18 to 45",
      "err",
    );
    return false;
  }

  const sorted = _shoeState.sortedSizes;
  const recordOnly = !!isRecord;
  let sharedQty = 0,
    sharedBuy = 0,
    sharedSell = 0;
  const sizeRows = [];
  if (!_shoeState.perSizeMode) {
    const sharedQtyInput = UI.el("shoe-shared-qty");
    const sharedQtyRaw = sharedQtyInput?.value || "";
    sharedQty = recordOnly ? 0 : sharedQtyRaw === "" ? 0 : Number(sharedQtyRaw);
    if (
      (!recordOnly && sharedQtyInput?.validity.badInput) ||
      !Number.isInteger(sharedQty) ||
      sharedQty < 0 ||
      sharedQty > 999999
    ) {
      return Validate.fail(
        "Enter a whole-number quantity from 0 to 999,999",
        "shoe-shared-qty",
      );
    }
    const sharedBuyRaw = UI.el("shoe-shared-buy")?.value || "";
    const sharedSellRaw = UI.el("shoe-shared-sell")?.value || "";
    sharedBuy = sharedBuyRaw === "" ? NaN : Number(sharedBuyRaw);
    sharedSell = sharedSellRaw === "" ? NaN : Number(sharedSellRaw);
    if (
      !Validate.price(
        sharedBuy,
        sharedSell,
        "shoe-shared-buy",
        "shoe-shared-sell",
      )
    )
      return false;
    sorted.forEach((size) =>
      sizeRows.push({ size, qty: sharedQty, buy: money(sharedBuy), sell: money(sharedSell) }),
    );
  } else {
    for (const size of sorted) {
      const qtyInput = UI.el("shr-qty-" + size);
      const qtyRaw = qtyInput?.value || "";
      const qty = recordOnly ? 0 : qtyRaw === "" ? 0 : Number(qtyRaw);
      if (
        (!recordOnly && qtyInput?.validity.badInput) ||
        !Number.isInteger(qty) ||
        qty < 0 ||
        qty > 999999
      ) {
        return Validate.fail(
          "Size " + size + ": enter a whole-number quantity from 0 to 999,999",
          "shr-qty-" + size,
        );
      }

      const buyRaw = UI.el("shr-buy-" + size)?.value || "";
      const sellRaw = UI.el("shr-sell-" + size)?.value || "";
      const buy = buyRaw === "" ? NaN : Number(buyRaw);
      const sell = sellRaw === "" ? NaN : Number(sellRaw);
      if (!Validate.price(buy, sell, "shr-buy-" + size, "shr-sell-" + size))
        return false;
      sizeRows.push({ size, qty, buy: money(buy), sell: money(sell) });
    }
  }

  if (openingCount) {
    const count = await askForStockCount({
      name: baseName || baseCode,
      counts: sizeRows.map((row) => ({
        label: "Size " + row.size + " count",
        qty: row.qty,
      })),
      opening: true,
      saving: true,
    });
    if (!count) return false;
    sizeRows.forEach((row, index) => {
      row.qty = count.quantities[index];
    });
  }
  const pieces = sizeRows.reduce((total, row) => total + row.qty, 0);
  const source = recordOnly || openingCount || !pieces ? "owned" : readStockSource();
  if (!source) return false;
  const agreed = pieces && !openingCount && !recordOnly ? await agreeToReceive(source, sizeRows.reduce((total, row) => total + row.qty * row.buy, 0)) : {};
  if (!agreed) return false;
  const shared = !_shoeState.perSizeMode;
  const { item } = await saveFootwear({
    product: {
      code: baseCode,
      name: baseName || type + " " + baseCode,
      type,
      category: type,
      isRecord: recordOnly,
      notes: productNotes,
      ...readItemExtras(),
      buyPrice: shared ? sizeRows[0].buy : 0,
      sellPrice: shared ? sizeRows[0].sell : 0,
      profit: shared ? money(sizeRows[0].sell - sizeRows[0].buy) : 0,
    },
    rows: sizeRows,
    source,
    openingCount,
    ...agreed,
  });
  if (_addFormPhotoData) await setItemPhoto(item.id, _addFormPhotoData);
  const cost = sizeRows.reduce((total, row) => total + row.qty * row.buy, 0);
  return { item, saved: sizeRows.length, pieces, unitBuy: pieces ? money(cost / pieces) : sizeRows[0].buy };
}
