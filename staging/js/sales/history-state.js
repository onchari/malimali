// Sales history position and navigation.

import { _histSort } from "./history-table.js?build=39bb78c9011d";

// ═══════════════════════════════════════════════════════════

export let _histFocusedDate = null;
export let _histNavigationStack = [];
export let _histLastRenderedState = null;
export let _histRenderGeneration = 0;
let _histScrollToRestore = null;

export function _captureHistoryState() {
  return {
    filter: document.getElementById("hist-period-filter")?.value || "today",
    customFrom: document.getElementById("hist-custom-from")?.value || "",
    customTo: document.getElementById("hist-custom-to")?.value || "",
    focusedDate: _histFocusedDate,
    sort: { ..._histSort },
    scrollY: window.scrollY,
  };
}

export function _rememberRenderedHistoryState() {
  _histLastRenderedState = _captureHistoryState();
}

export function _restoreHistoryScroll() {
  if (_histScrollToRestore == null) return;
  const scrollY = _histScrollToRestore;
  _histScrollToRestore = null;
  requestAnimationFrame(() => {
    window.scrollTo(0, scrollY);
    if (_histLastRenderedState) _histLastRenderedState.scrollY = scrollY;
  });
}

export function _updateHistoryNavigation(filterVal, isDayFocused) {
  const controls = document.getElementById("hist-navigation-controls");
  const back = document.getElementById("hist-back-button");
  const home = document.getElementById("hist-home-button");
  const hasPrevious = _histNavigationStack.length > 0;
  const showHome = isDayFocused || filterVal !== "today" || hasPrevious;
  if (controls) controls.hidden = hasPrevious || showHome ? false : true;
  if (back) back.hidden = !hasPrevious;
  if (home) home.hidden = !showHome;
}

// Imported variables are read-only, so other modules change these through setters.
export function setHistFocusedDate(value) {
  _histFocusedDate = value;
  return value;
}
export function setHistRenderGeneration(value) {
  _histRenderGeneration = value;
  return value;
}
export function setHistScrollToRestore(value) {
  _histScrollToRestore = value;
  return value;
}
export function setHistNavigationStack(value) {
  _histNavigationStack = value;
  return value;
}
