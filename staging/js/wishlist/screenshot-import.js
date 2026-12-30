// Imports screenshots from the clipboard into the wishlist.

import { toast } from "../ui/dom.js?build=39bb78c9011d";
import { pasteImageFromClipboard } from "../ui/image-picker.js?build=39bb78c9011d";
import {
  compressImageFile,
  compressImageForStorage,
} from "../photos/photo-store.js?build=39bb78c9011d";
import { _activeInventoryTab } from "../inventory/navigation.js?build=39bb78c9011d";
import {
  _wishFormPhotoData,
  setWishFormPhotoData,
  updateWishPhotoPreview,
} from "./photo.js?build=39bb78c9011d";

async function _wishImageBlobToStorage(blob, preset) {
  if (!blob || !blob.size) return null;
  const type = blob.type || "image/png";
  const rough = await compressImageFile(
    new File([blob], "screenshot.jpg", { type }),
    960,
    0.82,
  );
  return compressImageForStorage(rough, preset);
}

export async function _readWishImageFromClipboardItems(items, preset) {
  for (const item of items) {
    const types =
      item.types && item.types.length
        ? [...item.types]
        : ["image/png", "image/jpeg", "image/webp"];
    for (const type of types) {
      if (!type.startsWith("image/")) continue;
      try {
        const blob = await item.getType(type);
        const dataUrl = await _wishImageBlobToStorage(blob, preset);
        if (dataUrl) return dataUrl;
      } catch (_) {
        /* try next type */
      }
    }
  }
  return null;
}

function _isWishlistVisible() {
  const inv = document.getElementById("page-inventory");
  if (
    inv &&
    inv.classList.contains("active") &&
    _activeInventoryTab === "wishlist"
  )
    return true;
  const wp = document.getElementById("page-wishlist");
  return !!(wp && wp.classList.contains("active"));
}

function cancelWishClipboardScreenshotWait() {
  if (!_wishClipboardPastePending) return;
  document.removeEventListener(
    "visibilitychange",
    _wishClipboardPastePending.onVis,
  );
  window.removeEventListener("focus", _wishClipboardPastePending.onFocus);
  window.removeEventListener("pageshow", _wishClipboardPastePending.onPageShow);
  document.removeEventListener("paste", _wishClipboardPastePending.onPaste, true);
  if (_wishClipboardPastePending.retryTimers) {
    _wishClipboardPastePending.retryTimers.forEach((id) => clearTimeout(id));
  }
  if (_wishClipboardPastePending.timeoutId)
    clearTimeout(_wishClipboardPastePending.timeoutId);
  const el = document.getElementById("clipboard-wait-overlay");
  if (el) el.remove();
  _wishClipboardPastePending = null;
}

function _updateWishClipboardWaitOverlay(state) {
  const el = document.getElementById("clipboard-wait-overlay");
  if (!el) return;
  const importBtn = el.querySelector("#clipboard-wait-import-btn");
  const text = el.querySelector(".clipboard-wait-text");
  if (state === "ready") {
    if (importBtn) importBtn.classList.add("pulse");
    if (text)
      text.textContent =
        "You're back - tap Import now to attach the screenshot.";
  } else if (state === "waiting") {
    if (importBtn) importBtn.classList.remove("pulse");
    if (text)
      text.innerHTML =
        "Open another app, take your screenshot, tap <strong>Done</strong> or <strong>Complete</strong>, then switch back here.";
  }
}

function _showWishClipboardWaitOverlay() {
  let el = document.getElementById("clipboard-wait-overlay");
  if (el) {
    _updateWishClipboardWaitOverlay("waiting");
    return el;
  }
  el = document.createElement("div");
  el.id = "clipboard-wait-overlay";
  el.className = "clipboard-wait-overlay";
  el.innerHTML =
    '<div class="clipboard-wait-card">' +
    '<div class="clipboard-wait-icon"><i class="fa-solid fa-paste"></i></div>' +
    '<div class="clipboard-wait-title">Waiting for screenshot</div>' +
    '<p class="clipboard-wait-text">Open another app, take your screenshot, tap <strong>Done</strong> or <strong>Complete</strong>, then switch back here.</p>' +
    '<button type="button" class="clipboard-wait-import" id="clipboard-wait-import-btn">Import now</button>' +
    '<button type="button" class="clipboard-wait-gallery" id="clipboard-wait-gallery-btn">Pick from gallery instead</button>' +
    '<button type="button" class="clipboard-wait-cancel" id="clipboard-wait-cancel-btn">Cancel</button>' +
    "</div>";
  el.querySelector("#clipboard-wait-cancel-btn").addEventListener(
    "click",
    () => {
      cancelWishClipboardScreenshotWait();
      toast("Screenshot import cancelled", "ok");
    },
  );
  el.querySelector("#clipboard-wait-import-btn").addEventListener(
    "click",
    () => {
      if (_wishClipboardPastePending && _wishClipboardPastePending.tryImport) {
        _wishClipboardPastePending.tryImport(true);
      }
    },
  );
  el.querySelector("#clipboard-wait-gallery-btn").addEventListener(
    "click",
    () => {
      const pending = _wishClipboardPastePending;
      if (!pending) return;
      const preset = pending.opts.photoPreset || "item";
      const onPick = pending.opts.onPick;
      cancelWishClipboardScreenshotWait();
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const rough = await compressImageFile(file, 960, 0.82);
          const dataUrl = await compressImageForStorage(rough, preset);
          if (onPick) await onPick(dataUrl);
          toast("Photo attached", "ok");
        } catch (_) {
          toast("Could not load image", "err");
        }
      };
      input.click();
    },
  );
  document.body.appendChild(el);
  return el;
}

