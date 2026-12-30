// Gemini assistant for restocking and stock questions.

import { askYesNo } from "../ui/ask.js?build=01bb3a137a77";
import { askGemini } from "./gemini.js?build=01bb3a137a77";
import { requirePermission } from "../auth/access.js?build=01bb3a137a77";
import { escapeHtml, fmt, todayDateStr, jsArg } from "../core/format.js?build=01bb3a137a77";
import { dbAll } from "../db/store.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { showPage } from "../ui/navigation.js?build=01bb3a137a77";
import { allItems, types, activeItems } from "./catalog-state.js?build=01bb3a137a77";
import { isCategoryActive } from "./category-tree.js?build=01bb3a137a77";
import { setAddFormType } from "./category-picker.js?build=01bb3a137a77";
import { setItemMode } from "./item-form.js?build=01bb3a137a77";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=01bb3a137a77";

const KEY_GEMINI = "mg_gemini_key";

window.aiReady = () => !!getGeminiKey();
export function getGeminiKey() {
  return localStorage.getItem(KEY_GEMINI) || "";
}

function saveGeminiKey() {
  const val = (
    document.getElementById("gemini-api-key-input")?.value || ""
  ).trim();
  if (!val) {
    toast("Paste your Gemini API key first", "err");
    return;
  }
  if (!val.startsWith("AIza")) {
    toast(
      'Key should start with "AIza" — check you copied the full key',
      "err",
    );
    return;
  }
  localStorage.setItem(KEY_GEMINI, val);
  _aiUpdateKeyUI(true);
  _aiShowFab();
  toast("AI key saved — tap ✦ button to use AI", "ok");
}

async function clearGeminiKey() {
  if (!(await askYesNo("Remove the Gemini API key? AI features will be disabled.")))
    return;
  localStorage.removeItem(KEY_GEMINI);
  const inp = document.getElementById("gemini-api-key-input");
  if (inp) inp.value = "";
  _aiUpdateKeyUI(false);
  _aiShowFab();
  toast("API key removed", "");
}

export function _aiUpdateKeyUI(hasKey) {
  const st = document.getElementById("gemini-key-status");
  const dot = document.getElementById("gemini-key-dot");
  if (st) {
    st.textContent = hasKey ? "✓ Active — AI Assistant is ready" : "";
    st.style.color = hasKey ? "var(--primary)" : "var(--on-surface-variant)";
  }
  if (dot) {
    dot.className =
      "ai-set-dot " + (hasKey ? "ai-set-dot-on" : "ai-set-dot-off");
  }
}

async function _callGemini(userPrompt, systemPrompt) {
  const key = getGeminiKey();
  if (!key) {
    toast("Add Gemini API key in Settings → AI", "err");
    return null;
  }
  return askGemini(key, {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ parts: [{ text: userPrompt }] }],
    // Newer models also spend this allowance on thinking.
    generationConfig: { temperature: 0.4, maxOutputTokens: 8192 },
  });
}

function openAIPanel() {
  // Its answers use buying prices and profit.
  if (!requirePermission("seeCost")) return;
  const panel = document.getElementById("ai-panel");
  const overlay = document.getElementById("ai-panel-overlay");
  const noKey = document.getElementById("ai-no-key");
  const actions = document.getElementById("ai-actions");
  const chat = document.getElementById("ai-chat");
  if (!panel) return;
  panel.style.display = "flex";
  overlay.style.display = "block";
  chat.style.display = "none";
  const hasKey = !!getGeminiKey();
  if (noKey) noKey.style.display = hasKey ? "none" : "block";
  if (actions) actions.style.display = hasKey ? "flex" : "none";
}

function closeAIPanel() {
  document.getElementById("ai-panel").style.display = "none";
  document.getElementById("ai-panel-overlay").style.display = "none";
}

function aiBack() {
  document.getElementById("ai-chat").style.display = "none";
  document.getElementById("ai-actions").style.display = "flex";
}

function aiAskMode() {
  document.getElementById("ai-actions").style.display = "none";
  document.getElementById("ai-chat").style.display = "flex";
  document.getElementById("ai-chat-title").textContent = "💬 Ask Anything";
  document.getElementById("ai-ask-input-row").style.display = "flex";
  document.getElementById("ai-chat-body").innerHTML =
    '<div class="ai-msg ai-msg-ai">Ask me anything about your inventory, sales, pricing or business performance. I have access to your data.</div>';
}

