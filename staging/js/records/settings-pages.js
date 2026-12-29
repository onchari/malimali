// Business details and what each role may do.

import { escapeHtml } from "../core/format.js";
import { toast } from "../ui/dom.js";
import { once } from "../ui/once.js";
import { refreshUI } from "../ui/refresh.js";
import { PERMISSION_NAMES, permissionsOf, requirePermission } from "../auth/access.js";
import { ROLE_NAMES, savePermissions } from "../auth/staff-accounts.js";
import { businessDetails, saveBusinessDetails } from "../settings/business.js";

const GROUPS = [
  ["Shop", [["name", "Shop name"], ["phone", "Phone", "tel"], ["email", "Email", "email"], ["address", "Address or town"], ["taxPin", "KRA PIN"], ["receiptNote", "Words at the end of a receipt"]]],
  ["How customers pay you", [["tillNumber", "Till number"], ["paybill", "Paybill number"], ["paybillAccount", "Paybill account name"]], "Shown on receipts and quotations."],
  ["Money and tax", [["currency", "Currency"], ["taxName", "Tax name"], ["taxRate", "Tax rate (%)", "number"]], "Your prices already include tax. Receipts show how much of the total is tax. Leave the rate at 0 to hide it."],
];

export function renderBusinessForm(box) {
  const shop = businessDetails();
  box.innerHTML = `<form onsubmit="event.preventDefault(); saveBusinessForm()">${GROUPS.map(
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

export function renderPermissions(box) {
  const roles = ["user", "clerk"];
  box.innerHTML = `<section class="card"><p class="page-desc">The super user can always do everything.</p><div class="table-scroll"><table class="data-table permission-table"><thead><tr><th>May</th>${roles.map((role) => `<th class="num">${ROLE_NAMES[role]}</th>`).join("")}</tr></thead><tbody>${Object.entries(PERMISSION_NAMES)
    .map(([key, name]) => `<tr><td>${name}</td>${roles.map((role) => `<td class="num"><input type="checkbox" data-role="${role}" value="${key}"${permissionsOf(role).includes(key) ? " checked" : ""} aria-label="${ROLE_NAMES[role]}: ${name}" /></td>`).join("")}</tr>`)
    .join("")}</tbody></table></div><div class="form-actions"><button type="button" class="btn btn-filled" onclick="savePermissionForm()">Save</button></div></section>`;
}

const savePermissionForm = once(async function () {
  if (!requirePermission("staff")) return;
  const chosen = (role) => [...document.querySelectorAll(`[data-role="${role}"]:checked`)].map((box) => box.value);
  await savePermissions({ user: chosen("user"), clerk: chosen("clerk") });
  toast("Saved. Other phones use it after they sync", "ok");
});

Object.assign(window, { saveBusinessForm, savePermissionForm });
