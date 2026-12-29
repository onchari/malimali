// Light, dark or automatic colours, and the sidebar width.

const KEY_THEME = "mg_theme";
const KEY_SIDEBAR = "mg_sidebar";
const THEMES = ["system", "light", "dark"];
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function readPreference(key) {
  try {
    return localStorage.getItem(key) || "";
  } catch (_) {
    return "";
  }
}

function savePreference(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (_) {
    /* private browsing: the choice lasts until the app closes */
  }
}

let themeChoice = THEMES.includes(readPreference(KEY_THEME))
  ? readPreference(KEY_THEME)
  : "system";

function applyTheme() {
  const dark =
    themeChoice === "dark" || (themeChoice === "system" && systemDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const barColour = document.querySelector('meta[name="theme-color"]');
  if (barColour) barColour.content = dark ? "#181e1b" : "#ffffff";
  document.querySelectorAll("[data-theme-icon]").forEach((icon) => {
    icon.className = "fa-solid " + (dark ? "fa-sun" : "fa-moon");
  });
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    const chosen = button.dataset.themeChoice === themeChoice;
    button.classList.toggle("active", chosen);
    button.setAttribute("aria-pressed", String(chosen));
  });
}

function setTheme(choice) {
  themeChoice = THEMES.includes(choice) ? choice : "system";
  savePreference(KEY_THEME, themeChoice);
  applyTheme();
}

function toggleTheme() {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}

function toggleSidebar() {
  const root = document.documentElement;
  const collapsed = root.dataset.sidebar !== "collapsed";
  root.dataset.sidebar = collapsed ? "collapsed" : "open";
  savePreference(KEY_SIDEBAR, root.dataset.sidebar);
  document
    .getElementById("sidebar-toggle")
    ?.setAttribute("aria-expanded", String(!collapsed));
}

systemDark.addEventListener?.("change", applyTheme);
applyTheme();

window.setTheme = setTheme;
window.toggleTheme = toggleTheme;
window.toggleSidebar = toggleSidebar;
