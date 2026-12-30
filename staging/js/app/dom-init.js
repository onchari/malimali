// Set-up that needs the page to be parsed.

import { initCleanNumericInputs } from "../ui/validation.js?build=80e509788720";
import { closePhotoLightbox, initPhotoViewers } from "../ui/photo-viewer.js?build=80e509788720";
import { setLoginReady } from "../auth/session.js?build=80e509788720";
import { closeProfileSheet } from "../auth/user-menu.js?build=80e509788720";
import { _appDbReady } from "./bootstrap.js?build=80e509788720";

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
