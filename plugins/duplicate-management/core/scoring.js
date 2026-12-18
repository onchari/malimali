(function (root) {
  const core = (root.DuplicateManagerCore = root.DuplicateManagerCore || {});
  const normalizer = core.normalizer;
  const algorithms = core.algorithms;
  const variants = core.variants;
  const DEFAULT_WEIGHTS = Object.freeze({
    code: 35,
    name: 30,
    price: 15,
    variant: 10,
    type: 5,
    notes: 5,
  });

  function priceSimilarity(left, right) {
    const a = Number(left);
    const b = Number(right);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    if (a === b) return 100;
    const max = Math.max(Math.abs(a), Math.abs(b));
    return max ? Math.max(0, Math.round((1 - (Math.abs(a - b) / max) * 2) * 100)) : 100;
  }

  function levelFor(score, thresholds) {
    const levels = {
      veryHigh: 95,
      high: 85,
      medium: 70,
      low: 50,
      ...(thresholds || {}),
    };
    if (score >= levels.veryHigh) return "very_high";
    if (score >= levels.high) return "high";
    if (score >= levels.medium) return "medium";
    if (score >= levels.low) return "low";
    return "not_stored";
  }

  function scoreProductPair(left, right, options) {
    const config = options || {};
    const weights = { ...DEFAULT_WEIGHTS, ...(config.weights || {}) };
    const codeA = normalizer.normalizeCode(left.code);
    const codeB = normalizer.normalizeCode(right.code);
    const codeFamilyA = normalizer.normalizeCodeFamily(left.code);
    const codeFamilyB = normalizer.normalizeCodeFamily(right.code);
    const sameCodeFamily = Boolean(
      codeFamilyA && codeFamilyA === codeFamilyB,
    );
    const codeDistance =
      codeA && codeB
        ? algorithms.editDistance(codeA, codeB)
        : null;
    const nameA = normalizer.normalizeName(
      left.name,
      config.abbreviations,
      config.synonyms,
    );
    const nameB = normalizer.normalizeName(
      right.name,
      config.abbreviations,
      config.synonyms,
    );
    const nameScore = Math.max(
      algorithms.jaroWinkler(nameA, nameB),
      algorithms.levenshteinSimilarity(nameA, nameB),
      algorithms.tokenSimilarity(nameA, nameB),
    );
    const variantA = variants.extractVariantAttributes(left, config);
    const variantB = variants.extractVariantAttributes(right, config);
    const variantComparison = variants.compareVariantAttributes(variantA, variantB);
    const explicitVariantA = variantA.explicit;
    const explicitVariantB = variantB.explicit;
    const buyPriceA = Number(left.buyPrice ?? left.buy);
    const buyPriceB = Number(right.buyPrice ?? right.buy);
    const sameBuyPrice =
      (left.buyPrice == null &&
        left.buy == null &&
        right.buyPrice == null &&
        right.buy == null) ||
      (Number.isFinite(buyPriceA) &&
        Number.isFinite(buyPriceB) &&
        buyPriceA === buyPriceB);
    const sameCode =
      !!codeA &&
      !!codeB &&
      (codeA === codeB || (sameCodeFamily && nameScore >= 70));
    const sameCodeVariant =
      sameCode &&
      sameBuyPrice &&
      !variantComparison.different &&
      Boolean(explicitVariantA) === Boolean(explicitVariantB) &&
      (!explicitVariantA || explicitVariantA === explicitVariantB);
    const samePrice =
      Number(left.sellPrice ?? left.sell ?? 0) ===
        Number(right.sellPrice ?? right.sell ?? 0) &&
      Number(left.buyPrice ?? left.buy ?? 0) ===
        Number(right.buyPrice ?? right.buy ?? 0);
    const genericName = (value) => {
      const words = normalizer
        .normalizeName(value, config.abbreviations, config.synonyms)
        .split(" ");
      const genericWords = new Set([
        ...core.candidates.genericWords,
        ...((config.genericNames || []).map((word) =>
          normalizer.normalizeText(word, config.abbreviations),
        )),
      ]);
      return words.length === 1 && genericWords.has(words[0]);
    };
    const components = {
      code: codeA && codeB
        ? codeA === codeB || sameCodeFamily
          ? 100
          : codeDistance === 1
            ? 60
            : 0
        : null,
      name: nameA && nameB
        ? genericName(left.name) && genericName(right.name)
          ? Math.min(40, nameScore)
          : nameScore
        : null,
      price: (() => {
        const comparisons = [
          priceSimilarity(
            left.sellPrice ?? left.sell,
            right.sellPrice ?? right.sell,
          ),
          priceSimilarity(
            left.buyPrice ?? left.buy,
            right.buyPrice ?? right.buy,
          ),
        ].filter((value) => value != null);
        return comparisons.length
          ? Math.round(comparisons.reduce((sum, value) => sum + value, 0) / comparisons.length)
          : null;
      })(),
      variant: !variantComparison.different ? 100 : 0,
      type: left.type && right.type
        ? normalizer.normalizeText(left.type, config.abbreviations) === normalizer.normalizeText(right.type, config.abbreviations)
          ? 100
          : 0
        : null,
      notes: left.notes && right.notes
        ? algorithms.tfidfCosine(left.notes, right.notes, config.notesCorpus || [])
        : null,
    };
    const used = Object.entries(weights).filter(
      ([key]) => components[key] != null,
    );
    const totalWeight = used.reduce((sum, [key, weight]) => sum + weight, 0);
    let score = totalWeight
      ? Math.round(
          used.reduce((sum, [key, weight]) => sum + components[key] * weight, 0) /
            totalWeight,
        )
      : 0;
    if (sameCodeVariant) score = 100;
    else if (sameCode && !variantComparison.different)
      score = Math.max(score, sameBuyPrice ? 100 : 75);
    else if (
      !codeA &&
      !codeB &&
      sameBuyPrice &&
      !variantComparison.different &&
      nameScore >= 70
    )
      score = Math.max(score, nameScore);
    const hardDifferentVariant = variantComparison.different;
    if (hardDifferentVariant) score = 0;
    if (
      codeA &&
      codeB &&
      codeDistance > 1 &&
      !(nameA === nameB && samePrice) &&
      !sameCodeVariant
    )
      score = Math.min(score, 69);
    const level = levelFor(score, config.thresholds);
    const same = [];
    const different = [];
    for (const [key, value] of Object.entries(components)) {
      if (value == null) continue;
      if (key === "name" || key === "price") {
        if (value >= 95) same.push(key);
        else if (value < 70) different.push(key);
      } else if (value === 100) same.push(key);
      else if (value === 0) different.push(key);
    }
    const explanation = {
      exact: sameCodeVariant,
      score,
      level,
      reasons: sameCodeVariant
        ? ["Same normalized code and variant"]
        : (config.candidateReasons || []).slice(),
      same,
      different: [...different, ...variantComparison.differences],
    };
    return {
      score,
      level,
      exact: sameCodeVariant,
      differentVariant: hardDifferentVariant,
      components,
      explanation,
      stored: level !== "not_stored",
    };
  }

  core.scoring = Object.freeze({
    scoreProductPair,
    defaultWeights: DEFAULT_WEIGHTS,
    levelFor,
  });
})(typeof self !== "undefined" ? self : window);
