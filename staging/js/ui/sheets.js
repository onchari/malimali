// What every pop-up sheet has in common: focus moves in and back out, Tab stays
// inside, and Escape or a tap outside closes it. A sheet only adds or removes
// its "open" class; everything else happens here.

import { askYesNo, questionIsOpen } from "./ask.js?build=b260b2199a62";

const returnTo = new WeakMap(); // sheet -> what had the focus before it opened
const typedIn = new WeakSet(); // sheets where something was typed or chosen
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]';

const isSheet = (element) => element.classList?.contains("sheet-overlay");
export const sheetIsOpen = (sheet) => sheet.classList.contains("open");

/** The open sheet on top, or undefined. */
export const topSheet = () =>
  [...document.querySelectorAll(".sheet-overlay.open")].sort((a, b) => (Number(getComputedStyle(a).zIndex) || 0) - (Number(getComputedStyle(b).zIndex) || 0)).at(-1);

/** Close it with its own Cancel or Close button, so its own clean-up runs. */
export function closeSheetElement(sheet) {
  const button = [...sheet.querySelectorAll("button[data-click]")].find((entry) => /^\s*(close|cancel)\w*\(/.test(entry.dataset.click));
  if (button) button.click();
  else sheet.classList.remove("open");
}

/** May a sheet or form be left? Asks only when something was typed in it. */
export async function mayLeave(form) {
  if (typedIn.has(form) && !(await askYesNo("Leave without saving?\nWhat you typed here is lost.", { yes: "Leave", no: "Keep typing" }))) return false;
  typedIn.delete(form);
  return true;
}

/** Escape and Back close a sheet at once, unless something was typed in it. */
export async function leaveSheet(sheet) {
  if ((await mayLeave(sheet)) && sheetIsOpen(sheet)) closeSheetElement(sheet);
}
export const hasTyping = (form) => typedIn.has(form);
/** The form was opened again, or saved. */
export const forgetTyping = (form) => typedIn.delete(form);

const visible = (element) => element.getClientRects().length > 0;
const focusables = (sheet) => [...sheet.querySelectorAll(FOCUSABLE)].filter(visible);

function onOpen(sheet) {
  typedIn.delete(sheet);
  if (!sheet.contains(document.activeElement)) returnTo.set(sheet, document.activeElement);
  const panel = sheet.firstElementChild;
  if (!sheet.querySelector('[role="dialog"]')) {
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    const title = sheet.querySelector("h1, h2, .sheet-title");
    if (title) panel.setAttribute("aria-labelledby", (title.id ||= sheet.id + "-title"));
  }
  // The panel, not a field: a field would open the keyboard over the sheet.
  panel.tabIndex = -1;
  if (!sheet.contains(document.activeElement)) panel.focus({ preventScroll: true });
}

function onClose(sheet) {
  const before = returnTo.get(sheet);
  returnTo.delete(sheet);
  const lost = document.activeElement === document.body || sheet.contains(document.activeElement);
  if (lost && before?.isConnected && visible(before)) before.focus({ preventScroll: true });
}

new MutationObserver((changes) => {
  for (const { target, oldValue } of changes) {
    if (!isSheet(target)) continue;
    const was = /(^|\s)open(\s|$)/.test(oldValue || "");
    const is = sheetIsOpen(target);
    if (was === is) continue;
    (is ? onOpen : onClose)(target);
    document.dispatchEvent(new CustomEvent("sheet-changed", { detail: { sheet: target, open: is } }));
  }
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });

for (const kind of ["input", "change"])
  document.addEventListener(kind, (event) => {
    const sheet = event.target.closest?.(".sheet-overlay, #quick-sell-page");
    if (sheet && event.isTrusted && event.target.type !== "search") typedIn.add(sheet);
  });

document.addEventListener("click", (event) => {
  // A tap beside a half-filled form must not throw it away.
  if (isSheet(event.target) && sheetIsOpen(event.target) && !typedIn.has(event.target)) closeSheetElement(event.target);
});

document.addEventListener("keydown", (event) => {
  const sheet = topSheet();
  if (!sheet || event.defaultPrevented || questionIsOpen()) return;
  if (event.key === "Escape") {
    event.preventDefault();
    return leaveSheet(sheet);
  }
  if (event.key !== "Tab") return;
  const inside = focusables(sheet);
  if (!inside.length) return event.preventDefault();
  const at = inside.indexOf(document.activeElement);
  if (at < 0 || (event.shiftKey ? at === 0 : at === inside.length - 1)) {
    event.preventDefault();
    inside.at(event.shiftKey ? -1 : 0).focus();
  }
});
