// The bell in the top bar: things that need attention now.

import { escapeHtml, fmt, fmtN } from "../core/format.js?build=01bb3a137a77";
import { db } from "../db/connection.js?build=01bb3a137a77";
import { dbAll } from "../db/store.js?build=01bb3a137a77";
import { salesToCheck } from "../sales/sale-amounts.js?build=01bb3a137a77";
import { showPage } from "./navigation.js?build=01bb3a137a77";
import { openModule } from "../records/pages.js?build=01bb3a137a77";
import { isOverdue, loadUnpaid } from "../records/sale-pages.js?build=01bb3a137a77";
import { loadBooks } from "../finance/books.js?build=01bb3a137a77";
import { moneyProblems } from "../finance/money-check.js?build=01bb3a137a77";
import { loadPurchases } from "../records/purchase-model.js?build=01bb3a137a77";
import { loadStockLevels } from "../inventory/stock-levels.js?build=01bb3a137a77";
import { currentUser } from "../auth/session.js?build=01bb3a137a77";
import { can, userCanAccessNav } from "../auth/access.js?build=01bb3a137a77";
import { lateSync } from "../settings/sync-overview.js?build=01bb3a137a77";
import { activeDay } from "../day/business-day.js?build=01bb3a137a77";

async function currentNotices() {
  const notices = [];
  if (userCanAccessNav("inventory", currentUser)) {
    const levels = await loadStockLevels();
    if (levels.out.length || levels.sizesOut)
      notices.push({
        icon: "box-open",
        title: fmtN(levels.out.length) + " out of stock",
        note: levels.sizesOut
          ? fmtN(levels.sizesOut) + (levels.sizesOut === 1 ? " shoe size is" : " shoe sizes are") + " also out"
          : "Restock to keep selling",
        page: "monitor",
        count: levels.out.length + levels.sizesOut,
      });
    if (levels.low.length)
      notices.push({
        icon: "triangle-exclamation",
        title: fmtN(levels.low.length) + " running low",
        note: "At or under their minimum quantity",
        page: "list",
        count: levels.low.length,
      });
    if (levels.expired.length)
      notices.push({
        icon: "calendar-xmark",
        title: fmtN(levels.expired.length) + " expired",
        note: "Take them off the shelf",
        page: "expiry",
        count: levels.expired.length,
      });
  }
  if (can("voidSale")) {
    const wrong = salesToCheck(await dbAll("sales"));
    if (wrong.length)
      notices.push({
        icon: "circle-exclamation",
        title: fmtN(wrong.length) + (wrong.length === 1 ? " sale" : " sales") + " to check",
        note: { refund: "One sale was refunded more than once", code: "One M-Pesa code was used more than once", twice: "One order was sold more than once" }[wrong[0].kind] || "The amounts do not add up",
        page: "sales-check",
        count: wrong.length,
      });
  }
  if (can("money")) {
    const problems = await moneyProblems(await loadBooks());
    if (problems.length)
      notices.push({
        icon: "scale-balanced",
        title: fmtN(problems.length) + " to check in the books",
        note: problems[0].title,
        page: "money-check",
        count: problems.length,
      });
  }
  if (can("customers")) {
    const late = (await loadUnpaid()).filter(isOverdue);
    const people = new Set(late.map((invoice) => invoice.customerId)).size;
    if (people)
      notices.push({
        icon: "hand-holding-dollar",
        title: fmtN(people) + (people === 1 ? " customer is" : " customers are") + " late paying",
        note: fmt(late.reduce((sum, invoice) => sum + invoice.due, 0)) + " to collect",
        page: "credit-due",
        count: people,
      });
  }
  if (can("purchases")) {
    const owed = (await loadPurchases()).filter((purchase) => purchase.due > 0);
    if (owed.length)
      notices.push({
        icon: "truck-field",
        title: "You owe suppliers " + fmt(owed.reduce((sum, purchase) => sum + purchase.due, 0)),
        note: fmtN(owed.length) + (owed.length === 1 ? " purchase" : " purchases") + " not fully paid",
        page: "purchases",
        count: 1,
      });
  }
  if (userCanAccessNav("operations", currentUser) && !activeDay)
    notices.push({
      icon: "calendar-day",
      title: "Business day not opened",
      note: "Count your opening money",
      page: "operations",
      count: 1,
    });
  const late = lateSync();
  if (late) notices.push({ icon: "triangle-exclamation", ...late, page: "sync", count: 1 });
  const updateReady = document.getElementById("update-state-available");
  if (
    updateReady &&
    updateReady.style.display !== "none" &&
    userCanAccessNav("settings", currentUser)
  )
    notices.push({
      icon: "download",
      title: "App update ready",
      note: "Install it from Settings",
      page: "settings",
      count: 1,
    });
  return notices;
}

