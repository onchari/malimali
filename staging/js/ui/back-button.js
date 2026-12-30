// The phone's Back button: it closes what is open, then goes to the page
// before, and leaves the app only from the first page.
//
// The browser gives one entry of its history for each step here, so both lists
// always have the same length.

import { currentUser } from "../auth/session.js?build=8a9d7e993974";
import { openModule } from "../records/pages.js?build=8a9d7e993974";
import { questionIsOpen, refuseQuestion } from "./ask.js?build=8a9d7e993974";
import { closeSheetElement, hasTyping, mayLeave, sheetIsOpen } from "./sheets.js?build=8a9d7e993974";
import { placeBefore, showPage } from "./navigation.js?build=8a9d7e993974";

const load = Date.now(); // Entries of an earlier visit are not ours.
const trail = [{ page: "" }];
let goingBack = false; // moving because of Back, so nothing new is noted
let tidying = false; // our own step back, after something was closed on screen

// Full-page panes of the Sales page that Back closes like a sheet.
const PANES = { "sales-cart-page": () => window.closeCart(), "quick-sell-page": () => window.closeQuickSell() };

const isOpen = ({ sheet, pane }) => (sheet ? sheetIsOpen(sheet) : pane ? !document.getElementById(pane)?.hidden : true);
const sameStep = (a, b) => a.page === b.page && a.key === b.key && a.param === b.param && a.sheet === b.sheet && a.pane === b.pane;

/** Where the page behind was, so Back shows the same place of a long list. */
function returnToPlace({ y = 0 }) {
  const until = Date.now() + 1500;
  const look = () => {
    if (document.documentElement.scrollHeight - innerHeight >= y) window.scrollTo(0, y);
    else if (Date.now() < until) setTimeout(look, 50);
  };
  if (y > 0) setTimeout(look, 0);
}
history.scrollRestoration = "manual";

function noteStep(step) {
  if (goingBack || !currentUser || sameStep(trail.at(-1), step)) return;
  // Reuse the entry of something that was closed a moment ago.
  if (!isOpen(trail.at(-1))) {
    trail[trail.length - 1] = step;
    return history.replaceState({ load, step: trail.length - 1 }, "");
  }
  if (step.page !== undefined) trail.findLast((before) => before.page !== undefined).y = placeBefore();
  trail.push(step);
  history.pushState({ load, step: trail.length - 1 }, "");
}

/** Something closed on the screen itself: take its entry out of the history. */
function noteClosed(step) {
  setTimeout(() => {
    if (!sameStep(trail.at(-1), step) || isOpen(trail.at(-1))) return;
    tidying = true;
    history.back();
  }, 80);
}

export const notePage = (page, key = "", param = null) => noteStep({ page, key, param });

function closeStep({ sheet, pane }) {
  if (sheet) closeSheetElement(sheet);
  else PANES[pane]();
}

window.addEventListener("popstate", (event) => {
  const step = event.state?.load === load ? event.state.step : 0;
  if (event.state && event.state.load !== load) return history.back();
  const tidy = tidying;
  tidying = false;
  if (step >= trail.length) return history.back(); // "Forward" has nothing to show again.
  if (tidy) {
    // Something new may have opened while we stepped back: it keeps its place.
    const open = trail.splice(step + 1).filter(isOpen);
    for (const entry of open) {
      trail.push(entry);
      history.pushState({ load, step: trail.length - 1 }, "");
    }
    return;
  }
  const top = trail.at(-1);
  // Back answers an open question with "no", and asks before typing is lost.
  const form = top.sheet || document.getElementById(top.pane);
  const asks = !questionIsOpen() && step < trail.length - 1 && form && isOpen(top) && hasTyping(form);
  if (step < trail.length - 1 && (questionIsOpen() || asks)) {
    refuseQuestion();
    history.pushState({ load, step: trail.length - 1 }, "");
    if (asks) mayLeave(form).then((leave) => leave && isOpen(top) && closeStep(top));
    return;
  }
  const from = lastPage();
  let didSomething = false;
  goingBack = true;
  try {
    while (trail.length - 1 > step) {
      const gone = trail.pop();
      if (gone.page !== undefined) didSomething = true;
      else if (isOpen(gone)) {
        closeStep(gone);
        didSomething = true;
      }
    }
    const to = lastPage();
    if (currentUser && to !== from && to.page) {
      if (to.page === "more") openModule(to.key, to.param);
      else showPage(to.page);
      returnToPlace(to);
    }
  } finally {
    // The observers below run just after this.
    setTimeout(() => (goingBack = false), 0);
  }
  if (!didSomething && step > 0) history.back();
});

const lastPage = () => trail.findLast((step) => step.page !== undefined);

/** After sign-in: the page shown now is where Back leaves the app. */
export function startTrail(page) {
  trail.splice(0, trail.length, { page, key: "", param: null });
  history.replaceState({ load, step: 0 }, "");
}

document.addEventListener("sheet-changed", ({ detail: { sheet, open } }) => (open ? noteStep({ sheet }) : noteClosed({ sheet })));

export function watchPanes() {
  for (const pane of Object.keys(PANES))
    new MutationObserver(() => (document.getElementById(pane).hidden ? noteClosed({ pane }) : noteStep({ pane }))).observe(document.getElementById(pane), { attributes: true, attributeFilter: ["hidden"] });
}
watchPanes();
