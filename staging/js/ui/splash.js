// Success splash after saving an item or a sale.

import { fmt, fmtN } from "../core/format.js?build=d9bfc86dade7";

export function showSplash(name, sell, profit, persist) {
  const splash = document.getElementById("splash");
  splash.classList.toggle("splash-sale-success", !!persist);
  const circle = document.getElementById("splash-circle");
  const tick = document.getElementById("splash-tick");
  const msg = document.getElementById("splash-msg");
  const sub = document.getElementById("splash-sub");
  const profitWrap = document.getElementById("splash-profit-wrap");
  const profitVal = document.getElementById("splash-val");
  const motivation = document.getElementById("splash-motivation");
  const closeBtn = document.querySelector(".splash-close");
  const saleActions = document.getElementById("splash-sale-actions");

  msg.textContent = "Item saved!";
  const profitLabel = document.querySelector(
    "#splash-profit-wrap .splash-profit-lbl",
  );
  if (profitLabel) profitLabel.textContent = "Selling price";
  if (closeBtn) closeBtn.style.display = persist ? "block" : "none";
  if (saleActions) saleActions.hidden = !persist;
  sub.textContent = name;
  profitVal.textContent = fmtN(sell);
  // Show profit insight in splash
  const profitLine = document.getElementById("splash-profit-insight");
  if (profitLine) {
    profitLine.textContent =
      "Profit: " +
      (profit >= 0 ? "+" : "") +
      fmt(profit) +
      " (" +
      (sell > 0 ? ((profit / sell) * 100).toFixed(0) : 0) +
      "%)";
    profitLine.style.color = profit >= 0 ? "var(--primary)" : "var(--error)";
  }
  profitWrap.style.display = sell > 0 ? "block" : "none";
  if (motivation) {
    motivation.textContent = "";
    motivation.style.display = "none";
  }

  circle.style.transform = "scale(0)";
  tick.style.strokeDashoffset = "65";
  msg.style.opacity = "0";
  sub.style.opacity = "0";
  profitWrap.style.opacity = "0";
  splash.style.opacity = "1";
  splash.style.transition = "";
  splash.style.display = "flex";

  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      circle.style.transform = "scale(1)";
      tick.style.strokeDashoffset = "0";
      msg.style.opacity = "1";
      sub.style.opacity = "1";
      profitWrap.style.opacity = "1";
    }),
  );

  if (persist) return;
  setTimeout(() => {
    splash.style.opacity = "0";
    splash.style.transition = "opacity 0.35s ease";
    setTimeout(() => {
      splash.style.display = "none";
    }, 350);
  }, 2200);
}

function closeSuccessSplash() {
  const splash = document.getElementById("splash");
  if (!splash) return;
  splash.style.opacity = "0";
  splash.style.transition = "opacity 0.25s ease";
  setTimeout(() => {
    splash.style.display = "none";
    splash.style.transition = "";
    splash.classList.remove("splash-sale-success");
  }, 250);
}
window.closeSuccessSplash = closeSuccessSplash;
