(function (root) {
  const core = (root.DuplicateManagerCore = root.DuplicateManagerCore || {});
  const DEFAULT_ABBREVIATIONS = Object.freeze({
    watts: "watt",
    tiers: "tier",
    litres: "l",
    liter: "l",
    liters: "l",
    litre: "l",
    ltr: "l",
    lt: "l",
    kilogram: "kg",
    kilograms: "kg",
    grams: "g",
    centimetres: "cm",
    centimeters: "cm",
    millimetres: "mm",
    millimeters: "mm",
    pieces: "pcs",
    piece: "pcs",
  });
  const UNIT_TO_BASE = Object.freeze({
    l: { unit: "ml", multiplier: 1000 },
    ml: { unit: "ml", multiplier: 1 },
    kg: { unit: "g", multiplier: 1000 },
    g: { unit: "g", multiplier: 1 },
    cm: { unit: "mm", multiplier: 10 },
    mm: { unit: "mm", multiplier: 1 },
  });

  function normalizeText(value, abbreviations, synonyms) {
    let text = String(value == null ? "" : value)
      .toLowerCase()
      .trim()
      .replace(/([a-z])(\d)/g, "$1 $2")
      .replace(/(\d)([a-z])/g, "$1 $2")
      .replace(/[^\p{L}\p{N}.]+/gu, " ")
      .replace(/\s+/g, " ");
    const map = { ...DEFAULT_ABBREVIATIONS, ...(abbreviations || {}) };
    const words = text
      .split(" ")
      .map((word) => map[word] || word);
    const synonymMap = new Map();
    const addPair = (left, right) => {
      const a = String(left || "").trim().toLowerCase();
      const b = String(right || "").trim().toLowerCase();
      if (!a || !b) return;
      const canonical = [a, b].sort()[0];
      synonymMap.set(a, canonical);
      synonymMap.set(b, canonical);
    };
    if (Array.isArray(synonyms)) {
      for (const pair of synonyms) {
        if (Array.isArray(pair)) addPair(pair[0], pair[1]);
        else if (pair && typeof pair === "object")
          addPair(pair.left || pair.a, pair.right || pair.b);
      }
    } else if (synonyms && typeof synonyms === "object") {
      for (const [left, right] of Object.entries(synonyms)) {
        if (Array.isArray(right))
          for (const word of right) addPair(left, word);
        else addPair(left, right);
      }
    }
    return words.map((word) => synonymMap.get(word) || word).join(" ");
  }

  function normalizeCode(value) {
    return String(value == null ? "" : value)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
  }

  function normalizeCodeFamily(value) {
    const code = normalizeCode(value);
    const numericSuffix = code.match(/\d{4,}$/);
    return numericSuffix ? numericSuffix[0] : code;
  }

  function normalizeName(value, abbreviations, synonyms) {
    return normalizeText(value, abbreviations, synonyms)
      .split(" ")
      .map((word) => {
        if (word.length > 4 && word.endsWith("ies"))
          return word.slice(0, -3) + "y";
        if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss"))
          return word.slice(0, -1);
        return word;
      })
      .join(" ");
  }

  function normalizeUnits(value) {
    return String(value == null ? "" : value)
      .toLowerCase()
      .replace(
        /(\d+(?:\.\d+)?)\s*(litres?|liters?|ltr|lt|ml|l|kilograms?|kg|grams?|g|centimetres?|centimeters?|cm|millimetres?|millimeters?|mm)\b/g,
        (_match, number, rawUnit) => {
          const unit = DEFAULT_ABBREVIATIONS[rawUnit] || rawUnit;
          const base = UNIT_TO_BASE[unit];
          if (!base) return Number(number) + unit;
          const amount = Number(number) * base.multiplier;
          return Number.isInteger(amount)
            ? amount + base.unit
            : Number(amount.toFixed(4)) + base.unit;
        },
      )
      .replace(/(\d+(?:\.\d+)?)\s+(pcs|tiers?|folds?|packs?|x)\b/g, "$1$2")
      .replace(/[^\p{L}\p{N}.]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizePhone(value) {
    let digits = String(value == null ? "" : value).replace(/\D/g, "");
    if (digits.startsWith("0") && digits.length === 10)
      digits = "254" + digits.slice(1);
    if (digits.startsWith("7") && digits.length === 9) digits = "254" + digits;
    return digits;
  }

  function normalizeEmail(value) {
    return String(value == null ? "" : value).trim().toLowerCase();
  }

  core.normalizer = Object.freeze({
    normalizeText,
    normalizeName,
    normalizeCode,
    normalizeCodeFamily,
    normalizeUnits,
    normalizePhone,
    normalizeEmail,
  });
})(typeof self !== "undefined" ? self : window);
