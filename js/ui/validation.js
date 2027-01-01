// Form validation and input parsing.

import { fmt, todayDateStr } from "../core/format.js";
import { toast } from "./dom.js";

// ═══════════════════════════════════════════════════════════
// VALIDATION HELPERS
// ═══════════════════════════════════════════════════════════
export const Validate = {
  // Highlight a field red and focus it
  _shake(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.classList.contains("cat-pick-hidden-select")) {
      const btn =
        document.getElementById(id + "-parent") ||
        document.querySelector(
          "#" +
            id +
            "-cascade .cat-pick-btn:not(.has-value), #" +
            id +
            "-cascade .cat-pick-btn",
        );
      if (btn) {
        btn.style.outline = "2px solid var(--error)";
        btn.focus();
        setTimeout(() => {
          btn.style.outline = "";
        }, 2000);
        return;
      }
    }
    el.style.borderColor = "var(--error)";
    el.focus();
    setTimeout(() => {
      el.style.borderColor = "";
    }, 2000);
  },
  fail(msg, fieldId) {
    toast("Warning: " + msg, "err");
    if (fieldId) this._shake(fieldId);
    return false;
  },
  // Price rules
  price(buy, sell, buyFieldId, sellFieldId) {
    if (!Number.isFinite(buy))
      return this.fail("Enter a valid buying price", buyFieldId);
    if (!Number.isFinite(sell))
      return this.fail("Enter a valid selling price", sellFieldId);
    if (!buy || buy <= 0)
      return this.fail("Enter buying price (must be > 0)", buyFieldId);
    if (!sell || sell <= 0)
      return this.fail("Enter selling price (must be > 0)", sellFieldId);
    if (buy > 99999999)
      return this.fail("Buying price is too large", buyFieldId);
    if (sell > 99999999)
      return this.fail("Selling price is too large", sellFieldId);
    if (sell <= buy)
      return this.fail(
        "Sell price must be greater than buy price (" +
          fmt(buy) +
          ")",
        sellFieldId,
      );
    return true;
  },
  // Qty rules for new stock
  qty(qty, qtyFieldId) {
    if (qty === "" || qty === null || isNaN(qty))
      return this.fail("Enter a quantity", qtyFieldId);
    if (qty < 0) return this.fail("Quantity cannot be negative", qtyFieldId);
    if (qty === 0)
      return this.fail(
        "Quantity must be at least 1 when adding new stock",
        qtyFieldId,
      );
    if (qty > 999999)
      return this.fail("Quantity exceeds maximum (999,999)", qtyFieldId);
    return true;
  },
  // Qty rules for restock (adding to existing - 0 not allowed)
  restockQty(qty, qtyFieldId) {
    if (!qty || isNaN(qty) || qty <= 0)
      return this.fail(
        "Enter a quantity to add (must be at least 1)",
        qtyFieldId,
      );
    if (qty > 999999)
      return this.fail("Quantity exceeds maximum (999,999)", qtyFieldId);
    return true;
  },
  // Stock available check for selling
  stock(wantQty, inStock, itemName) {
    if (inStock <= 0)
      return this.fail((itemName || "Item") + " is out of stock", null);
    if (wantQty > inStock)
      return this.fail(
        "Only " + inStock + " in stock - cannot sell " + wantQty,
        null,
      );
    if (wantQty <= 0)
      return this.fail("Quantity to sell must be at least 1", null);
    return true;
  },
  // Sale price check
  salePrice(priceUsed) {
    if (!priceUsed || priceUsed <= 0)
      return this.fail("Enter a selling price", null);
    // The saved sell price is only the projected/default price. The actual
    // sale price may be lower after bargaining, even below cost if approved.
    return true;
  },

  /** Required non-empty text */
  text(value, fieldId, label) {
    if (!value || !String(value).trim())
      return this.fail((label || "This field") + " is required", fieldId);
    return true;
  },

  /** Required money > 0 */
  moneyRequired(value, fieldId, label) {
    if (value === null || value === "")
      return this.fail("Enter " + (label || "amount").toLowerCase(), fieldId);
    if (!Number.isFinite(value))
      return this.fail("Enter a valid number", fieldId);
    if (value < 0)
      return this.fail((label || "Amount") + " cannot be negative", fieldId);
    if (value <= 0)
      return this.fail(
        (label || "Amount") + " must be greater than zero",
        fieldId,
      );
    if (value > 99999999)
      return this.fail((label || "Amount") + " is too large", fieldId);
    return true;
  },

  /** Optional money - empty allowed, must be >= 0 if entered */
  moneyOptional(value, fieldId, label) {
    if (value === null) return true;
    if (!Number.isFinite(value))
      return this.fail("Enter a valid number", fieldId);
    if (value < 0)
      return this.fail((label || "Amount") + " cannot be negative", fieldId);
    if (value > 99999999)
      return this.fail((label || "Amount") + " is too large", fieldId);
    return true;
  },

  /** Opening day - at least one pocket entered; empty ≠ zero */
  dayOpening(cash, till, mpesa) {
    const vals = [cash, till, mpesa];
    const ids = ["op-cash", "op-till", "op-mpesa"];
    if (vals.every((v) => v === null)) {
      return this.fail(
        "Enter opening balances - type 0 if a pocket is empty",
        "op-cash",
      );
    }
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === null) continue;
      if (!Number.isFinite(vals[i]))
        return this.fail("Enter valid numbers only", ids[i]);
      if (vals[i] < 0)
        return this.fail("Opening balance cannot be negative", ids[i]);
    }
    return true;
  },

  /** Closing physical count - cash/till/mpesa required (not all blank) */
  dayClosingPhysical(cash, till, mpesa) {
    const vals = [cash, till, mpesa];
    const ids = ["cl-cash", "cl-till", "cl-mpesa"];
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === null)
        return this.fail("Count every box - type 0 if there is no money in it", ids[i]);
      if (!Number.isFinite(vals[i]))
        return this.fail("Enter valid numbers only", ids[i]);
      if (vals[i] < 0)
        return this.fail("Closing amount cannot be negative", ids[i]);
    }
    return true;
  },

  /** Finance entry date */
  financeDate(dateStr, fieldId) {
    if (!dateStr) return this.fail("Select a date", fieldId);
    const today = todayDateStr();
    if (dateStr > today) return "future";
    const min = "2020-01-01";
    if (dateStr < min) return this.fail("Date is too far in the past", fieldId);
    return true;
  },

  /** Integer qty optional (empty to null) */
  intOptional(value, fieldId, label) {
    if (value === null) return true;
    if (!Number.isFinite(value))
      return this.fail("Enter a valid whole number", fieldId);
    if (value < 0)
      return this.fail((label || "Quantity") + " cannot be negative", fieldId);
    return true;
  },
};

