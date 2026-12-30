// Finds a product by its exact code: typed, read by a scanner that types and
// presses Enter, or read by the phone's camera.

import { toast } from "../ui/dom.js?build=3d98d81207b7";
import { once } from "../ui/once.js?build=3d98d81207b7";
import { requirePermission } from "../auth/access.js?build=3d98d81207b7";
import { openSheet } from "../inventory/item-detail.js?build=3d98d81207b7";
import { onInventorySearch } from "../inventory/stock-filters.js?build=3d98d81207b7";
import { activeItems } from "../inventory/catalog-state.js?build=3d98d81207b7";

const plain = (code) => String(code || "").trim().toUpperCase();

/** Put the product with this code in the cart. True when exactly one has it. */
export async function sellByCode(code) {
  if (!plain(code)) return false;
  const found = (await activeItems()).filter((item) => plain(item.code) === plain(code));
  if (found.length !== 1) return false;
  // Shoes need a size, which only a person can choose.
  if (found[0].isShoe) openSheet(found[0].id);
  else await window.addProductToCart(found[0].id);
  return true;
}

/** Enter in the sell search. */
export async function sellTypedCode(input) {
  if (!(await sellByCode(input.value))) return false;
  input.value = "";
  onInventorySearch("", input);
  return true;
}

let camera = null;
let searching = 0;

function stopScan() {
  clearTimeout(searching);
  camera?.getTracks().forEach((track) => track.stop());
  camera = null;
  document.getElementById("scan-sheet").classList.remove("open");
}

async function lookForCode(video, detector) {
  if (!camera) return;
  const [code] = video.readyState >= 2 ? await detector.detect(video).catch(() => []) : [];
  if (!code || !camera) {
    searching = setTimeout(() => lookForCode(video, detector), 200);
    return;
  }
  stopScan();
  navigator.vibrate?.(60);
  if (!(await sellByCode(code.rawValue))) toast("No product has the code " + code.rawValue, "err");
}

// However the sheet closes: Close, Escape, Back or a tap beside it.
document.addEventListener("sheet-changed", ({ detail: { sheet, open } }) => {
  if (sheet.id === "scan-sheet" && !open && camera) stopScan();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && camera) stopScan();
});

const startScan = once(async function () {
  if (!requirePermission("sell")) return;
  try {
    const known = await window.BarcodeDetector.getSupportedFormats();
    const formats = ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "qr_code"].filter((format) => known.includes(format));
    camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const video = document.getElementById("scan-video");
    video.srcObject = camera;
    document.getElementById("scan-sheet").classList.add("open");
    await video.play();
    lookForCode(video, new window.BarcodeDetector({ formats }));
  } catch (error) {
    stopScan();
    toast(error.name === "NotAllowedError" ? "Allow the camera in the browser's settings to scan" : "The camera could not start: " + error.message, "err");
  }
});

/** The button shows only where the browser can read codes. */
export function showScanButton() {
  const button = document.getElementById("scan-button");
  if (button) button.hidden = !("BarcodeDetector" in window && navigator.mediaDevices);
}
showScanButton();

Object.assign(window, {
  startScan,
  stopScan,
});
