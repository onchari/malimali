// Shares categories, units, suppliers, wishlist lists, messages, PINs and item
// photos between phones. Each is one small synced record in `app_settings`.

import { _localPut } from "../sync/pull-index.js?build=b260b2199a62";
import { KEY_UNITS, KEY_WISHLIST_SUPPLIERS } from "../core/config.js?build=b260b2199a62";
import { db } from "../db/connection.js?build=b260b2199a62";
import { commit } from "../db/commit.js?build=b260b2199a62";
import { setSharedValue } from "../db/shared-parts.js?build=b260b2199a62";
import { dbAdd, dbAll, dbDelete, dbGet, dbPut } from "../db/store.js?build=b260b2199a62";
import { loadTypes } from "../inventory/category-store.js?build=b260b2199a62";
import { KEY_WISHLIST_SAVED_LISTS } from "../wishlist/state.js?build=b260b2199a62";
import { KEY_BUSINESS, applyBusinessDetails } from "./business.js?build=b260b2199a62";
import { _photoRecord, _savePhotoRecord, removeItemPhoto } from "../photos/photo-store.js?build=b260b2199a62";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=b260b2199a62";

const stored = (key) => ({
  read: () => JSON.parse(localStorage.getItem(key) || "null"),
  write: (value) => localStorage.setItem(key, JSON.stringify(value)),
});

/** Categories travel by name: the numeric IDs differ on every phone. */
const categories = {
  async read() {
    const all = await dbAll("types");
    const names = new Map(all.map((type) => [String(type.id), type.name]));
    return all.map(({ id, parentId, ...type }) => ({
      ...type,
      parent: parentId == null ? "" : names.get(String(parentId)) || "",
    }));
  },
  async write(list) {
    const key = (name) => String(name).trim().toLowerCase();
    const local = new Map((await dbAll("types")).map((type) => [key(type.name), type]));
    const wanted = new Map(list.map((type) => [key(type.name), type]));
    for (const [name, shared] of wanted) {
      const record = { ...(local.get(name) || {}), ...shared, parentId: null };
      delete record.parent;
      if (record.id == null) record.id = await dbAdd("types", record);
      local.set(name, record);
    }
    for (const [name, type] of local) {
      if (!wanted.has(name)) {
        await dbDelete("types", type.id);
        continue;
      }
      const parent = wanted.get(name).parent;
      type.parentId = parent ? (local.get(key(parent))?.id ?? null) : null;
      await dbPut("types", type);
    }
    await loadTypes();
  },
};

/** Saved lists name their wishes by cloud ID while they travel. */
const savedLists = {
  async read() {
    const lists = JSON.parse(localStorage.getItem(KEY_WISHLIST_SAVED_LISTS) || "null");
    if (!lists) return null;
    const ids = new Map((await dbAll("wishlist")).map((wish) => [String(wish.id), wish.fbId]));
    return lists.map(({ waiting = [], ...list }) => ({
      ...list,
      itemIds: [...(list.itemIds || []).map((id) => ids.get(String(id))).filter(Boolean), ...waiting],
    }));
  },
  async write(lists) {
    const ids = new Map((await dbAll("wishlist")).map((wish) => [wish.fbId, wish.id]));
    localStorage.setItem(
      KEY_WISHLIST_SAVED_LISTS,
      JSON.stringify(
        lists.map((list) => ({
          ...list,
          itemIds: list.itemIds.map((id) => ids.get(id)).filter((id) => id != null),
          waiting: list.itemIds.filter((id) => !ids.has(id)), // not arrived yet
        })),
      ),
    );
  },
  /** Add wishes that arrived after the list that names them. */
  async catchUp() {
    const lists = JSON.parse(localStorage.getItem(KEY_WISHLIST_SAVED_LISTS) || "null");
    if (!Array.isArray(lists) || !lists.some((list) => list.waiting?.length)) return;
    await savedLists.write(await savedLists.read());
  },
};

