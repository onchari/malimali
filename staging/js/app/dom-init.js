// Set-up that needs the page to be parsed.

import { initCleanNumericInputs } from "../ui/validation.js";
import { closePhotoLightbox, initPhotoViewers } from "../ui/photo-viewer.js";
import { initWishlistScreenshotWatch } from "../wishlist/screenshot-import.js";
import { setLoginReady } from "../auth/session.js";
import { closeProfileSheet } from "../auth/user-menu.js";
import { _appDbReady } from "./bootstrap.js";

function initializeAppDom() {
  setLoginReady(!!_appDbReady);
  initCleanNumericInputs();
  initWishlistScreenshotWatch();
  initPhotoViewers();
  const ps = document.getElementById("profile-sheet");
  if (ps)
    ps.addEventListener("click", (e) => {
      if (e.target === ps) closeProfileSheet();
    });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePhotoLightbox();
  });
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeAppDom, {
    once: true,
  });
} else {
  setTimeout(initializeAppDom, 0);
}
