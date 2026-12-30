// Motivation messages.

import { publishSetting } from "./shared-settings.js?build=51b86018488d";
import { escapeHtml, jsArg } from "../core/format.js?build=51b86018488d";
import { toast } from "../ui/dom.js?build=51b86018488d";
import { Validate } from "../ui/validation.js?build=51b86018488d";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=51b86018488d";

// ===== SPLASH =====
const MOTIVATION_KEY = "mgs_sale_motivations";
export const MOTIVATION_STATE_KEY = "mgs_sale_motivation_state";
const MOTIVATION_CATEGORIES = [
  "Keep Going",
  "Customer Relationships",
  "Save Money",
  "Stock Well",
  "Stay Safe",
];
const DEFAULT_SALE_MOTIVATIONS = [
  "Keep Going: Keep moving forward - every sale, every effort, and every small step builds momentum toward lasting success. Persistence is the bridge between today's grind and tomorrow's achievement.",
  "Keep Going: Progress may feel slow, but consistency compounds into greatness. Stay focused, keep pushing, and remember: resilience always pays off in business and in life.",
  "Customer Relationships: Customers are the heartbeat of your business. Treat them with care, build trust, and nurture loyalty - because strong relationships create repeat sales and long-term growth.",
  "Customer Relationships: Every interaction matters. A smile, respect, and genuine service turn one-time buyers into lifelong partners who spread your reputation far beyond your store.",
  "Save Money: Saving today secures tomorrow. Every coin saved strengthens your margins, protects against tough times, and builds the foundation for future expansion.",
  "Save Money: Discipline in spending is silent profit. Cut waste, not quality, and watch your savings grow into resilience and opportunity.",
  "Stock Well: Smart stock management is smart business. Balanced inventory keeps customers satisfied, prevents shortages, and ensures cash flow remains steady.",
  "Stock Well: Stock wisely - quality over quantity. Organized shelves and planned supply make your store reliable, trusted, and ready for every customer need.",
  "Stay Safe: Safety first, always. Protect yourself, your team, and your customers - because a safe business is a sustainable business.",
  "Stay Safe: Secure today to succeed tomorrow. Safety builds confidence, ensures continuity, and keeps your dream alive through every challenge.",
];

export function getMotivationMessages() {
  let saved = [];
  try {
    saved = JSON.parse(localStorage.getItem(MOTIVATION_KEY) || "[]");
  } catch (_) {
    // Nothing usable is saved, so the default is used.
  }
  if (!Array.isArray(saved) || !saved.length) {
    saved = DEFAULT_SALE_MOTIVATIONS.map((text, index) => {
      const split = text.indexOf(": ");
      return {
        id: "default_" + index,
        category: split > 0 ? text.slice(0, split) : "Keep Going",
        text: split > 0 ? text.slice(split + 2) : text,
        builtIn: true,
      };
    });
    localStorage.setItem(MOTIVATION_KEY, JSON.stringify(saved));
  }
  return saved.filter(
    (m) =>
      m &&
      MOTIVATION_CATEGORIES.includes(m.category) &&
      String(m.text || "").trim(),
  );
}

function saveMotivationMessages(messages) {
  localStorage.setItem(MOTIVATION_KEY, JSON.stringify(messages));
  publishSetting("messages");
}

function addMotivationMessage() {
  const category = document.getElementById("motivation-category")?.value || "";
  const input = document.getElementById("motivation-message");
  const text = (input?.value || "").trim();
  if (!text) return Validate.fail("Enter a message", "motivation-message");
  const messages = getMotivationMessages();
  messages.push({
    id: "custom_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
    category,
    text,
    builtIn: false,
  });
  saveMotivationMessages(messages);
  if (input) input.value = "";
  renderMotivationSettings();
  toast("Motivation message added", "ok");
}
window.addMotivationMessage = addMotivationMessage;

function removeMotivationMessage(id) {
  const messages = getMotivationMessages();
  if (messages.length <= 1)
    return toast("Keep at least one motivation message", "err");
  saveMotivationMessages(messages.filter((m) => m.id !== id));
  renderMotivationSettings();
  toast("Motivation message removed", "ok");
}
window.removeMotivationMessage = removeMotivationMessage;

export function renderMotivationSettings() {
  const list = document.getElementById("motivation-message-list");
  if (!list) return;
  const messages = getMotivationMessages();
  const count = document.getElementById("motivation-message-count");
  if (count)
    count.textContent =
      messages.length + (messages.length === 1 ? " message" : " messages");
  list.innerHTML = MOTIVATION_CATEGORIES.map((category) => {
    const categoryMessages = messages.filter((m) => m.category === category);
    if (!categoryMessages.length) return "";
    return (
      '<div class="motivation-category-group">' +
      '<div class="motivation-category-heading">' +
      escapeHtml(category) +
      "<span>" +
      categoryMessages.length +
      "</span></div>" +
      categoryMessages
        .map(
          (m) =>
            '<div class="motivation-message-item">' +
            '<div class="motivation-message-text">' +
            escapeHtml(m.text) +
            "</div>" +
            '<button type="button" class="motivation-delete-btn" data-click="removeMotivationMessage(' +
            jsArg(m.id) +
            ')" aria-label="Remove message" title="Remove message"><i class="fa-solid fa-trash"></i></button>' +
            "</div>",
        )
        .join("") +
      "</div>"
    );
  }).join("");
}
