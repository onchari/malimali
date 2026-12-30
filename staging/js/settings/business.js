// The shop's own details: shown on receipts, quotations, lists and the top bar.

import { setCurrency } from "../core/config.js?build=bd037c5a621a";
import { publishSetting } from "./shared-settings.js?build=bd037c5a621a";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=bd037c5a621a";

export const KEY_BUSINESS = "mg_business";
const DEFAULT_BUSINESS = Object.freeze({
  name: "Mandela General Stores",
  phone: "",
  email: "",
  address: "",
  taxPin: "",
  receiptNote: "Thank you!",
  currency: "KES",
  taxName: "VAT",
  taxRate: 0,
  tillNumber: "",
  paybill: "",
  paybillAccount: "",
});

export function businessDetails() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY_BUSINESS) || "{}");
    return { ...DEFAULT_BUSINESS, ...Object.fromEntries(Object.entries(saved).filter(([, value]) => value != null && value !== "")) };
  } catch (_) {
    return { ...DEFAULT_BUSINESS };
  }
}

/** Put the saved details to use on this phone. */
export function applyBusinessDetails() {
  const shop = businessDetails();
  setCurrency(shop.currency);
  for (const element of document.querySelectorAll(".header-brand-name, .nav-brand span, .login-name"))
    element.textContent = shop.name;
}

export async function saveBusinessDetails(details) {
  localStorage.setItem(KEY_BUSINESS, JSON.stringify(details));
  applyBusinessDetails();
  await publishSetting("business");
}

/** Prices include tax, so this is the part of a total that is tax. */
export function taxInside(total) {
  const rate = Number(businessDetails().taxRate) || 0;
  return rate > 0 ? Math.round((total - total / (1 + rate / 100)) * 100) / 100 : 0;
}
