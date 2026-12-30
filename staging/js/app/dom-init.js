// Set-up that needs the page to be parsed.

import { initCleanNumericInputs } from "../ui/validation.js?build=39bb78c9011d";
import { closePhotoLightbox, initPhotoViewers } from "../ui/photo-viewer.js?build=39bb78c9011d";
import { setLoginReady } from "../auth/session.js?build=39bb78c9011d";
import { closeProfileSheet } from "../auth/user-menu.js?build=39bb78c9011d";
import { _appDbReady } from "./bootstrap.js?build=39bb78c9011d";

function initializeAppDom() {
  setLoginReady(!!_appDbReady);
  initCleanNumericInputs();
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