function _aiShowLoading(title) {
  document.getElementById("ai-actions").style.display = "none";
  document.getElementById("ai-chat").style.display = "flex";
  document.getElementById("ai-chat-title").textContent = title;
  document.getElementById("ai-ask-input-row").style.display = "none";
  document.getElementById("ai-chat-body").innerHTML =
    '<div class="ai-loading"><span class="ai-dot"></span><span class="ai-dot"></span><span class="ai-dot"></span> Thinking…</div>';
}

function _aiShowResult(html, showInput) {
  document.getElementById("ai-chat-body").innerHTML = html;
  if (showInput)
    document.getElementById("ai-ask-input-row").style.display = "flex";
}

async function _aiContext() {
  const items = allItems.length ? allItems : await activeItems();
  const sales = await dbAll("sales");
  const today = todayDateStr();

  const topItems = [...items]
    .sort((a, b) => (b.sellPrice || 0) - (a.sellPrice || 0))
    .slice(0, 30);
  const last30sales = sales
    .filter((s) => {
      const d = s.businessDate || (s.date || "").slice(0, 10);
      return d >= today.slice(0, 7) + "-01";
    })
    .slice(-200);

  const itemsSummary = topItems
    .map(
      (i) =>
        `${i.code}|${i.name}|${i.type}|buy:${i.buyPrice || 0}|sell:${i.sellPrice || 0}|qty:${i.qty || 0}|${i.isRecord ? "RECORD" : ""}`,
    )
    .join("\n");

  const salesSummary = last30sales
    .map(
      (s) =>
        `${s.businessDate || s.date?.slice(0, 10)}|${s.itemCode}|${s.itemName}|qty:${s.qty || 1}|rev:${s.revenue || 0}|profit:${s.profit ?? "unknown"}`,
    )
    .join("\n");

  return `SHOP: Mandela General Stores
TODAY: ${today}
INVENTORY (${items.length} items):\n${itemsSummary}
RECENT SALES (last 30 days):\n${salesSummary}`;
}

async function aiRestockScan() {
  _aiShowLoading("📦 Restock Scanner");
  try {
    const items = allItems.length ? allItems : await activeItems();
    const allSales = await dbAll("sales");
    const itemCodes = new Set(items.map((i) => i.code));

    // Group sales of items NOT in inventory
    const missing = {};
    allSales.forEach((s) => {
      if (!s.itemCode || itemCodes.has(s.itemCode)) return;
      if (!missing[s.itemCode])
        missing[s.itemCode] = {
          code: s.itemCode,
          name: s.itemName || s.itemCode,
          sales: 0,
          revenue: 0,
          lastSold: "",
        };
      missing[s.itemCode].sales += s.qty || 1;
      missing[s.itemCode].revenue += s.revenue || 0;
      if (s.businessDate > missing[s.itemCode].lastSold)
        missing[s.itemCode].lastSold = s.businessDate || "";
    });

    const list = Object.values(missing).sort((a, b) => b.revenue - a.revenue);

    if (!list.length) {
      _aiShowResult(
        '<div class="ai-msg ai-msg-ai">✅ All items sold in your history are already in your inventory. Nothing missing!</div>',
      );
      return;
    }

    const prompt = `You are an inventory advisor for a small retail shop.
Items sold but NOT in inventory (code | name | times sold | revenue):
${list.map((x) => `${x.code} | ${x.name} | ${x.sales}x | KES ${x.revenue}`).join("\n")}

For each item: suggest a short restocking note (1 line). Format as JSON array: [{"code":"..","name":"..","suggestion":".."}]`;

    const sys =
      "You are a concise retail inventory advisor. Respond only with valid JSON.";
    const aiText = await _callGemini(prompt, sys);

    let suggestions = [];
    try {
      suggestions = JSON.parse(
        aiText
          .replace(/```json?/g, "")
          .replace(/```/g, "")
          .trim(),
      );
    } catch (_) {
      suggestions = [];
    }

    const cards = list
      .map((x) => {
        const sug =
          suggestions.find((s) => s.code === x.code)?.suggestion || "";
        return `<div class="ai-restock-card">
        <div class="ai-restock-main">
          <div class="ai-restock-name">${escapeHtml(x.name)}</div>
          <div class="ai-restock-code">${escapeHtml(x.code)}</div>
          ${sug ? '<div class="ai-restock-sug">' + escapeHtml(sug) + "</div>" : ""}
        </div>
        <div class="ai-restock-stats">
          <span>${x.sales}× sold</span>
          <span>${fmt(x.revenue)}</span>
        </div>
        <button class="ai-restock-add" data-click="aiAddToInventory(${jsArg(x.code)},${jsArg(x.name)})">
          <i class="fa-solid fa-plus"></i> Add
        </button>
      </div>`;
      })
      .join("");

    _aiShowResult(
      `<div class="ai-msg ai-msg-ai" style="margin-bottom:12px;">Found <strong>${list.length}</strong> items sold but not in inventory. Tap <strong>Add</strong> to add any to your stock.</div>${cards}`,
    );
  } catch (e) {
    _aiShowResult(
      '<div class="ai-msg ai-msg-err">Error: ' +
        escapeHtml(e.message) +
        "</div>",
    );
  }
}

