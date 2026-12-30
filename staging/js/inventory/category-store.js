// Default categories and category loading.

import { dbAdd, dbAll, dbPut } from "../db/store.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { setTypes, types } from "./catalog-state.js?build=f2f2b6aaa7da";
import {
  _legacyFootwearName,
  _normTypeId,
  isFootwearType,
} from "./category-tree.js?build=f2f2b6aaa7da";
import { renderAllTypeDropdowns } from "./category-picker.js?build=f2f2b6aaa7da";

const DEFAULT_TYPES = [
  {
    name: "Footwear",
    emoji: "👟",
    color: "#1e3a5f",
    active: true,
    parentId: null,
    isFootwear: true,
    sortOrder: 1,
  },
  {
    name: "Clothes",
    emoji: "👕",
    color: "#2d1b4e",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 2,
  },
  {
    name: "Plastics",
    emoji: "🪣",
    color: "#1a3a2a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 3,
  },
  {
    name: "Gas",
    emoji: "⛽",
    color: "#1e7a3e",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 4,
  },
  {
    name: "Electronics",
    emoji: "📱",
    color: "#1e2a3a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 5,
  },
  {
    name: "Food",
    emoji: "🍱",
    color: "#3a2a1a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 6,
  },
  {
    name: "Cosmetics",
    emoji: "💄",
    color: "#3a1a2a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 7,
  },
  {
    name: "General",
    emoji: "📦",
    color: "#1e293b",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 8,
  },
];

export async function normalizeTypeRecords() {
  setTypes(await dbAll("types"));
  for (const t of types) {
    let changed = false;
    if (t.active == null) {
      t.active = true;
      changed = true;
    }
    if (t.parentId === undefined || t.parentId === "") {
      if (t.parentId !== null) {
        t.parentId = null;
        changed = true;
      }
    } else {
      const pid = _normTypeId(t.parentId);
      if (pid !== t.parentId) {
        t.parentId = pid;
        changed = true;
      }
    }
    if (t.isFootwear == null) {
      t.isFootwear = _legacyFootwearName(t.name);
      changed = true;
    }
    if (t.sortOrder == null) {
      t.sortOrder = t.id || 0;
      changed = true;
    }
    // Icons and colors go straight into the page, and now arrive from other phones.
    const emoji = String(t.emoji || "📦").replace(/[<>&"'`]/g, "").slice(0, 16) || "📦";
    const color = /^(#[0-9a-f]{3,8}|var\(--[\w-]+\))$/i.test(t.color || "") ? t.color : "#1e293b";
    if (emoji !== t.emoji || color !== t.color) {
      Object.assign(t, { emoji, color });
      changed = true;
    }
    if (changed) await dbPut("types", t);
  }
  setTypes(await dbAll("types"));
}

export async function loadTypes() {
  try {
    setTypes(await dbAll("types"));
    if (types.length === 0) {
      for (const t of DEFAULT_TYPES) await dbAdd("types", { ...t });
      setTypes(await dbAll("types"));
    }
    await normalizeTypeRecords();
    if (!types.some((t) => isFootwearType(t.name))) {
      await dbAdd("types", { ...DEFAULT_TYPES[0] });
      setTypes(await dbAll("types"));
      await normalizeTypeRecords();
    }
    renderAllTypeDropdowns();
  } catch (e) {
    console.error("[loadTypes]", e);
    toast("Error: " + e.message, "err");
  }
}

window.normalizeTypeRecords = normalizeTypeRecords;
window.loadTypes = loadTypes;
