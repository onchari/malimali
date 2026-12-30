// Camera, gallery and clipboard image picker.

import { escapeHtml } from "../core/format.js?build=01bb3a137a77";
import { toast } from "./dom.js?build=01bb3a137a77";
import {
  compressImageFile,
  compressImageForStorage,
} from "../photos/photo-store.js?build=01bb3a137a77";
import {
  _readImageFromClipboardItems,
  startClipboardScreenshotImport,
} from "./screenshot-import.js?build=01bb3a137a77";

function _closeImagePickerSheet() {
  const el = document.getElementById("image-picker-sheet");
  if (el) el.remove();
}

export async function pasteImageFromClipboard(options) {
  const silent = options && options.silent;
  const preset = (options && options.photoPreset) || "item";

  if (navigator.clipboard && navigator.clipboard.read) {
    try {
      const items = await navigator.clipboard.read();
      const dataUrl = await _readImageFromClipboardItems(items, preset);
      if (dataUrl) return dataUrl;
    } catch (e) {
      console.warn("[clipboard]", e);
      if (!silent) {
        if (e.name === "NotAllowedError") {
          toast("Tap Import now to allow clipboard access", "err");
        } else {
          toast(
            "Could not read clipboard - tap Import now or use Gallery",
            "err",
          );
        }
      }
      return null;
    }
  } else if (!silent) {
    toast(
      "Clipboard not supported - use Gallery and pick your screenshot",
      "err",
    );
  }

  if (!silent) toast("No image in clipboard yet", "err");
  return null;
}
window.pasteImageFromClipboard = pasteImageFromClipboard;

export function showImagePickerSheet(opts) {
  _closeImagePickerSheet();
  const title = opts.title || "Add photo";
  const sheet = document.createElement("div");
  sheet.id = "image-picker-sheet";
  sheet.style.cssText =
    "position:fixed;inset:0;z-index:9999;background:var(--scrim);display:flex;align-items:flex-end;justify-content:center;";
  sheet.onclick = (e) => {
    if (e.target === sheet) _closeImagePickerSheet();
  };
  const btnStyle =
    "width:100%;padding:14px;border-radius:var(--radius-md);font-size:var(--text-md);font-weight:600;cursor:pointer;font-family:var(--font);margin-bottom:8px;border:none;";
  sheet.innerHTML =
    '<div style="background:var(--surface);border-radius:var(--radius-xl) var(--radius-xl) 0 0;width:100%;max-width:520px;padding:24px 16px 32px;" data-click="event.stopPropagation()">' +
    '<div style="font-size:var(--text-md);font-weight:600;color:var(--on-surface);margin-bottom:8px;text-align:center;">' +
    escapeHtml(title) +
    "</div>" +
    '<div style="font-size:var(--text-xs);color:var(--on-surface-variant);text-align:center;margin-bottom:16px;line-height:1.4;">Take a photo, pick from gallery, or screenshot in another app and return here to import.</div>' +
    '<button type="button" data-src="camera" style="' +
    btnStyle +
    'background:var(--primary);color:var(--on-primary);">Take photo</button>' +
    '<button type="button" data-src="gallery" style="' +
    btnStyle +
    'background:var(--surface-container);color:var(--on-surface);border:1px solid var(--outline-variant);">Choose from gallery</button>' +
    '<button type="button" data-src="clipboard" style="' +
    btnStyle +
    'background:var(--surface-container);color:var(--on-surface);border:1px solid var(--outline-variant);">Screenshot from another app</button>' +
    (opts.onRemove ? '<button type="button" data-src="remove" style="' + btnStyle + 'background:none;color:var(--error);border:1px solid var(--error);">Remove the photo</button>' : "") +
    '<button type="button" data-src="cancel" style="width:100%;padding:12px;background:transparent;color:var(--on-surface-variant);border:none;font-size:var(--text-md);cursor:pointer;font-family:var(--font);">Cancel</button>' +
    "</div>";
  sheet.querySelectorAll("button[data-src]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const src = btn.getAttribute("data-src");
      if (src === "cancel") {
        _closeImagePickerSheet();
        return;
      }
      if (src === "remove") {
        _closeImagePickerSheet();
        return opts.onRemove();
      }
      if (src === "clipboard") {
        startClipboardScreenshotImport(opts);
        _closeImagePickerSheet();
        return;
      }
      _closeImagePickerSheet();
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      if (src === "camera") input.capture = "environment";
      input.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const rough = await compressImageFile(file, 960, 0.82);
          const dataUrl = await compressImageForStorage(
            rough,
            opts.photoPreset || "item",
          );
          if (opts.onPick) opts.onPick(dataUrl, { fileName: file.name || "" });
        } catch (err) {
          toast("Could not load image", "err");
        }
      };
      input.click();
    });
  });
  document.body.appendChild(sheet);
}
window.showImagePickerSheet = showImagePickerSheet;
