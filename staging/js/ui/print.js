// Prints one document (list, quotation, labels) without the app around it.

import { escapeHtml } from "../core/format.js?build=01bb3a137a77";
import { businessDetails } from "../settings/business.js?build=01bb3a137a77";

export function printDocument(html, { heading = true } = {}) {
  let area = document.getElementById("print-area");
  if (!area) {
    area = document.createElement("div");
    area.id = "print-area";
    document.body.appendChild(area);
  }
  const shop = businessDetails();
  area.innerHTML =
    (heading
      ? `<header class="print-head"><strong>${escapeHtml(shop.name)}</strong><span>${escapeHtml([shop.address, shop.phone, shop.taxPin && "PIN " + shop.taxPin].filter(Boolean).join(" · "))}</span></header>`
      : "") + html;
  document.body.classList.add("printing-area");
  window.addEventListener("afterprint", () => document.body.classList.remove("printing-area"), { once: true });
  window.print();
}
