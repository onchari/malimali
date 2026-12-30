// Imports items from a photo of a handwritten stock list.

import { requirePermission } from "../auth/access.js?build=01bb3a137a77";
import { Validate } from "../ui/validation.js?build=01bb3a137a77";
import { once } from "../ui/once.js?build=01bb3a137a77";
import {
  createItem,
  receiveStock,
  STOCK_SOURCES,
} from "../inventory/stock-transactions.js?build=01bb3a137a77";
import { agreeToImport } from "../inventory/stock-questions.js?build=01bb3a137a77";
import { escapeHtml, money, sanitiseCode } from "../core/format.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { updateHeader } from "../ui/refresh.js?build=01bb3a137a77";
import {
  allItems,
  setAllItems,
  types,
  activeItems,
} from "../inventory/catalog-state.js?build=01bb3a137a77";
import { enrichShoeItems } from "../inventory/shoe-sizes.js?build=01bb3a137a77";
import { getGeminiKey } from "../inventory/ai-assistant.js?build=01bb3a137a77";
import { askGemini } from "../inventory/gemini.js?build=01bb3a137a77";
import { renderList } from "../inventory/stock-list.js?build=01bb3a137a77";
import { markWishlistStockedForItem } from "./restock.js?build=01bb3a137a77";
import { renderDashboard } from "../reports/dashboard.js?build=01bb3a137a77";
import { scheduleSync } from "../sync/scheduler.js?build=01bb3a137a77";

// Open a dedicated size detail sheet from the stock list

/* ===== photo-import.js ===== */
let _piExtractedRows = [];
let _piImageDataUrl = "";
function openPhotoImport() {
  _piExtractedRows = [];
  _piImageDataUrl = "";
  const sheet = document.getElementById("photo-import-sheet");
  if (!sheet) return;
  _piShowStep("capture");
  const prevWrap = document.getElementById("pi-preview-wrap");
  if (prevWrap) prevWrap.style.display = "none";
  const img = document.getElementById("pi-image-preview");
  if (img) img.src = "";
  sheet.classList.add("active");
}

function closePhotoImport() {
  const sheet = document.getElementById("photo-import-sheet");
  if (sheet) sheet.classList.remove("active");
}

function _piShowStep(step) {
  const sourceEl = document.getElementById("pi-stock-source");
  if (sourceEl && !sourceEl.options.length)
    sourceEl.innerHTML =
      '<option value="">Choose one *</option>' +
      Object.entries(STOCK_SOURCES)
        .map(([value, text]) => '<option value="' + value + '">' + text + "</option>")
        .join("");
  const steps = ["capture", "loading", "preview", "importing"];
  for (let i = 0; i < steps.length; i++) {
    const el = document.getElementById("pi-step-" + steps[i]);
    if (el) el.style.display = steps[i] === step ? "" : "none";
  }
}

function onPhotoImportFileSelected(input) {
  if (!input || !input.files || !input.files[0]) return;
  const file = input.files[0];
  const reader = new FileReader();
  reader.onload = function (e) {
    _piImageDataUrl = e.target.result;
    // Show thumbnail briefly on capture step
    const img = document.getElementById("pi-image-preview");
    if (img) {
      img.src = _piImageDataUrl;
      img.style.display = "block";
    }
    // Auto-extract — no extra button tap needed
    extractFromPhoto();
  };
  reader.readAsDataURL(file);
}