/** Unified input parsing - empty field is null, not zero */
export const Input = {
  el(id) {
    return document.getElementById(id);
  },
  raw(id) {
    const el = typeof id === "string" ? document.getElementById(id) : id;
    return el ? String(el.value ?? "").trim() : "";
  },
  money(id) {
    const raw = this.raw(id);
    if (raw === "") return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : NaN;
  },
  moneyOrZero(id) {
    const v = this.money(id);
    if (v === null) return 0;
    return Number.isFinite(v) ? v : NaN;
  },
  int(id) {
    const raw = this.raw(id);
    if (raw === "") return null;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : NaN;
  },
  text(id) {
    return this.raw(id);
  },
  /** Coalesce null pockets to 0 for storage */
  moneyZero(...values) {
    return values.map((v) =>
      v === null || v === "" ? 0 : Number.isFinite(v) ? v : 0,
    );
  },
};

// backdrop close
export function initCleanNumericInputs() {
  document.addEventListener("wheel", (e) => {
    const el = e.target;
    if (el?.tagName === "INPUT" && el.type === "number" && el === document.activeElement) el.blur();
  }, { capture: true, passive: true });
  document.addEventListener("focusin", (e) => {
    const el = e.target;
    if (!el || el.tagName !== "INPUT" || el.type !== "number") return;
    const v = (el.value || "").trim();
    if (v === "0" || v === "0.0" || v === "0.00") el.value = "";
    el.dataset.touched = "1";
  });
  document.addEventListener("focusout", (e) => {
    const el = e.target;
    if (!el || el.tagName !== "INPUT" || el.type !== "number") return;
    const v = (el.value || "").trim();
    if (v === "") {
      el.style.borderColor = "";
      return;
    }
    const n = parseFloat(v);
    if (!Number.isFinite(n)) {
      el.style.borderColor = "var(--error)";
      toast("Enter a valid number", "err");
    } else if (n < 0) {
      el.style.borderColor = "var(--error)";
      toast("Amount cannot be negative", "err");
    } else {
      el.style.borderColor = "";
    }
  });
}