async function _completeWishScreenshotImport(dataUrl) {
  if (!dataUrl || !_wishClipboardPastePending) return false;
  const onPick = _wishClipboardPastePending.opts.onPick;
  cancelWishClipboardScreenshotWait();
  if (onPick) await onPick(dataUrl);
  toast("Screenshot imported", "ok");
  return true;
}

export function startWishlistClipboardScreenshotImport(opts) {
  cancelWishClipboardScreenshotWait();
  const pickOpts = {
    photoPreset: opts.photoPreset || "item",
    onPick: opts.onPick,
  };

  _showWishClipboardWaitOverlay();

  let importing = false;
  async function tryImport(fromUserTap) {
    if (!_wishClipboardPastePending || importing) return false;
    importing = true;
    try {
      const dataUrl = await pasteImageFromClipboard({
        silent: !fromUserTap,
        photoPreset: pickOpts.photoPreset,
      });
      if (dataUrl) {
        await _completeWishScreenshotImport(dataUrl);
        return true;
      }
      if (fromUserTap) {
        toast(
          "No screenshot in clipboard - try Gallery or take the screenshot again",
          "err",
        );
      }
      return false;
    } finally {
      importing = false;
    }
  }

  async function tryImportFromPasteEvent(e) {
    if (!_wishClipboardPastePending || importing) return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items || !items.length) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.type || item.type.indexOf("image") === -1) continue;
      e.preventDefault();
      const file = item.getAsFile();
      if (!file) continue;
      importing = true;
      try {
        const dataUrl = await _wishImageBlobToStorage(file, pickOpts.photoPreset);
        if (dataUrl) await _completeWishScreenshotImport(dataUrl);
      } finally {
        importing = false;
      }
      return;
    }
  }

  const retryDelays = [200, 600, 1200, 2200];
  const retryTimers = [];

  const onReturn = () => {
    if (document.visibilityState && document.visibilityState !== "visible")
      return;
    _updateWishClipboardWaitOverlay("ready");
    retryTimers.forEach((id) => clearTimeout(id));
    retryDelays.forEach((ms) => {
      retryTimers.push(
        setTimeout(() => {
          if (_wishClipboardPastePending) tryImport(false);
        }, ms),
      );
    });
  };

  const onPaste = (e) => {
    tryImportFromPasteEvent(e);
  };

  _wishClipboardPastePending = {
    opts: pickOpts,
    tryImport,
    onVis: onReturn,
    onFocus: onReturn,
    onPageShow: onReturn,
    onPaste,
    retryTimers,
    timeoutId: setTimeout(
      () => {
        if (_wishClipboardPastePending) {
          cancelWishClipboardScreenshotWait();
          toast("Screenshot import timed out", "err");
        }
      },
      10 * 60 * 1000,
    ),
  };

  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("focus", onReturn);
  window.addEventListener("pageshow", onReturn);
  document.addEventListener("paste", onPaste, true);

  tryImport(false).then((imported) => {
    if (imported || !_wishClipboardPastePending) return;
    toast("Take screenshot in another app, then return here", "ok");
  });
}

export function initWishlistScreenshotWatch() {
  if (_wishlistScreenshotWatchOn) return;
  _wishlistScreenshotWatchOn = true;
  const delays = [300, 900, 1800];
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!_isWishlistVisible() || _wishClipboardPastePending || _wishFormPhotoData)
      return;
    delays.forEach((ms) => {
      setTimeout(async () => {
        if (
          !_isWishlistVisible() ||
          _wishClipboardPastePending ||
          _wishFormPhotoData
        )
          return;
        const dataUrl = await pasteImageFromClipboard({
          silent: true,
          photoPreset: "wish",
        });
        if (!dataUrl) return;
        setWishFormPhotoData(dataUrl);
        updateWishPhotoPreview();
        toast("Screenshot imported to wishlist", "ok");
      }, ms);
    });
  });
}

let _wishClipboardPastePending = null;
let _wishlistScreenshotWatchOn = false;