async function extractFromPhoto() {
  if (!_piImageDataUrl) {
    toast("Please select an image first", "err");
    return;
  }
  const key = getGeminiKey();
  if (!key) {
    toast("Add your Gemini API key in Settings first", "err");
    return;
  }

  _piShowStep("loading");
  // Show photo thumbnail in loading screen for context
  const thumb = document.getElementById("pi-loading-thumb");
  if (thumb && _piImageDataUrl) {
    thumb.src = _piImageDataUrl;
    thumb.style.display = "block";
  }

  try {
    const base64Match = _piImageDataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!base64Match) throw new Error("Invalid image format");
    const mimeType = base64Match[1];
    const base64Data = base64Match[2];

    const prompt =
      "Look at this handwritten stock list image. Extract all inventory items you can see. " +
      "Return ONLY a valid JSON array (no markdown, no code fences, no explanation) where each element has these fields: " +
      '"name" (string, product name), "code" (string, short product code or abbreviation, uppercase, max 12 chars), ' +
      '"category" (string, product category if visible, else empty string), ' +
      '"qty" (number, quantity, default 0 if not visible), ' +
      '"buyPrice" (number, buying/cost price, default 0 if not visible), ' +
      '"sellPrice" (number, selling price; extract it when visible, otherwise return 0 so the user can enter it). ' +
      "Never omit the selling price field. " +
      "Return an empty array [] if no items are found. Output only the JSON array.";

    let rawText = await askGemini(key, {
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64Data } },
          ],
        },
      ],
      generationConfig: { temperature: 0.1, maxOutputTokens: 16384 },
    });

    // Strip markdown code fences if present
    rawText = rawText.trim();
    rawText = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/, "")
      .trim();

    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) throw new Error("AI did not return an array");

    _piExtractedRows = parsed.map(function (r) {
      return {
        name: String(r.name || "").trim(),
        code: String(r.code || "")
          .trim()
          .toUpperCase(),
        category: String(r.category || "").trim(),
        qty: parseFloat(r.qty) || 0,
        buyPrice: parseFloat(r.buyPrice) || 0,
        sellPrice: parseFloat(r.sellPrice) || 0,
      };
    });

    if (_piExtractedRows.length === 0) {
      toast("No items found in image. Try a clearer photo.", "err");
      _piShowStep("capture");
      return;
    }

    _piRenderPreviewTable();
    _piShowStep("preview");
  } catch (err) {
    console.error("[PhotoImport] extractFromPhoto error:", err);
    toast("AI extraction failed: " + (err.message || "Unknown error"), "err");
    _piShowStep("capture");
  }
}

function _piRenderPreviewTable() {
  const tbody = document.getElementById("pi-preview-tbody");
  if (!tbody) return;

  const badge = document.getElementById("pi-count-badge");
  if (badge)
    badge.textContent =
      _piExtractedRows.length +
      " item" +
      (_piExtractedRows.length !== 1 ? "s" : "");

  // Build category options from global types array
  let catOptions = '<option value="">— None —</option>';
  const sortedTypes = (types || []).slice().sort(function (a, b) {
    return (a.name || "").localeCompare(b.name || "");
  });
  for (let ti = 0; ti < sortedTypes.length; ti++) {
    const t = sortedTypes[ti];
    catOptions +=
      '<option value="' +
      escapeHtml(t.name) +
      '">' +
      escapeHtml((t.emoji || "") + " " + t.name) +
      "</option>";
  }

  let html = "";
  for (let i = 0; i < _piExtractedRows.length; i++) {
    const row = _piExtractedRows[i];
    const catSel = catOptions.replace(
      'value="' + escapeHtml(row.category) + '"',
      'value="' + escapeHtml(row.category) + '" selected',
    );
    html +=
      '<tr id="pi-row-' +
      i +
      '">' +
      '<td><input class="pi-cell" type="text" value="' +
      escapeHtml(row.name) +
      '"' +
      ' data-change="_piUpdateRow(' +
      i +
      ',\'name\',this.value)" placeholder="Item name"></td>' +
      '<td><input class="pi-cell pi-mono" type="text" value="' +
      escapeHtml(row.code) +
      '"' +
      ' data-change="_piUpdateRow(' +
      i +
      ',\'code\',this.value)" placeholder="CODE" style="text-transform:none;"></td>' +
      '<td><select class="pi-select" data-change="_piUpdateRow(' +
      i +
      ",'category',this.value)\">" +
      catSel +
      "</select></td>" +
      '<td class="pi-num"><input class="pi-cell pi-num" type="number" value="' +
      row.qty +
      '" min="0"' +
      ' data-change="_piUpdateRow(' +
      i +
      ",'qty',this.value)\"></td>" +
      '<td class="pi-num"><input class="pi-cell pi-num" type="number" value="' +
      row.buyPrice +
      '" min="0"' +
      ' data-change="_piUpdateRow(' +
      i +
      ",'buyPrice',this.value)\"></td>" +
      '<td class="pi-num"><input class="pi-cell pi-num" type="number" value="' +
      row.sellPrice +
      '" min="1" required placeholder="Required"' +
      ' data-change="_piUpdateRow(' +
      i +
      ",'sellPrice',this.value)\"></td>" +
      '<td><button class="pi-del-btn" data-click="_piDeleteRow(' +
      i +
      ')" title="Remove row">' +
      '<i class="fa-solid fa-trash-can"></i></button></td>' +
      "</tr>";
  }
  tbody.innerHTML = html;
}

