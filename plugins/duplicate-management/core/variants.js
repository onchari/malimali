(function (root) {
  const core = (root.DuplicateManagerCore = root.DuplicateManagerCore || {});
  const normalizer = core.normalizer;
  const DEFAULT_COLOURS = Object.freeze([
    "black",
    "white",
    "red",
    "brown",
    "blue",
    "green",
    "yellow",
    "pink",
    "grey",
    "gray",
    "purple",
    "orange",
  ]);

  function unique(values) {
    return [...new Set(values.filter(Boolean))].sort();
  }

  function extractVariantAttributes(item, config) {
    const abbreviations = config && config.abbreviations;
    const synonyms = config && config.synonyms;
    const name = normalizer.normalizeUnits(
      normalizer.normalizeText(item.name || "", abbreviations, synonyms),
    );
    const code = normalizer.normalizeCode(item.code || "");
    const explicit = normalizer.normalizeUnits(
      normalizer.normalizeText(
        item.isShoe ? item.variant || item.size || "" : item.variant || item.size || item.sizeSet || "",
        abbreviations,
      ),
    );
    const sizeSet = normalizer.normalizeUnits(
      normalizer.normalizeText(item.sizeSet || "", abbreviations),
    );
    const text = [name, code, explicit, sizeSet].join(" ");
    const measures = [];
    for (const match of text.matchAll(/\b(\d+(?:\.\d+)?)(ml|g|mm|pcs|tier|fold|pack|x)\b/g))
      measures.push(match[1] + match[2]);
    const itemCode = normalizer.normalizeCode(item.code || "");
    const nameCode = normalizer.normalizeCode(item.name || "");
    const codeNumbers = new Set(
      itemCode && nameCode.startsWith(itemCode)
        ? (String(item.code || "").match(/\d{3,}/g) || []).map(String)
        : [],
    );
    const nameNumbers = unique(
      (name.match(/\d+(?:\.\d+)?/g) || []).filter(
        (number) => !codeNumbers.has(number),
      ),
    );
    const modelNumbers = unique(
      (String(item.name || "") + " " + String(item.code || ""))
        .match(/\b\d{3,}\b/g) || [],
    );
    const shoeRanges = unique(
      (String(item.name || "") + " " + sizeSet)
        .toLowerCase()
        .match(/\b(?:adults?|kids?|children|men|women)?\s*\d{2}\s*[-–]\s*\d{2}\b/g) || [],
    ).map((range) => range.replace(/\s+/g, ""));
    const colourWords = new Set(
      (config && config.colours) || DEFAULT_COLOURS,
    );
    const colours = unique(
      normalizer
        .normalizeText(item.name || "", abbreviations, synonyms)
        .split(" ")
        .filter((word) => colourWords.has(word)),
    );
    return {
      explicit: item.isShoe ? explicit : explicit || sizeSet,
      measures: unique(measures),
      nameNumbers,
      modelNumbers,
      shoeRanges,
      colours,
      isShoe: !!item.isShoe,
    };
  }

  function compareVariantAttributes(left, right) {
    const differences = [];
    const fields = [
      "explicit",
      "measures",
      "nameNumbers",
      "modelNumbers",
      "shoeRanges",
      "colours",
    ];
    for (const field of fields) {
      const a = Array.isArray(left[field]) ? left[field] : left[field] ? [left[field]] : [];
      const b = Array.isArray(right[field]) ? right[field] : right[field] ? [right[field]] : [];
      if (
        (a.length && b.length && a.join("|") !== b.join("|")) ||
        (field === "nameNumbers" &&
          (a.length || b.length) &&
          a.join("|") !== b.join("|"))
      )
        differences.push(field);
    }
    if ((left.isShoe || right.isShoe) && left.isShoe !== right.isShoe)
      differences.push("item kind");
    return {
      different: differences.length > 0,
      differences,
    };
  }

  core.variants = Object.freeze({
    extractVariantAttributes,
    compareVariantAttributes,
    defaultColours: DEFAULT_COLOURS,
  });
})(typeof self !== "undefined" ? self : window);
