// DOM access helper and toast messages.

// ── Standard 2: UI class - all DOM access in one place ─────────────
export class UI {
  // Get element (cached per session, cleared on page transition)
  static el(id) {
    return document.getElementById(id);
  }

  // Set text content safely
  static setText(id, val) {
    const el = this.el(id);
    if (el) el.textContent = val == null ? "" : val;
  }

  // Set input value
  static setVal(id, val) {
    const el = this.el(id);
    if (el) el.value = val == null ? "" : val;
  }

  // Show/hide by display style
  static show(id, display = "block") {
    const el = this.el(id);
    if (el) el.style.display = display;
  }
  static hide(id) {
    const el = this.el(id);
    if (el) el.style.display = "none";
  }

  // Toggle a CSS class
  static toggle(id, cls, force) {
    const el = this.el(id);
    if (el) el.classList.toggle(cls, force);
  }

  // Set/get attribute
  static attr(id, attr, val) {
    const el = this.el(id);
    if (!el) return undefined;
    if (val !== undefined) el.setAttribute(attr, val);
    return el.getAttribute(attr);
  }

  // Get input value trimmed
  static val(id) {
    const el = this.el(id);
    return el ? el.value.trim() : "";
  }

  // Bulk set text - { elementId: value,... }
  static setMany(map) {
    Object.entries(map).forEach(([id, val]) => this.setText(id, val));
  }

  // Enable / disable element
  static setEnabled(id, enabled) {
    const el = this.el(id);
    if (!el) return;
    el.disabled = !enabled;
    el.style.opacity = enabled ? "" : "0.45";
    el.style.cursor = enabled ? "" : "not-allowed";
  }
}

export function toast(msg, type = "") {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.className = "toast show " + (type || "");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    t.className = "toast";
  }, 2800);
}
