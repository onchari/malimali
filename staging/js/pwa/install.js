// Add-to-home-screen banner.

import { toast } from "../ui/dom.js?build=bd037c5a621a";
import { _skipServiceWorkerOnLocal } from "./service-worker.js?build=bd037c5a621a";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=bd037c5a621a";

let deferredInstallPrompt = null;

// ── INSTALL PROMPT (Add to Home Screen) ─────────────────────────────────

function detectBrowser() {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("samsungbrowser")) return "samsung";
  if (ua.includes("firefox") || ua.includes("fxios")) return "firefox";
  if (ua.includes("edg/")) return "edge";
  if (ua.includes("chrome") || ua.includes("crios")) return "chrome";
  if (ua.includes("safari") && !ua.includes("chrome")) return "safari";
  return "chrome"; // default to chrome steps
}

function getInstallSteps() {
  const browser = detectBrowser();
  const steps = {
    samsung: [
      "1. Tap the <strong>⋮ menu</strong> at the top right",
      '2. Tap <strong>"Add page to"</strong> to <strong>"Home screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    firefox: [
      "1. Tap the <strong>⋮ menu</strong> at the top right",
      '2. Tap <strong>"Install"</strong> or <strong>"Add to Home Screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    safari: [
      "1. Tap the <strong>Share button ↑</strong> at the bottom",
      '2. Scroll down to tap <strong>"Add to Home Screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    chrome: [
      "1. Tap the <strong>⋮ menu</strong> at the top right",
      '2. Tap <strong>"Add to Home screen"</strong> or <strong>"Install app"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    edge: [
      "1. Tap the <strong>... menu</strong> at the bottom",
      '2. Tap <strong>"Add to phone"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    other: [
      "1. Open your <strong>browser menu</strong>",
      '2. Look for <strong>"Add to Home Screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
  };
  return steps[browser] || steps.other;
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!window.matchMedia("(display-mode: standalone)").matches) {
    setTimeout(showInstallBanner, 2000);
  }
});

window.addEventListener("appinstalled", () => {
  hideInstallBanner();
  toast("App installed on home screen!", "ok");
  deferredInstallPrompt = null;
});

function showInstallBanner() {
  if (_skipServiceWorkerOnLocal) return;
  if (localStorage.getItem("install_dismissed")) return;
  if (window.matchMedia("(display-mode: standalone)").matches) return;
  const banner = document.getElementById("install-banner");
  if (!banner) return;

  // Show native button if Chrome prompt available
  if (deferredInstallPrompt) {
    document.getElementById("install-native").style.display = "block";
  }

  // Always show manual steps for the detected browser
  const steps = getInstallSteps();
  document.getElementById("install-steps-content").innerHTML = steps
    .map((s) => "<div>" + s + "</div>")
    .join("");

  banner.style.display = "block";
}

function hideInstallBanner() {
  const banner = document.getElementById("install-banner");
  if (banner) banner.style.display = "none";
}

export async function triggerInstall() {
  try {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const result = await deferredInstallPrompt.userChoice;
      if (result.outcome === "accepted") {
        hideInstallBanner();
        localStorage.setItem("install_dismissed", "1");
      }
      deferredInstallPrompt = null;
    }
  } catch (e) {
    console.error("[triggerInstall]", e);
    toast("Error: " + e.message, "err");
  }
}

export function dismissInstall(permanent) {
  hideInstallBanner();
  if (permanent) localStorage.setItem("install_dismissed", "1");
}

// Show install banner on load if not already installed and not dismissed
setTimeout(() => {
  if (
    !window.matchMedia("(display-mode: standalone)").matches &&
    !localStorage.getItem("install_dismissed")
  ) {
    showInstallBanner();
  }
}, 3000);
