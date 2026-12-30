// Compresses, stores and caches item and wishlist photos.

import { publishPhoto, publishPhotoRemoved } from "../settings/shared-settings.js?build=b260b2199a62";
import { db } from "../db/connection.js?build=b260b2199a62";
import { dbAll, dbDelete, dbPut, dbGet } from "../db/store.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=b260b2199a62";

// ===== PHOTO STORAGE & COMPRESSION =====
// Photos live in IndexedDB ("photos" store) as compressed data URLs (WebP or JPEG).
// An in-memory cache keeps getItemPhoto/getWishPhoto synchronous for list rendering.
const PHOTO_PRESETS = Object.freeze({
  item: Object.freeze({
    maxW: 512,
    maxH: 512,
    maxBytes: 80000,
    minQuality: 0.4,
  }),
  wish: Object.freeze({
    maxW: 480,
    maxH: 480,
    maxBytes: 65000,
    minQuality: 0.4,
  }),
});
const _photoCache = new Map();
let _photoMimeWebp = null;

function _photoKey(kind, id) {
  return kind + "_" + id;
}

function dataUrlByteLength(dataUrl) {
  const base64 = (dataUrl || "").split(",")[1] || "";
  return Math.ceil((base64.length * 3) / 4);
}

function _canvasSupportsMime(mime) {
  if (mime !== "image/webp") return true;
  if (_photoMimeWebp === null) {
    const c = document.createElement("canvas");
    c.width = c.height = 2;
    _photoMimeWebp = c
      .toDataURL("image/webp", 0.5)
      .startsWith("data:image/webp");
  }
  return _photoMimeWebp;
}

function compressImageDataUrl(dataUrl, maxW, maxH, quality, mime) {
  const maxHeight = maxH || maxW;
  const outMime = mime || "image/jpeg";
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, maxW / img.width, maxHeight / img.height);
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const useMime = _canvasSupportsMime(outMime) ? outMime : "image/jpeg";
      resolve(canvas.toDataURL(useMime, quality));
    };
    img.onerror = () => reject(new Error("Invalid image"));
    img.src = dataUrl;
  });
}

export async function compressImageForStorage(source, presetName) {
  const preset = PHOTO_PRESETS[presetName] || PHOTO_PRESETS.item;
  const dataUrl =
    typeof source === "string"
      ? source
      : await compressImageFile(source, Math.max(preset.maxW, 640), 0.82);
  const mimes = _canvasSupportsMime("image/webp")
    ? ["image/webp", "image/jpeg"]
    : ["image/jpeg"];
  let best = dataUrl;
  for (const mime of mimes) {
    let quality = 0.78;
    while (quality >= preset.minQuality) {
      const candidate = await compressImageDataUrl(
        dataUrl,
        preset.maxW,
        preset.maxH,
        quality,
        mime,
      );
      best = candidate;
      if (dataUrlByteLength(candidate) <= preset.maxBytes) return candidate;
      quality -= 0.07;
    }
  }
  return best;
}

export function compressImageFile(file, maxW, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) =>
      compressImageDataUrl(ev.target.result, maxW, maxW, quality)
        .then(resolve)
        .catch(reject);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function initPhotoStore() {
  if (!db || !db.objectStoreNames.contains("photos")) return;
  try {
    const rows = await dbAll("photos");
    rows.forEach((r) => {
      if (r && r.key && r.dataUrl) _photoCache.set(r.key, r.dataUrl);
    });
    await _migrateLegacyLocalStoragePhotos();
  } catch (e) {
    console.warn("[initPhotoStore]", e);
  }
}

async function _migrateLegacyLocalStoragePhotos() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith("item_photo_") || k.startsWith("wish_photo_")))
      keys.push(k);
  }
  if (!keys.length) return;
  for (const k of keys) {
    const raw = localStorage.getItem(k);
    if (!raw) {
      localStorage.removeItem(k);
      continue;
    }
    let storeKey;
    let preset = "item";
    if (k.startsWith("item_photo_")) {
      storeKey = _photoKey("item", k.slice("item_photo_".length));
    } else {
      storeKey = _photoKey("wish", k.slice("wish_photo_".length));
      preset = "wish";
    }
    if (_photoCache.has(storeKey)) {
      localStorage.removeItem(k);
      continue;
    }
    try {
      await _persistPhoto(storeKey, raw, preset);
      localStorage.removeItem(k);
    } catch (error) {
      console.warn("[photos] kept in the old place:", error.message);
    }
  }
}

export async function _photoRecord(key) {
  return (await dbGet("photos", key))?.dataUrl || null;
}

/** Store a photo that arrived from another phone, exactly as it is. */
export async function _savePhotoRecord(key, dataUrl) {
  if (!/^data:image\/(webp|jpeg|png);base64,/.test(dataUrl)) throw new Error("Not a photo");
  await dbPut("photos", { key, dataUrl, updatedAt: new Date().toISOString() });
  _photoCache.set(key, dataUrl);
}

async function _persistPhoto(key, dataUrl, presetName) {
  const compressed = await compressImageForStorage(dataUrl, presetName);
  const mime = (compressed.match(/^data:([^;]+);/) || [])[1] || "image/jpeg";
  const record = {
    key,
    dataUrl: compressed,
    mime,
    bytes: dataUrlByteLength(compressed),
    updatedAt: new Date().toISOString(),
  };
  await dbPut("photos", record);
  _photoCache.set(key, compressed);
  publishPhoto(key);
  return compressed;
}

export function getItemPhoto(itemId) {
  const key = _photoKey("item", itemId);
  if (_photoCache.has(key)) return _photoCache.get(key);
  return localStorage.getItem("item_photo_" + itemId) || null;
}

export async function setItemPhoto(itemId, dataUrl) {
  if (!dataUrl) return;
  try {
    await _persistPhoto(_photoKey("item", itemId), dataUrl, "item");
    localStorage.removeItem("item_photo_" + itemId);
  } catch (e) {
    console.warn("[setItemPhoto]", e);
    try {
      const compressed = await compressImageForStorage(dataUrl, "item");
      localStorage.setItem("item_photo_" + itemId, compressed);
      _photoCache.set(_photoKey("item", itemId), compressed);
    } catch (_) {
      toast("Storage full - photo not saved", "err");
    }
  }
}

export async function removeItemPhoto(itemId, { share = true, fbId } = {}) {
  const shared = share && (fbId || (db && (await dbGet("items", itemId))?.fbId));
  if (shared) publishPhotoRemoved(shared).catch((error) => console.error("[settings] photo removal not shared", error));
  const key = _photoKey("item", itemId);
  _photoCache.delete(key);
  localStorage.removeItem("item_photo_" + itemId);
  if (db && db.objectStoreNames.contains("photos")) {
    try {
      await dbDelete("photos", key);
    } catch (_) {
      /* intentionally ignored */
    }
  }
}

export function getWishPhoto(wishId) {
  const key = _photoKey("wish", wishId);
  if (_photoCache.has(key)) return _photoCache.get(key);
  return localStorage.getItem("wish_photo_" + wishId) || null;
}

export async function removeWishPhoto(wishId) {
  const key = _photoKey("wish", wishId);
  _photoCache.delete(key);
  localStorage.removeItem("wish_photo_" + wishId);
  if (db && db.objectStoreNames.contains("photos")) {
    try {
      await dbDelete("photos", key);
    } catch (_) {
      /* intentionally ignored */
    }
  }
}

export function clearAllPhotoCache() {
  _photoCache.clear();
}
