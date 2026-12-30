// A one-time change to all items of the live shop. No tool copies data between
// Production and Staging.

import { askYesNo } from "../ui/ask.js?build=80e509788720";
import { _syncUuid } from "../db/sync-clock.js?build=80e509788720";
import { dbAll, dbPut } from "../db/store.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { _overlay } from "../ui/saving-overlay.js?build=80e509788720";
import { updateHeader } from "../ui/refresh.js?build=80e509788720";
import {
  allItems,
  setAllItems,
  activeItems,
} from "../inventory/catalog-state.js?build=80e509788720";
import { enrichShoeItems } from "../inventory/shoe-sizes.js?build=80e509788720";
import { renderList } from "../inventory/stock-list.js?build=80e509788720";
import { renderDashboard } from "../reports/dashboard.js?build=80e509788720";
import { fbDb, fbReady } from "./state.js?build=80e509788720";
import { getFirebaseEnv } from "../core/app-environment.js?build=80e509788720";
import { _authoritativeCopy, _tombstoneFor } from "./environment.js?build=80e509788720";
import { forcePushToFirebase } from "./push.js?build=80e509788720";
import { pullFromFirebase } from "./pull.js?build=80e509788720";
import { currentUser } from "../auth/session.js?build=80e509788720";

export async function setAllProductionItemsUntracked() {
  if (!currentUser || currentUser.role !== "super") {
    toast("Only a super user can change Production tracking modes.", "err");
    return;
  }
  if (getFirebaseEnv() !== "production") {
    toast("This action is available only in the Production deployment.", "err");
    return;
  }
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Connect to Production Firebase while online, then try again.", "err");
    return;
  }
  if (
    !(await askYesNo(
      "Set every Production inventory item to Record only? Stored quantities and footwear sizes will be preserved, but items will be excluded from tracked stock valuation and stock-based business position. Historical sale tracking modes will be saved first. Back up Production data before continuing.",
    ))
  )
    return;

  let updatedItems = 0;
  let savedSaleModes = 0;
  _overlay.show("Preparing Production inventory...");
  try {
    await forcePushToFirebase(true);
    await pullFromFirebase(true, { full: true });
    if (getFirebaseEnv() !== "production" || !navigator.onLine) {
      throw new Error("Production connection changed before the update began.");
    }

    const [items, sales] = await Promise.all([
      dbAll("items"),
      dbAll("sales"),
    ]);
    const itemById = new Map(items.map((item) => [String(item.id), item]));

    for (const sale of sales) {
      if (sale.isRecord !== undefined && sale.isRecord !== null) continue;
      const item = itemById.get(String(sale.itemId));
      if (!item) continue;
      sale.isRecord = Boolean(item.isRecord);
      await dbPut("sales", sale);
      savedSaleModes += 1;
    }

    for (const item of items) {
      if (item.isRecord === true) continue;
      item.isRecord = true;
      item.updatedAt = new Date().toISOString();
      item.updatedBy = currentUser.username || "system";
      await dbPut("items", item);
      updatedItems += 1;
    }

    await forcePushToFirebase(true);
    setAllItems(await activeItems());
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    toast(
      `${updatedItems} item${updatedItems === 1 ? "" : "s"} set to Record Only; ${savedSaleModes} historical sale mode${savedSaleModes === 1 ? "" : "s"} preserved.`,
      "ok",
    );
  } catch (error) {
    console.error("[setAllProductionItemsUntracked]", error);
    toast(
      `Production update stopped after ${updatedItems} item${updatedItems === 1 ? "" : "s"} and ${savedSaleModes} sale mode${savedSaleModes === 1 ? "" : "s"} were saved. ${error.message || "Try again after checking the connection."}`,
      "err",
    );
  } finally {
    _overlay.hide();
  }
}
