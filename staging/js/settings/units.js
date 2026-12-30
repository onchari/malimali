// Units of measurement.

import { askYesNo } from "../ui/ask.js?build=51b86018488d";
import { publishSetting } from "./shared-settings.js?build=51b86018488d";
import { KEY_UNITS } from "../core/config.js?build=51b86018488d";
import { escapeHtml, jsArg } from "../core/format.js?build=51b86018488d";
import { toast } from "../ui/dom.js?build=51b86018488d";
import { renderWishlistUnitOptions } from "../wishlist/suppliers.js?build=51b86018488d";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=51b86018488d";

// ══════════════════════════════════════════════════════════════════
// UNITS OF MEASUREMENT
// ══════════════════════════════════════════════════════════════════

const DEFAULT_UNITS = [
  { abbr: "Pcs", name: "Pieces", active: true },
  { abbr: "Pkt", name: "Packet", active: true },
  { abbr: "Box", name: "Box", active: true },
  { abbr: "Ctn", name: "Carton", active: true },
  { abbr: "Dzn", name: "Dozen", active: true },
  { abbr: "Pr", name: "Pair", active: true },
  { abbr: "Set", name: "Set", active: true },
  { abbr: "Bdl", name: "Bundle", active: false },
  { abbr: "Roll", name: "Roll", active: false },
  { abbr: "Btl", name: "Bottle", active: true },
  { abbr: "Can", name: "Can", active: false },
  { abbr: "Bag", name: "Bag", active: true },
  { abbr: "Sack", name: "Sack", active: false },
  { abbr: "Kg", name: "Kilogram", active: true },
  { abbr: "g", name: "Gram", active: false },
  { abbr: "L", name: "Litre", active: true },
  { abbr: "ml", name: "Millilitre", active: false },
  { abbr: "m", name: "Metre", active: false },
  { abbr: "cm", name: "Centimetre", active: false },
  { abbr: "m²", name: "Square metre", active: false },
  { abbr: "m³", name: "Cubic metre", active: false },
  { abbr: "Hr", name: "Hour", active: false },
  { abbr: "Day", name: "Day", active: false },
];

/** Returns the current units array (from localStorage, or defaults) */
function getUnits() {
  try {
    const saved = localStorage.getItem(KEY_UNITS);
    return saved ? JSON.parse(saved) : [...DEFAULT_UNITS];
  } catch (_) {
    return [...DEFAULT_UNITS];
  }
}

/** Returns only active units */
export function getActiveUnits() {
  return getUnits().filter((u) => u.active);
}
window.getActiveUnits = getActiveUnits;

function _saveUnits(units) {
  localStorage.setItem(KEY_UNITS, JSON.stringify(units));
  publishSetting("units");
}

function toggleUnit(abbr) {
  const units = getUnits();
  const u = units.find((x) => x.abbr === abbr);
  if (u) u.active = !u.active;
  _saveUnits(units);
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
}
window.toggleUnit = toggleUnit;
window.focusUnitName = () => document.getElementById("unit-add-name").focus();

async function resetUnitsToDefault() {
  if (!(await askYesNo("Reset units to the default list?"))) return;
  _saveUnits([...DEFAULT_UNITS]);
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
  toast("Units reset to defaults", "ok");
}
window.resetUnitsToDefault = resetUnitsToDefault;

function addCustomUnit() {
  const abbr = (document.getElementById("unit-add-abbr")?.value || "").trim();
  const name = (document.getElementById("unit-add-name")?.value || "").trim();
  if (!abbr) {
    toast("Enter abbreviation (e.g. Pkt)", "err");
    return;
  }
  if (!name) {
    toast("Enter full name (e.g. Packet)", "err");
    return;
  }
  const units = getUnits();
  if (units.find((u) => u.abbr.toLowerCase() === abbr.toLowerCase())) {
    toast('"' + abbr + '" already exists', "err");
    return;
  }
  units.push({ abbr, name, active: true, custom: true });
  _saveUnits(units);
  document.getElementById("unit-add-abbr").value = "";
  document.getElementById("unit-add-name").value = "";
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
  toast("Unit added", "ok");
}
window.addCustomUnit = addCustomUnit;

async function removeCustomUnit(abbr) {
  if (!(await askYesNo('Remove "' + abbr + '" unit?'))) return;
  const units = getUnits().filter((u) => u.abbr !== abbr);
  _saveUnits(units);
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
}
window.removeCustomUnit = removeCustomUnit;

export function renderUnitsSettings() {
  const container = document.getElementById("units-chip-list");
  if (!container) return;
  const units = getUnits();
  container.innerHTML = units
    .map(
      (u) => `
    <div class="unit-chip ${u.active ? "unit-chip-on" : ""}" data-click="toggleUnit(${jsArg(u.abbr)})">
      <span class="unit-chip-abbr">${escapeHtml(u.abbr)}</span>
      <span class="unit-chip-name">${escapeHtml(u.name)}</span>
      ${u.custom ? `<button type="button" class="unit-chip-del" data-click="event.stopPropagation();removeCustomUnit(${jsArg(u.abbr)})" title="Remove">×</button>` : ""}
    </div>`,
    )
    .join("");
  // Update active count
  const countEl = document.getElementById("units-active-count");
  if (countEl)
    countEl.textContent = units.filter((u) => u.active).length + " active";
}
window.renderUnitsSettings = renderUnitsSettings;