function _piUpdateRow(i, field, value) {
  if (!_piExtractedRows[i]) return;
  if (field === "qty" || field === "buyPrice" || field === "sellPrice") {
    _piExtractedRows[i][field] = parseFloat(value) || 0;
  } else {
    _piExtractedRows[i][field] = String(value || "").trim();
  }
}

function _piDeleteRow(i) {
  _piExtractedRows.splice(i, 1);
  _piRenderPreviewTable();
}

function piAddRow() {
  _piExtractedRows.push({
    name: "",
    code: "",
    category: "",
    qty: 0,
    buyPrice: 0,
    sellPrice: 0,
  });
  _piRenderPreviewTable();
  // Scroll to new row
  const tbody = document.getElementById("pi-preview-tbody");
  if (tbody) {
    const rows = tbody.querySelectorAll("tr");
    if (rows.length)
      rows[rows.length - 1].scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
  }
}

async function _importPhotoItems() {
  if (!requirePermission("addStock")) return;
  const source = document.getElementById("pi-stock-source")?.value || "";
  if (!source) {
    Validate.fail("Choose how you got this stock", "pi-stock-source");
    return;
  }
  // Collect current input values from DOM (user may have typed without triggering onchange)
  const tbody = document.getElementById("pi-preview-tbody");
  if (tbody) {
    const domRows = tbody.querySelectorAll('tr[id^="pi-row-"]');
    for (let di = 0; di < domRows.length; di++) {
      const inputs = domRows[di].querySelectorAll("input, select");
      const idx = parseInt(domRows[di].id.replace("pi-row-", ""), 10);
      if (isNaN(idx) || !_piExtractedRows[idx]) continue;
      const fields = ["name", "code", "category", "qty", "buyPrice", "sellPrice"];
      for (let fi = 0; fi < inputs.length && fi < fields.length; fi++) {
        const val = inputs[fi].value;
        const fld = fields[fi];
        if (fld === "qty" || fld === "buyPrice" || fld === "sellPrice") {
          _piExtractedRows[idx][fld] = parseFloat(val) || 0;
        } else {
          _piExtractedRows[idx][fld] = String(val || "").trim();
        }
      }
    }
  }

  // Validate rows
  const valid = [];
  let skipped = 0;
  for (let vi = 0; vi < _piExtractedRows.length; vi++) {
    const r = _piExtractedRows[vi];
    if (!r.name || !r.code) {
      skipped++;
      continue;
    }
    valid.push(r);
  }

  if (valid.length === 0) {
    toast("No valid rows (name + code required for each item)", "err");
    return;
  }

  const invalidPrices = [];
  for (let pi = 0; pi < valid.length; pi++) {
    const priceRow = valid[pi];
    const sellPrice = Number(priceRow.sellPrice);
    const buyPrice = Number(priceRow.buyPrice) || 0;
    if (!Number.isFinite(sellPrice) || sellPrice <= 0) {
      invalidPrices.push(priceRow.name + " (enter a selling price)");
    } else if (buyPrice > 0 && sellPrice < buyPrice) {
      invalidPrices.push(priceRow.name + " (selling price is below buying price)");
    }
  }
  if (invalidPrices.length) {
    _piShowStep("preview");
    toast(
      "Enter a valid selling price for: " + invalidPrices.join("; "),
      "err",
    );
    return;
  }

  const cost = money(valid.reduce((sum, row) => sum + (Number(row.qty) || 0) * (Number(row.buyPrice) || 0), 0));
  const agreed = await agreeToImport(source, cost);
  if (!agreed) return;
  _piShowStep("importing");

  let imported = 0;
  let restocked = 0;
  let errors = 0;

  for (let ii = 0; ii < valid.length; ii++) {
    const row = valid[ii];

    // Update progress UI
    const pct = Math.round(((ii + 1) / valid.length) * 100);
    const fill = document.getElementById("pi-progress-fill");
    const label = document.getElementById("pi-progress-label");
    if (fill) fill.style.width = pct + "%";
    if (label)
      label.textContent =
        "Importing " +
        (ii + 1) +
        " of " +
        valid.length +
        ": " +
        escapeHtml(row.name);

    try {
      const buy = money(row.buyPrice) || 0;
      const sell = money(row.sellPrice) || 0;
      const qty = Number(row.qty) || 0;
      if (!Number.isInteger(qty) || qty < 0) throw new Error("Quantity must be a whole number");
      const code = sanitiseCode(row.code);
      const existing = (await activeItems()).find(function (item) {
        return String(item.code || "").toUpperCase() === code;
      });
      if (existing) {
        if (existing.isShoe) throw new Error("Restock footwear by size instead");
        if (qty > 0) {
          const result = await receiveStock({
            itemId: existing.id,
            lines: [{ qty: qty, unitBuy: buy || undefined, sell: sell || undefined }],
            source: source,
            ...agreed,
            label: "Photo import restock",
          });
          await markWishlistStockedForItem(result.item, qty);
        }
        restocked++;
      } else {
        const now = new Date().toISOString();
        const newItem = await createItem(
          {
            code: code,
            name: row.name,
            notes: "",
            type: row.category || "",
            category: row.category || "",
            // A price missing from the list is not known. It is not zero.
            buyPrice: buy || null,
            sellPrice: sell,
            profit: buy ? money(sell - buy) : null,
            isRecord: false,
            isShoe: false,
            hasVariants: false,
            variant: "",
            createdAt: now,
            updatedAt: now,
          },
          { qty: qty, source: source, ...agreed, label: "Photo import" },
        );
        await markWishlistStockedForItem(newItem, qty);
        imported++;
      }
    } catch (rowErr) {
      console.error("[PhotoImport] Row error for", row.code, rowErr);
      errors++;
    }
  }

  // Refresh app state
  setAllItems(await activeItems());
  await enrichShoeItems(allItems);
  renderList();
  renderDashboard();
  updateHeader();
  scheduleSync();

  closePhotoImport();

  let msg = "";
  if (imported > 0)
    msg += imported + " new item" + (imported !== 1 ? "s" : "") + " added. ";
  if (restocked > 0)
    msg += restocked + " item" + (restocked !== 1 ? "s" : "") + " restocked. ";
  if (skipped > 0)
    msg +=
      skipped +
      " row" +
      (skipped !== 1 ? "s" : "") +
      " skipped (missing name/code). ";
  if (errors > 0) msg += errors + " error" + (errors !== 1 ? "s" : "") + ".";

  if (errors > 0 && imported === 0 && restocked === 0) {
    toast(msg.trim() || "Import failed", "err");
  } else {
    toast(msg.trim() || "Import complete", "ok");
  }
}

// Window exports for photo import
window.openPhotoImport = openPhotoImport;
window.closePhotoImport = closePhotoImport;
window.onPhotoImportFileSelected = onPhotoImportFileSelected;
window.extractFromPhoto = extractFromPhoto;
window._piUpdateRow = _piUpdateRow;
window._piDeleteRow = _piDeleteRow;
window.piAddRow = piAddRow;
const importPhotoItems = once(_importPhotoItems);
window.importPhotoItems = importPhotoItems;
