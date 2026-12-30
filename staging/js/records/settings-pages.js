// Business details and what each role may do.

import { escapeHtml } from "../core/format.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { once } from "../ui/once.js?build=80e509788720";
import { refreshUI } from "../ui/refresh.js?build=80e509788720";
import { PERMISSION_NAMES, permissionsOf, requirePermission } from "../auth/access.js?build=80e509788720";
import { ROLE_NAMES, savePermissions } from "../auth/staff-accounts.js?build=80e509788720";
import { LOCK_ID, lockMinutes } from "../auth/idle-lock.js?build=80e509788720";
import { MONEY_LIMITS_ID, moneyLimits } from "../finance/ask-money.js?build=80e509788720";
import { LIMITS_ID, discountLimits, limitFields } from "../sales/approval.js?build=80e509788720";
import { commit } from "../db/commit.js?build=80e509788720";
import { RECORD_STORE, putRecord } from "./store.js?build=80e509788720";
import { businessDetails, saveBusinessDetails } from "../settings/business.js?build=80e509788720";

const GROUPS = [
  ["Shop", [["name", "Shop name"], ["phone", "Phone", "tel"], ["email", "Email", "email"], ["address", "Address or town"], ["taxPin", "KRA PIN"], ["receiptNote", "Words at the end of a receipt"]]],
  ["How customers pay you", [["tillNumber", "Till number"], ["paybill", "Paybill number"], ["paybillAccount", "Paybill account name"]], "Shown on receipts and quotations."],
  ["Money and tax", [["currency", "Currency"], ["taxName", "Tax name"], ["taxRate", "Tax rate (%)", "number"]], "Your prices already include tax. Receipts show how much of the total is tax. Leave the rate at 0 to hide it."],
];

export function renderBusinessForm(box) {
  const shop = businessDetails();
  box.innerHTML = `<form data-submit="event.preventDefault(); saveBusinessForm()">${GROUPS.map(
    ([title, fields, note]) => `<section class="card"><h2 class="card-title">${title}</h2>${note ? `<p class="page-desc">${note}</p>` : ""}<div class="form-grid">${fields
      .map(([name, label, type]) => `<div class="form-field"><label class="form-label" for="biz-${name}">${label}</label><input id="biz-${name}" type="${type || "text"}" value="${escapeHtml(String(shop[name] ?? ""))}"${type === "number" ? ' min="0" max="99" step="0.01"' : ' maxlength="' + (name === "currency" ? 5 : 80) + '"'} /></div>`)
      .join("")}</div></section>`,
  ).join("")}<div class="form-actions"><button type="submit" class="btn btn-filled">Save</button></div></form>`;
}

const saveBusinessForm = once(async function () {
  if (!requirePermission("staff")) return;
  const details = {};
  for (const [, fields] of GROUPS)
    for (const [name] of fields) details[name] = document.getElementById("biz-" + name).value.trim();
  details.taxRate = Number(details.taxRate) || 0;
  if (!details.name) return toast("Enter the shop name", "err");
  if (details.taxRate < 0 || details.taxRate > 99) return toast("The tax rate must be between 0 and 99", "err");
  await saveBusinessDetails(details);
  await refreshUI();
  toast("Saved. Other phones use it after they sync", "ok");
});

const MONEY_LIMITS = [["shortage", "Money short, above this amount", "A manager's PIN is asked when a count finds more than this missing."], ["askDays", "Ask about dates older than (days)", ""], ["managerDays", "Manager agrees to dates older than (days)", ""]];

async function moneyLimitFields() {
  const limits = await moneyLimits();
  return `<section class="card"><h2 class="card-title">Money counts and old dates</h2><div class="form-grid">${MONEY_LIMITS.map(([key, label, hint]) => `<div class="form-field"><label class="form-label" for="money-${key}">${label}</label><input id="money-${key}" type="number" min="0" step="1" inputmode="numeric" value="${limits[key]}" />${hint ? `<small class="add-hint">${hint}</small>` : ""}</div>`).join("")}</div></section>`;
}

export async function renderPermissions(box) {
  const roles = ["user", "clerk"];
  box.innerHTML = `<section class="card"><p class="page-desc">The super user can always do everything.</p><div class="table-scroll"><table class="data-table permission-table"><thead><tr><th>May</th>${roles.map((role) => `<th class="num">${ROLE_NAMES[role]}</th>`).join("")}</tr></thead><tbody>${Object.entries(PERMISSION_NAMES)
    .map(([key, name]) => `<tr><td>${name}</td>${roles.map((role) => `<td class="num"><input type="checkbox" data-role="${role}" value="${key}"${permissionsOf(role).includes(key) ? " checked" : ""} aria-label="${ROLE_NAMES[role]}: ${name}" /></td>`).join("")}</tr>`)
    .join("")}</tbody></table></div></section>${await limitFields(roles, ROLE_NAMES)}${await moneyLimitFields()}<section class="card"><h2 class="card-title">Lock the app</h2><p class="page-desc">After this long without use, a phone asks for the PIN again. The cart and open page are kept.</p><div class="form-grid"><div class="form-field"><label class="form-label" for="lock-minutes">Minutes without use</label><input id="lock-minutes" type="number" min="0" max="720" step="1" inputmode="numeric" value="${await lockMinutes()}" /><small class="add-hint">0 never locks</small></div></div></section><div class="form-actions"><button type="button" class="btn btn-filled" data-click="savePermissionForm()">Save</button></div>`;
}

const savePermissionForm = once(async function () {
  if (!requirePermission("staff")) return;
  const chosen = (role) => [...document.querySelectorAll(`[data-role="${role}"]:checked`)].map((box) => box.value);
  const limits = {};
  for (const role of ["user", "clerk"]) {
    const value = document.getElementById("limit-" + role).value.trim();
    if (value !== "" && !(Number(value) >= 0 && Number(value) <= 100)) return toast("A discount limit is between 0 and 100", "err");
    limits[role] = value === "" ? "" : Number(value);
  }
  const minutes = Number(document.getElementById("lock-minutes").value);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 720) return toast("The minutes must be a whole number from 0 to 720", "err");
  const money = Object.fromEntries(MONEY_LIMITS.map(([key]) => [key, document.getElementById("money-" + key).value.trim()]));
  if (Object.values(money).some((value) => value !== "" && !(Number(value) >= 0))) return toast("Money limits must be 0 or more", "err");
  // Everything was checked, so all of it is saved together.
  const known = await discountLimits();
  const changed = minutes !== (await lockMinutes());
  await commit([RECORD_STORE], async (t) => {
    if (changed) await putRecord(t, { id: LOCK_ID, minutes });
    if (["user", "clerk"].some((role) => (known[role] ?? "") !== limits[role])) await putRecord(t, { ...known, ...limits, id: LIMITS_ID });
    await putRecord(t, { ...money, id: MONEY_LIMITS_ID });
  });
  await savePermissions({ user: chosen("user"), clerk: chosen("clerk") });
  toast("Saved. Other phones use it after they sync", "ok");
});

Object.assign(window, { saveBusinessForm, savePermissionForm });
