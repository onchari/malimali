// Wishlist photo controls and file-name parsing.

import { _photoViewerRegistry } from "../ui/photo-viewer.js?build=51b86018488d";

export function updateWishPhotoPreview() {
  const photoImg = document.getElementById("wish-photo-img");
  const placeholder = document.getElementById("wish-photo-placeholder");
  const removeBtn = document.getElementById("wish-photo-remove");
  if (_wishFormPhotoData) {
    if (photoImg) {
      photoImg.src = _wishFormPhotoData;
      photoImg.style.display = "block";
    }
    if (placeholder) placeholder.style.display = "none";
    if (removeBtn) removeBtn.style.display = "block";
    const pv = _photoViewerRegistry.get("wish");
    if (pv) requestAnimationFrame(() => pv.reset());
  } else {
    if (photoImg) {
      photoImg.src = "";
      photoImg.style.display = "none";
    }
    if (placeholder) placeholder.style.display = "flex";
    if (removeBtn) removeBtn.style.display = "none";
  }
}

export function clearWishPhotoForm() {
  _wishFormPhotoData = null;
  updateWishPhotoPreview();
}

// ===== WISHLIST PHOTO =====
export let _wishFormPhotoData = null;

// Imported variables are read-only, so other modules change these through setters.
export function setWishFormPhotoData(value) {
  _wishFormPhotoData = value;
  return value;
}