function aiAddToInventory(code, name) {
  closeAIPanel();
  showPage("add");
  setTimeout(async () => {
    const _defaultType = types.find(
      (t) => t.name === "General" && isCategoryActive(t),
    )
      ? "General"
      : "";
    setAddFormType(_defaultType, { skipTypeChange: false });
    await new Promise((r) => setTimeout(r, 80));
    const el = (id) => document.getElementById(id);
    if (el("f-code")) el("f-code").value = code;
    if (el("f-name")) el("f-name").value = name;
    if (el("f-notes")) el("f-notes").value = "";
    setItemMode(true);
    toast("Pre-filled — add buy price and save", "");
  }, 100);
}

/** An answer comes from outside, so it is text: only bold, headings and new lines are drawn. */
export const answerHtml = (text) =>
  escapeHtml(text || "No answer came back. Try again.")
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(\S.*?)\*/g, "<em>$1</em>")
    .replace(/^#+\s(.+)/gm, '<div class="ai-section-head">$1</div>')
    .replace(/\n/g, "<br>");

async function aiInsights() {
  _aiShowLoading("📊 Business Insights");
  try {
    const ctx = await _aiContext();
    const prompt =
      ctx +
      "\n\nAnalyse this business data and give:\n1. Top 3 best-selling items\n2. Top 3 highest-profit items\n3. Items not selling (qty > 0 but 0 sales)\n4. 2-3 actionable recommendations for the shop owner\nKeep it concise and practical.";
    const sys =
      "You are a friendly business advisor for a small Kenyan retail shop. Be concise, use bullet points, mention specific item names and numbers. Use KES for currency.";
    const text = await _callGemini(prompt, sys);
    const html = answerHtml(text);
    _aiShowResult('<div class="ai-msg ai-msg-ai">' + html + "</div>");
  } catch (e) {
    _aiShowResult(
      '<div class="ai-msg ai-msg-err">Error: ' +
        escapeHtml(e.message) +
        "</div>",
    );
  }
}

async function aiSendQuestion() {
  const inp = document.getElementById("ai-ask-input");
  const q = (inp?.value || "").trim();
  if (!q) return;
  if (inp) inp.value = "";

  const body = document.getElementById("ai-chat-body");
  body.innerHTML +=
    '<div class="ai-msg ai-msg-user">' + escapeHtml(q) + "</div>";
  body.innerHTML +=
    '<div class="ai-loading" id="ai-inline-loading"><span class="ai-dot"></span><span class="ai-dot"></span><span class="ai-dot"></span></div>';
  body.scrollTop = body.scrollHeight;

  try {
    const ctx = await _aiContext();
    const prompt = ctx + "\n\nUser question: " + q;
    const sys =
      "You are a helpful business assistant for Mandela General Stores, a small Kenyan retail shop. Use the inventory and sales data provided. Be concise and practical. Use KES for currency.";
    const text = await _callGemini(prompt, sys);
    const el = document.getElementById("ai-inline-loading");
    if (el) el.remove();
    const html = answerHtml(text);
    body.innerHTML += '<div class="ai-msg ai-msg-ai">' + html + "</div>";
    body.scrollTop = body.scrollHeight;
  } catch (e) {
    const el = document.getElementById("ai-inline-loading");
    if (el) el.textContent = "Error: " + e.message;
  }
}

function _aiShowFab() {
  const fab = document.getElementById("ai-fab");
  if (!fab) return;
  fab.style.display = "none"; // Opened from the More page instead.
  fab.style.opacity = getGeminiKey() ? "1" : "0.5";
  fab.title = getGeminiKey()
    ? "AI assistant"
    : "AI Assistant — add API key in Settings";
}

window.saveGeminiKey = saveGeminiKey;
window.clearGeminiKey = clearGeminiKey;
window.openAIPanel = openAIPanel;
window.closeAIPanel = closeAIPanel;
window.aiBack = aiBack;
window.aiAskMode = aiAskMode;
window.aiRestockScan = aiRestockScan;
window.aiAddToInventory = aiAddToInventory;
window.aiInsights = aiInsights;
window.aiSendQuestion = aiSendQuestion;

setTimeout(_aiShowFab, 500);
