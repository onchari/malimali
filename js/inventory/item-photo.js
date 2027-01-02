// Photo controls on the item form and detail sheet.

import { toast } from "../ui/dom.js";
import { showImagePickerSheet } from "../ui/image-picker.js";
import { _photoViewerRegistry } from "../ui/photo-viewer.js";

export function triggerAddPhotoUpload() {
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      _addFormPhotoData = dataUrl;
      _addFormPhotoRemoved = false;
      const photoImg = document.getElementById("add-photo-img");
      const placeholder = document.getElementById("add-photo-placeholder");
      const removeBtn = document.getElementById("add-photo-remove");
      if (photoImg) {
        photoImg.src = _addFormPhotoData;
        photoImg.style.display = "block";
      }
      if (placeholder) placeholder.style.display = "none";
      if (removeBtn) removeBtn.style.display = "block";
      const pv = _photoViewerRegistry.get("add");
      if (pv) requestAnimationFrame(() => pv.reset());
      toast("Photo ready", "ok");
    },
  });
}

export function removeAddPhoto(event) {
  event.stopPropagation();
  _addFormPhotoData = null;
  _addFormPhotoRemoved = true;
  const photoImg = document.getElementById("add-photo-img");
  const placeholder = document.getElementById("add-photo-placeholder");
  const removeBtn = document.getElementById("add-photo-remove");
  if (photoImg) {
    photoImg.src = "";
    photoImg.style.display = "none";
  }
  if (placeholder) placeholder.style.display = "flex";
  if (removeBtn) removeBtn.style.display = "none";
}

export function applyAddFormPhotoPreview(dataUrl) {
  if (!dataUrl) {
    clearAddFormPhoto();
    return;
  }
  _addFormPhotoData = dataUrl;
  _addFormPhotoRemoved = false;
  const photoImg = document.getElementById("add-photo-img");
  const placeholder = document.getElementById("add-photo-placeholder");
  const removeBtn = document.getElementById("add-photo-remove");
  if (photoImg) {
    photoImg.src = dataUrl;
    photoImg.style.display = "block";
  }
  if (placeholder) placeholder.style.display = "none";
  if (removeBtn) removeBtn.style.display = "block";
  const pv = _photoViewerRegistry.get("add");
  if (pv) requestAnimationFrame(() => pv.reset());
}

export function clearAddFormPhoto() {
  _addFormPhotoData = null;
  _addFormPhotoRemoved = false;
  const el = document.getElementById("add-photo-img");
  const ph = document.getElementById("add-photo-placeholder");
  const rb = document.getElementById("add-photo-remove");
  if (el) {
    el.src = "";
    el.style.display = "none";
  }
  if (ph) ph.style.display = "flex";
  if (rb) rb.style.display = "none";
}

// ===== ADD FORM PHOTO =====
export let _addFormPhotoData = null;
export let _addFormPhotoRemoved = false;
