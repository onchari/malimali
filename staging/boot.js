// Runs before the page is drawn: the theme, whether the sign-in page shows, and
// errors that happen before the app has started.

(function () {
  try {
    let theme = localStorage.getItem("mg_theme");
    if (theme !== "light" && theme !== "dark")
      theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.sidebar = localStorage.getItem("mg_sidebar") || "open";
  } catch (error) {
    console.warn("[boot] theme not restored", error);
  }
})();

// Pre-check session before page renders - prevents login screen flash
(function () {
  try {
    const place = "mg_storage_prefix:" + location.pathname.replace(/[^/]*$/, "");
    const KEY = (localStorage.getItem(place) || "") + "mg_session"; // see js/core/phone-storage.js
    const saved = localStorage.getItem(KEY);
    if (saved) {
      const data = JSON.parse(saved);
      const TTL = 12 * 60 * 60 * 1000; // same as js/auth/session-seal.js
      const ok =
        data.username && data.seal && Date.now() - data.ts < TTL;
      if (ok) {
        // Valid session - keep login screen hidden (it's already display:none)
        // checkSession() in js/auth/session.js will do the full restore
        return;
      }
    }
    // No valid session - show login screen immediately
    document.addEventListener("DOMContentLoaded", function () {
      const ls = document.getElementById("login-screen");
      if (ls) ls.style.display = "flex";
    });
  } catch (error) {
    console.warn("[boot] session not checked", error);
  }
})();

// Global error catcher - shows errors on login screen
window.onerror = function (msg, src, line, col, err) {
  const dbg = document.getElementById("login-debug");
  if (dbg) {
    dbg.style.display = "block";
    dbg.textContent = "JS Error: " + msg + " (line " + line + ")";
  }
  console.error("[GLOBAL ERROR]", msg, src, line, col, err);
  return false;
};
