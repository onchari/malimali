// Progress overlay shown while saving.

import { UI } from "./dom.js?build=80e509788720";

// ── Standard 4: SavingOverlay class - progress UI ──────────────────
class SavingOverlay {
  constructor() {
    this._timer = null;
    this._progress = 0;
    this._circumference = 213.6;
    this._targetBtn = null;
  }

  show(label = "Saving...", targetBtn = null) {
    const overlay = UI.el("saving-overlay");
    const arc = UI.el("saving-arc");
    const lbl = UI.el("saving-label");
    // Default to save-btn; caller can pass a different button (e.g. Confirm Sale)
    const btn = targetBtn || UI.el("save-btn");
    this._targetBtn = btn;
    if (!overlay) return;

    if (btn) {
      btn.disabled = true;
      btn.style.opacity = "0.45";
      btn.style.pointerEvents = "none";
    }
    if (arc) arc.style.strokeDashoffset = this._circumference;
    if (lbl) lbl.textContent = label;
    overlay.style.display = "flex";

    this._progress = 0;
    clearInterval(this._timer);
    this._timer = setInterval(() => {
      this._progress = Math.min(this._progress + 85 / 30, 85);
      if (arc)
        arc.style.strokeDashoffset =
          this._circumference * (1 - this._progress / 100);
      if (this._progress >= 85) clearInterval(this._timer);
    }, 50);
  }

  hide() {
    clearInterval(this._timer);
    const arc = UI.el("saving-arc");
    const btn = this._targetBtn || UI.el("save-btn");
    if (arc) arc.style.strokeDashoffset = 0; // snap to 100%

    setTimeout(() => {
      const overlay = UI.el("saving-overlay");
      if (overlay) overlay.style.display = "none";
      if (btn) {
        btn.disabled = false;
        btn.style.opacity = "";
        btn.style.pointerEvents = "";
      }
      this._targetBtn = null;
    }, 350);
  }
}

// ── Singleton instances ─────────────────────────────────────────────
export const _overlay = new SavingOverlay();
