// Unit choice on the item form.

import { getActiveUnits } from "../settings/units.js?build=39bb78c9011d";

export function renderItemUnitOptions(preferredUnit) {
  const valueInput = document.getElementById("f-unit");
  const picker = document.getElementById("f-unit-picker");
  if (!valueInput || !picker) return;

  const activeUnits = getActiveUnits();
  const selectedUnit = preferredUnit || valueInput.value;
  picker.replaceChildren();
  if (!activeUnits.length) {
    valueInput.value = "";
    const empty = document.createElement("span");
    empty.className = "item-unit-empty";
    empty.textContent = "No active units";
    picker.appendChild(empty);
    return;
  }

  const currentUnit = activeUnits.some((unit) => unit.abbr === selectedUnit)
    ? selectedUnit
    : activeUnits[0].abbr;
  valueInput.value = currentUnit;
  activeUnits.forEach((unit) => {
    const card = document.createElement("label");
    const selected = unit.abbr === currentUnit;
    card.className = "item-unit-card" + (selected ? " is-selected" : "");
    card.title = unit.name;

    const radio = document.createElement("input");
    radio.className = "item-unit-radio";
    radio.type = "radio";
    radio.name = "f-unit-option";
    radio.value = unit.abbr;
    radio.checked = selected;
    radio.setAttribute("aria-label", unit.name);
    radio.addEventListener("change", () => selectItemUnit(unit.abbr));

    const abbr = document.createElement("span");
    abbr.textContent = unit.abbr;
    card.append(radio, abbr);
    picker.appendChild(card);
  });
}

function selectItemUnit(abbr) {
  const valueInput = document.getElementById("f-unit");
  const picker = document.getElementById("f-unit-picker");
  if (!valueInput || !picker) return;
  if (!getActiveUnits().some((unit) => unit.abbr === abbr)) return;

  valueInput.value = abbr;
  picker.querySelectorAll(".item-unit-radio").forEach((radio) => {
    const selected = radio.value === abbr;
    radio.checked = selected;
    radio.closest(".item-unit-card")?.classList.toggle("is-selected", selected);
  });
}
