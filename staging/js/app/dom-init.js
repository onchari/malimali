// Set-up that needs the page to be parsed.

import { initCleanNumericInputs } from "../ui/validation.js?build=f2f2b6aaa7da";
import { closePhotoLightbox, initPhotoViewers } from "../ui/photo-viewer.js?build=f2f2b6aaa7da";
import { setLoginReady } from "../auth/session.js?build=f2f2b6aaa7da";
import { closeProfileSheet } from "../auth/user-menu.js?build=f2f2b6aaa7da";
import { _appDbReady } from "./bootstrap.js?build=f2f2b6aaa7da";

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
