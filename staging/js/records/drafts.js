// Unfinished purchases, quotations and transfers. They stay on this phone
// until they are saved, so opening another page does not lose them.

import { KEY_DRAFT } from "../core/config.js?build=51b86018488d";
import { currentUser } from "../auth/session.js?build=51b86018488d";
import { editedLines, setEditorLines } from "./line-editor.js?build=51b86018488d";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=51b86018488d";

const KEEP_DAYS = 7;
let open = null;

const keyOf = (page) => KEY_DRAFT + currentUser.username + ":" + page;
const fieldsOf = (box) => [...box.querySelectorAll("input[id], select[id], textarea[id]")].filter((field) => field.type !== "search");

function draftContent(box) {
  return JSON.stringify({ fields: Object.fromEntries(fieldsOf(box).map((field) => [field.id, field.value])), lines: editedLines() });
}

function readDraft(key) {
  try {
    const draft = JSON.parse(localStorage.getItem(key));
    return draft && Date.now() - draft.at < KEEP_DAYS * 86400000 ? draft : null;
  } catch {
    return null;
  }
}

function forget(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage is switched off, so nothing was kept.
  }
}

function keep() {
  if (!open) return;
  const content = draftContent(open.box);
  if (content === open.blank) return forget(open.key);
  try {
    localStorage.setItem(open.key, JSON.stringify({ at: Date.now(), blank: open.blank, content }));
  } catch {
    // Storage is full or switched off: the form still works, it is only not kept.
  }
}

function restore(box, content) {
  const { fields, lines } = JSON.parse(content);
  setEditorLines(lines);
  for (const field of fieldsOf(box)) {
    if (!(field.id in fields)) continue;
    field.value = fields[field.id];
    field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  }
}

/**
 * Called once a form is drawn. `page` names the form, `editing` says that it
 * changes a saved record: then a draft made from an older copy is dropped.
 */
export function continueDraft(box, page, editing) {
  if (!box.querySelector("#line-list")) return;
  const key = keyOf(page);
  const blank = draftContent(box);
  const draft = readDraft(key);
  if (draft && !(editing && draft.blank !== blank)) {
    restore(box, draft.content);
    box.insertAdjacentHTML(
      "afterbegin",
      '<div class="draft-note" role="status"><span>This is what you started earlier.</span><button type="button" class="btn" data-click="startAgain()">Start again</button></div>',
    );
  } else forget(key);
  open = { box, key, blank };
  for (const event of ["input", "change", "lines-changed"]) box.addEventListener(event, keep);
}

/** The form is about to be replaced by another page. */
export function pauseDraft() {
  open = null;
}

/** The form was saved, so there is nothing left to continue. */
export function clearDraft() {
  if (open) forget(open.key);
  open = null;
}