const SHARED = {
  categories,
  units: stored(KEY_UNITS),
  suppliers: stored(KEY_WISHLIST_SUPPLIERS),
  messages: stored("mgs_sale_motivations"),
  saved_lists: savedLists,
  business: {
    read: () => JSON.parse(localStorage.getItem(KEY_BUSINESS) || "null"),
    write(value) {
      localStorage.setItem(KEY_BUSINESS, JSON.stringify(value));
      applyBusinessDetails();
    },
  },
};

async function save(id, value) {
  if (!db?.objectStoreNames.contains("app_settings")) return;
  const json = JSON.stringify(value);
  if ((await dbGet("app_settings", id))?.json === json) return;
  await commit(["app_settings"], async (t) => {
    const row = (await t.get("app_settings", id)) || { id };
    row.fbId = "set_" + id;
    setSharedValue(row, value);
    row.applied = row.json;
    await t.put("app_settings", row);
  });
}

export async function readSharedValue(id) {
  const record = await dbGet("app_settings", id);
  return record ? JSON.parse(record.json) : null;
}
export const saveSharedValue = save;

/** Call after changing one of these on this phone. */
export async function publishSetting(id) {
  try {
    const value = await SHARED[id].read();
    if (value != null) await save(id, value);
  } catch (error) {
    console.error("[settings] could not share " + id, error);
  }
}

/** Put settings that arrived from another phone to use here. */
export async function applySharedSettings() {
  if (!db?.objectStoreNames.contains("app_settings")) return;
  for (const record of await dbAll("app_settings")) {
    if (record.applied === record.json) continue;
    try {
      const value = JSON.parse(record.json);
      if (record.id.startsWith("photo:")) {
        const item = (await dbAll("items")).find((entry) => "photo:" + entry.fbId === record.id);
        if (!item) continue; // Its item has not arrived yet.
        if (!value) await removeItemPhoto(item.id, { share: false });
        else if (!/^data:image\/(png|jpeg|webp);base64,[\w+/=]+$/.test(value)) throw new Error("not a picture");
        else await _savePhotoRecord("item_" + item.id, value);
      } else await SHARED[record.id]?.write(value);
      record.applied = record.json;
      await _localPut("app_settings", record); // Only a note for this phone.
    } catch (error) {
      console.error("[settings] could not apply " + record.id, error);
    }
  }
  await savedLists.catchUp();
  document.dispatchEvent(new CustomEvent("shop-records-changed"));
}

/**
 * First run with shared settings: whatever only this phone has is added to what
 * the other phones already share, so nobody's categories disappear.
 */
export async function shareLocalSettingsOnce() {
  if (await dbGet("sync_meta", "settings_shared_v1")) return;
  const name = (entry) => String(entry?.name ?? entry?.abbr ?? entry?.id ?? entry).toLowerCase();
  for (const id of Object.keys(SHARED)) {
    if (id === "business") continue; // Shared when it is first saved.
    const mine = (await SHARED[id].read()) || [];
    const theirs = await readSharedValue(id);
    const known = new Set((theirs || []).map(name));
    const all = [...(theirs || []), ...mine.filter((entry) => !known.has(name(entry)))];
    if (!all.length) continue;
    if (theirs) await SHARED[id].write(all);
    await save(id, all);
  }
  for (const item of await dbAll("items")) await sharePhoto("item_" + item.id);
  await dbPut("sync_meta", { key: "settings_shared_v1", at: new Date().toISOString() });
}

async function sharePhoto(key) {
  if (!key.startsWith("item_")) return;
  const item = await dbGet("items", Number(key.slice(5)));
  const photo = await _photoRecord(key);
  if (item?.fbId && photo && photo.length < 200000) await save("photo:" + item.fbId, photo);
}

/** A photo taken off a product goes from the other phones too. */
export async function publishPhotoRemoved(itemFbId) {
  if (await dbGet("app_settings", "photo:" + itemFbId)) await save("photo:" + itemFbId, "");
}

/** Called each time a photo is saved on this phone. */
export function publishPhoto(key) {
  sharePhoto(key).catch((error) => console.error("[settings] photo not shared", error));
}
