(function (root) {
  const core = (root.DuplicateManagerCore = root.DuplicateManagerCore || {});
  const normalizer = core.normalizer;
  const algorithms = core.algorithms;
  const GENERIC_WORDS = new Set([
    "a", "an", "and", "new", "of", "product", "shoe", "shoes", "the",
  ]);
  const MAX_BLOCK_SIZE = 250;

  function itemIdentity(item) {
    return String(item.fbId || (item.id == null ? "" : "local:" + item.id));
  }

  function pairKey(left, right) {
    return [itemIdentity(left), itemIdentity(right)].sort().join("|");
  }

  function addPairsFromBlock(items, reasons, pairs) {
    const ordered = [...items].sort((a, b) =>
      itemIdentity(a).localeCompare(itemIdentity(b)),
    );
    const chunks = [];
    if (ordered.length <= MAX_BLOCK_SIZE) chunks.push(ordered);
    else {
      const partitions = new Map();
      for (const item of ordered) {
        const key =
          normalizer.normalizeCode(item.code || "").slice(0, 2) ||
          normalizer.normalizeText(item.name || "").slice(0, 2);
        if (!partitions.has(key)) partitions.set(key, []);
        partitions.get(key).push(item);
      }
      for (const partition of partitions.values())
        for (let i = 0; i < partition.length; i += MAX_BLOCK_SIZE)
          chunks.push(partition.slice(i, i + MAX_BLOCK_SIZE));
    }
    for (const chunk of chunks) {
      for (let left = 0; left < chunk.length; left += 1) {
        for (let right = left + 1; right < chunk.length; right += 1) {
          const a = chunk[left];
          const b = chunk[right];
          const key = pairKey(a, b);
          if (!key || key === "|") continue;
          if (!pairs.has(key)) pairs.set(key, { items: [a, b], reasons: new Set() });
          reasons.forEach((reason) => pairs.get(key).reasons.add(reason));
        }
      }
    }
  }

  function generateProductCandidates(items, options) {
    const abbreviations = options && options.abbreviations;
    const genericWords = new Set([
      ...GENERIC_WORDS,
      ...((options && options.genericNames) || []).map((word) =>
        normalizer.normalizeText(word, abbreviations),
      ),
    ]);
    const blocks = new Map();
    const add = (key, item) => {
      if (!key) return;
      if (!blocks.has(key)) blocks.set(key, []);
      blocks.get(key).push(item);
    };
    const prepared = items
      .filter(
        (item) =>
          item &&
          !item.archived &&
          !item._syncDeleted &&
          !["merged", "deleted"].includes(item.status),
      )
      .map((item) => ({
        ...item,
        _dupCode: normalizer.normalizeCode(item.code),
        _dupCodeFamily: normalizer.normalizeCodeFamily(item.code),
        _dupName: normalizer.normalizeName(
          item.name,
          abbreviations,
          options && options.synonyms,
        ),
      }));
    for (const item of prepared) {
      const variant = core.variants.extractVariantAttributes(item, options);
      item._dupVariant = JSON.stringify(variant);
      if (item._dupCode) {
        add("code:" + item._dupCode, item);
        if (item._dupCodeFamily)
          add("code-family:" + item._dupCodeFamily, item);
        add("codevariant:" + item._dupCode + "|" + item._dupVariant, item);
        if (item._dupCode.length >= 4) {
          add("code-near:" + item._dupCode, item);
          for (let i = 0; i < item._dupCode.length; i += 1) {
            add(
              "code-near:" + item._dupCode.slice(0, i) + "*" + item._dupCode.slice(i + 1),
              item,
            );
          }
        }
      }
      const firstWord = item._dupName.split(" ").find(
        (word) => word.length > 1 && !genericWords.has(word),
      );
      const buyPrice = Number(item.buyPrice ?? item.buy);
      if (Number.isFinite(buyPrice))
        add("buy-name:" + buyPrice + "|" + item._dupName, item);
      if (firstWord)
        add(
          "name-type:" + firstWord + "|" + normalizer.normalizeText(item.type || ""),
          item,
        );
      if (!item._dupCode) {
        const significantWords = item._dupName
          .split(" ")
          .filter((word) => word.length > 1 && !genericWords.has(word));
        if (Number.isFinite(buyPrice)) {
          for (const word of significantWords.slice(0, 3))
            add("buy-word:" + buyPrice + "|" + word, item);
          if (significantWords.length) {
            const sound = algorithms.soundex(significantWords[0]);
            if (sound) add("buy-sound:" + buyPrice + "|" + sound, item);
          }
        }
      }
      const nameAndCode = normalizer.normalizeText(
        String(item.name || "") + " " + String(item.code || ""),
        abbreviations,
      );
      for (const model of new Set(nameAndCode.match(/\b\d{3,}\b/g) || []))
        add("model:" + model, item);
      if (item.source === "off-stock-sale" || item.incomplete) {
        const firstWord = item._dupName.split(" ").find(
          (word) => word.length > 1 && !genericWords.has(word),
        );
        for (const other of firstWord ? prepared : []) {
          if (other.id === item.id || other.source === "off-stock-sale") continue;
          const a = item._dupName;
          const b = other._dupName;
          if (
            a &&
            b &&
            b.split(" ").includes(firstWord) &&
            (a === b || a.includes(b) || b.includes(a))
          ) {
            add("offstock-name:" + [a, b].sort().join("|"), item);
            add("offstock-name:" + [a, b].sort().join("|"), other);
          }
        }
      }
    }

    const pairs = new Map();
    for (const [key, block] of blocks) {
      if (block.length < 2) continue;
      const reason =
        key.startsWith("codevariant:")
          ? "same_normalized_code_and_variant"
          : key.startsWith("code:")
            ? "same_normalized_code"
            : key.startsWith("code-family:")
              ? "same_code_number"
            : key.startsWith("code-near:")
              ? "near_code"
              : key.startsWith("name-type:")
                ? "name_and_type"
                : key.startsWith("model:")
                  ? "same_model_number"
                  : key.startsWith("buy-")
                    ? "same_buy_price_and_name"
                    : "off_stock_name";
      addPairsFromBlock(block, [reason], pairs);
    }
    return [...pairs.values()].map((pair) => ({
      items: pair.items,
      reasons: [...pair.reasons],
    }));
  }

  function generateCustomerCandidates(customers) {
    const blocks = new Map();
    const add = (key, person) => {
      if (!key) return;
      if (!blocks.has(key)) blocks.set(key, []);
      blocks.get(key).push(person);
    };
    for (const person of customers || []) {
      const phone = normalizer.normalizePhone(person.phone);
      const email = normalizer.normalizeEmail(person.email);
      if (phone) add("phone:" + phone, person);
      if (email) add("email:" + email, person);
      const names = normalizer.normalizeText(person.name || "").split(" ");
      const surname = names[names.length - 1];
      const initial = names[0] && names[0][0];
      if (surname && initial)
        add(
          "name:" + algorithms.soundex(surname) + "|" + initial,
          person,
        );
    }
    const pairs = new Map();
    for (const [key, people] of blocks) {
      const reason = key.startsWith("phone:")
        ? "same_phone"
        : key.startsWith("email:")
          ? "same_email"
          : "surname_and_initial";
      addPairsFromBlock(people, [reason], pairs);
    }
    return [...pairs.values()].map((pair) => ({
      items: pair.items,
      reasons: [...pair.reasons],
    }));
  }

  core.candidates = Object.freeze({
    generateProductCandidates,
    generateCustomerCandidates,
    genericWords: GENERIC_WORDS,
    maxBlockSize: MAX_BLOCK_SIZE,
  });
})(typeof self !== "undefined" ? self : window);
