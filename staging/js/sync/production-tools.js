// Copies data between Production and Staging.

import { requirePermission } from "../auth/access.js";
import { _syncUuid } from "../db/sync-clock.js";
import { dbAll, dbPut } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { _overlay } from "../ui/saving-overlay.js";
import { updateHeader } from "../ui/refresh.js";
import {
  allItems,
  setAllItems,
  activeItems,
} from "../inventory/catalog-state.js";
import { enrichShoeItems } from "../inventory/shoe-sizes.js";
import { renderList } from "../inventory/stock-list.js";
import { renderDashboard } from "../reports/dashboard.js";
import { fbDb, fbReady } from "./state.js";
import {
  _authoritativeCopy,
  _tombstoneFor,
  getFirebaseEnv,
  isLocalHost,
} from "./environment.js";
import { forcePushToFirebase } from "./push.js";
import { pullFromFirebase } from "./pull.js";
import { currentUser } from "../auth/session.js";

export async function cloneProductionDataToStaging() {
  if (!requirePermission("cloudTools")) return;
  if (isLocalHost()) {
    toast("Local Staging cannot read Production data.", "err");
    return;
  }
  if (getFirebaseEnv() !== "staging") {
    toast("This action is available only in Staging.", "err");
    return;
  }
  if (!fbReady || !fbDb || !window._fbImports) {
    toast("Firebase is not ready.", "err");
    return;
  }
  if (
    !confirm(
      "Replace all staging cloud data with an exact copy of the production collections?\n\n" +
        "Production will not be changed.",
    )
  )
    return;

  const stores = [
    "items",
    "sales",
    "shoe_sizes",
    "stock_moves",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
  ];
  const { collection, doc, getDocs, writeBatch } = window._fbImports;
  _overlay.show("Cloning production data to staging...");
  const counts = {};
  try {
    for (const store of stores) {
      const source = await getDocs(collection(fbDb, store));
      const targetName = "stage_" + store;
      const target = await getDocs(collection(fbDb, targetName));

      const sourceIds = new Set(source.docs.map((snapshot) => snapshot.id));
      let batch = writeBatch(fbDb);
      let pending = 0;
      const rewriteClient = "bulk-" + _syncUuid();
      let rewriteCounter = 0;
      for (const snapshot of target.docs) {
        if (!sourceIds.has(snapshot.id) && !snapshot.data()._syncDeleted) {
          batch.set(
            doc(fbDb, targetName, snapshot.id),
            _tombstoneFor(snapshot.id, rewriteClient, rewriteCounter++),
          );
          pending++;
          if (pending === 400) {
            await batch.commit();
            batch = writeBatch(fbDb);
            pending = 0;
          }
        }
      }

      for (const snapshot of source.docs) {
        batch.set(
          doc(fbDb, targetName, snapshot.id),
          _authoritativeCopy(snapshot.data(), rewriteClient, rewriteCounter++),
        );
        pending++;
        if (pending === 400) {
          await batch.commit();
          batch = writeBatch(fbDb);
          pending = 0;
        }
      }
      if (pending > 0) {
        await batch.commit();
      }
      counts[store] = source.size;
    }
    toast("Staging data cloned exactly from Production", "ok");
    await pullFromFirebase(true, { full: true });
  } catch (error) {
    console.error("[STAGING CLONE]", error);
    toast("Staging clone failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
  return counts;
}

export async function deployStagingDataToProduction() {
  if (!requirePermission("cloudTools")) return;
  if (isLocalHost()) {
    toast("Local Staging cannot deploy data to Production.", "err");
    return;
  }
  if (getFirebaseEnv() !== "staging") {
    toast("Database deployment is available only from Staging.", "err");
    return;
  }
  if (!fbReady || !fbDb || !window._fbImports) {
    toast("Firebase is not ready.", "err");
    return;
  }
  if (
    !confirm(
      "DEPLOY STAGING DATA TO PRODUCTION?\n\n" +
        "This replaces production synced collections with the staging replica.\n" +
        "Production documents not present in staging will be deleted.",
    )
  )
    return;
  if (
    !confirm(
      "Final confirmation: deploy staging to live production now?",
    )
  )
    return;

  const stores = [
    "items",
    "sales",
    "shoe_sizes",
    "stock_moves",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
  ];
  const { collection, doc, getDocs, writeBatch } = window._fbImports;
  _overlay.show("Deploying staging data to production...");
  const counts = {};
  try {
    for (const store of stores) {
      const sourceName = "stage_" + store;
      const source = await getDocs(collection(fbDb, sourceName));
      const target = await getDocs(collection(fbDb, store));

      const sourceIds = new Set(source.docs.map((snapshot) => snapshot.id));
      let batch = writeBatch(fbDb);
      let pending = 0;
      const rewriteClient = "bulk-" + _syncUuid();
      let rewriteCounter = 0;
      for (const snapshot of target.docs) {
        if (!sourceIds.has(snapshot.id) && !snapshot.data()._syncDeleted) {
          batch.set(
            doc(fbDb, store, snapshot.id),
            _tombstoneFor(snapshot.id, rewriteClient, rewriteCounter++),
          );
          pending++;
          if (pending === 400) {
            await batch.commit();
            batch = writeBatch(fbDb);
            pending = 0;
          }
        }
      }

      for (const snapshot of source.docs) {
        batch.set(
          doc(fbDb, store, snapshot.id),
          _authoritativeCopy(snapshot.data(), rewriteClient, rewriteCounter++),
        );
        pending++;
        if (pending === 400) {
          await batch.commit();
          batch = writeBatch(fbDb);
          pending = 0;
        }
      }
      if (pending > 0) {
        await batch.commit();
      }
      counts[store] = source.size;
    }
    toast("Staging data deployed to Production", "ok");
  } catch (error) {
    console.error("[STAGING DEPLOY]", error);
    toast("Production deployment failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
  return counts;
}

export async function setAllProductionItemsUntracked() {
  const isLocalHost =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "";
  if (!currentUser || currentUser.role !== "super") {
    toast("Only a super user can change Production tracking modes.", "err");
    return;
  }
  if (isLocalHost || getFirebaseEnv() !== "production") {
    toast("This action is available only in the Production deployment.", "err");
    return;
  }
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Connect to Production Firebase while online, then try again.", "err");
    return;
  }
  if (
    !confirm(
      "Set every Production inventory item to Record Only? Stored quantities and footwear sizes will be preserved, but items will be excluded from tracked stock valuation and stock-based business position. Historical sale tracking modes will be saved first. Back up Production data before continuing.",
    )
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