export async function refreshNotices() {
  const badge = document.getElementById("bell-count");
  if (!badge || !currentUser || !db) return;
  const total = (await currentNotices()).reduce((sum, n) => sum + n.count, 0);
  badge.hidden = !total;
  badge.textContent = total > 99 ? "99+" : String(total);
  document
    .getElementById("bell-btn")
    ?.setAttribute("aria-label", total ? total + " notifications" : "Notifications");
}

function closeNotices() {
  const menu = document.getElementById("notice-menu");
  if (menu) menu.hidden = true;
  document.getElementById("bell-btn")?.setAttribute("aria-expanded", "false");
}

/** The sync state in words. The top bar has room only for its icon on a phone. */
function syncRow() {
  const words = (id) => {
    const element = document.getElementById("sync-status-" + id);
    return element && !element.hidden ? element.textContent.trim() : "";
  };
  const note = [...new Set([words("detail"), words("last")])].filter(Boolean).join(" · ");
  const canOpen = userCanAccessNav("settings", currentUser);
  return `<${canOpen ? 'button type="button" data-click="closeNotices(); openSyncPage()"' : "div"} class="menu-item"><i class="fa-solid fa-rotate" aria-hidden="true"></i><span>${escapeHtml(words("title"))}<small>${escapeHtml(note)}</small></span></${canOpen ? "button" : "div"}>`;
}

async function toggleNotices() {
  const menu = document.getElementById("notice-menu");
  if (!menu) return;
  if (!menu.hidden) return closeNotices();
  const notices = await currentNotices();
  menu.innerHTML =
    '<div class="menu-title">Notifications</div>' +
    (notices.length
      ? notices
          .map(
            (n) =>
              `<button type="button" class="menu-item" data-click="openNotice('${n.page}')"><i class="fa-solid fa-${n.icon}" aria-hidden="true"></i><span>${escapeHtml(n.title)}<small>${escapeHtml(n.note)}</small></span></button>`,
          )
          .join("")
      : '<div class="empty-state"><i class="fa-regular fa-bell" aria-hidden="true"></i><strong>All clear</strong><span>Nothing needs your attention.</span></div>') +
    '<div class="menu-title">Sync</div>' +
    syncRow();
  menu.hidden = false;
  document.getElementById("bell-btn")?.setAttribute("aria-expanded", "true");
}

function openNotice(page) {
  closeNotices();
  if (page === "sync") {
    if (userCanAccessNav("settings", currentUser)) window.openSyncPage();
  } else if (["expiry", "purchases", "sales-check", "credit-due", "money-check"].includes(page)) openModule(page);
  else showPage(page);
}

function openSearch() {
  document.body.classList.add("search-open");
  document.getElementById("gsc-input")?.focus();
}

document.addEventListener("click", (event) => {
  if (!event.target.closest?.("#notice-wrap")) closeNotices();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeNotices();
});

window.toggleNotices = toggleNotices;
window.openNotice = openNotice;
window.closeNotices = closeNotices;
window.openSearch = openSearch;
