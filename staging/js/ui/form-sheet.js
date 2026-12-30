// The one pop-up form used to add or change a record.

import { askYesNo } from "./ask.js?build=f2f2b6aaa7da";
import { escapeHtml } from "../core/format.js?build=f2f2b6aaa7da";
import { toast } from "./dom.js?build=f2f2b6aaa7da";
import { once } from "./once.js?build=f2f2b6aaa7da";

let openForm = null;

function fieldHtml(field, value) {
  const id = "form-" + field.name;
  const shown = value ?? field.value ?? "";
  const attrs = `id="${id}" name="${field.name}"${field.required ? " required" : ""}${field.disabled ? " disabled" : ""}`;
  let input;
  if (field.type === "select")
    input = `<select ${attrs}>${field.options
      .map((option) => {
        const [key, text] = Array.isArray(option) ? option : [option, option];
        return `<option value="${escapeHtml(key)}"${String(key) === String(shown) ? " selected" : ""}>${escapeHtml(text)}</option>`;
      })
      .join("")}</select>`;
  else if (field.type === "textarea") input = `<textarea ${attrs} rows="3" maxlength="500">${escapeHtml(shown)}</textarea>`;
  else if (field.type === "checkbox")
    return `<label class="form-field is-check"><input type="checkbox" ${attrs}${shown ? " checked" : ""} /> <span>${escapeHtml(field.label)}</span></label>`;
  else
    input = `<input type="${field.type === "money" ? "number" : field.type || "text"}" ${attrs} value="${escapeHtml(shown)}"${
      field.type === "money" ? ' min="0" step="0.01" inputmode="decimal"' : field.type === "number" ? ' step="1" inputmode="numeric"' : ' maxlength="' + (field.max || 120) + '"'
    } placeholder="${escapeHtml(field.placeholder || "")}" autocomplete="off" />`;
  return `<div class="form-field${field.wide ? " is-wide" : ""}"><label class="form-label" for="${id}">${escapeHtml(field.label)}${field.required ? ' <span class="add-required">*</span>' : ""}</label>${input}${field.hint ? `<small class="add-hint">${escapeHtml(field.hint)}</small>` : ""}</div>`;
}

/** `cancel` runs when the form is closed without saving.
 * fields: [{ name, label, type, options, required, hint, wide }]. `save(values)` may throw a message. */
export function showFormSheet({ title, note = "", fields, values = {}, button = "Save", save, remove, cancel }) {
  openForm?.cancel?.();
  openForm = { fields, save, remove, cancel };
  const sheet = document.getElementById("form-sheet");
  document.getElementById("form-sheet-title").textContent = title;
  document.getElementById("form-sheet-body").innerHTML = `${note ? `<p class="page-desc">${escapeHtml(note)}</p>` : ""}
    <form class="form-grid" data-submit="event.preventDefault(); submitFormSheet()" novalidate>${fields.map((field) => fieldHtml(field, values[field.name])).join("")}
      <p class="form-error" id="form-sheet-error" role="alert" hidden></p>
      <div class="form-actions">${remove ? '<button type="button" class="btn btn-danger" data-click="removeFromFormSheet()">Delete</button>' : ""}
        <button type="button" class="btn" data-click="closeFormSheet()">Cancel</button>
        <button type="submit" class="btn btn-filled">${escapeHtml(button)}</button></div></form>`;
  sheet.classList.add("open");
  document.querySelector("#form-sheet-body :is(input, select, textarea):not(:disabled)")?.focus();
}

/** Ask someone to type `word` before something that cannot be undone. Resolves true or false. */
export function confirmByTyping({ title, note, word, button }) {
  return new Promise((resolve) =>
    showFormSheet({
      title,
      note,
      button,
      fields: [{ name: "word", label: `Type ${word} to go on`, required: true, wide: true }],
      async save({ word: typed }) {
        if (typed.toUpperCase() !== word) throw new Error(`Type ${word} exactly, or choose Cancel`);
        resolve(true);
      },
      cancel: () => resolve(false),
    }),
  );
}

/** Ask for one short text, or null when it is cancelled. */
export function askText({ title, label, value = "", note = "", button = "Save", required = true, type = "text" }) {
  return new Promise((resolve) =>
    showFormSheet({
      title,
      note,
      button,
      fields: [{ name: "text", label, value, required, type, wide: true }],
      save: async ({ text }) => resolve(text),
      cancel: () => resolve(null),
    }),
  );
}

function closeFormSheet(saved = false) {
  document.getElementById("form-sheet").classList.remove("open");
  if (!saved) openForm?.cancel?.();
  openForm = null;
}

function formProblem(message, field) {
  const box = document.getElementById("form-sheet-error");
  box.textContent = message;
  box.hidden = false;
  const input = field && document.getElementById("form-" + field);
  input?.setAttribute("aria-invalid", "true");
  input?.focus();
}

async function submitFormSheet() {
  // Each form is saved once, but saving one may open another and wait for it.
  if (!openForm || openForm.saving) return;
  const form = openForm;
  const { fields, save } = form;
  document.getElementById("form-sheet-error").hidden = true;
  const values = {};
  for (const field of fields) {
    const input = document.getElementById("form-" + field.name);
    input.removeAttribute("aria-invalid");
    const raw = field.type === "checkbox" ? input.checked : input.value.trim();
    if (field.required && raw === "") return formProblem("Enter " + field.label.toLowerCase(), field.name);
    if (field.type === "money" || field.type === "number") {
      if (input.validity.badInput || (raw !== "" && !(Number(raw) >= 0)))
        return formProblem(field.label + " must be 0 or more", field.name);
      if (field.type === "number" && raw !== "" && !Number.isInteger(Number(raw)))
        return formProblem(field.label + " must be a whole number", field.name);
      values[field.name] = raw === "" ? null : Number(raw);
    } else values[field.name] = raw;
  }
  form.saving = true;
  try {
    await save(values);
    // Saving may have opened the next form, which stays.
    if (openForm === form) closeFormSheet(true);
  } catch (error) {
    console.error("[form]", error);
    if (openForm === form) formProblem(error.message || "Could not save");
    else toast(error.message || "Could not save", "err");
  } finally {
    form.saving = false;
  }
}

const removeFromFormSheet = once(async function () {
  if (!openForm?.remove || !(await askYesNo("Delete this? It cannot be undone."))) return;
  try {
    await openForm.remove();
    closeFormSheet(true);
    toast("Deleted", "ok");
  } catch (error) {
    formProblem(error.message);
  }
});

Object.assign(window, {
  closeFormSheet,
  submitFormSheet,
  removeFromFormSheet,
});
