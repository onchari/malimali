(function (root) {
  const core = (root.DuplicateManagerCore = root.DuplicateManagerCore || {});

  function itemIdentity(item) {
    return String(item.fbId || (item.id == null ? "" : "local:" + item.id));
  }

  function groupKeyForPair(left, right, exact) {
    if (exact) {
      const code = core.normalizer.normalizeCode(left.code);
      const variant = core.variants.extractVariantAttributes(left).explicit;
      return "exact:" + code + "|" + variant;
    }
    return "candidate:" + [left.fbId || "local:" + left.id, right.fbId || "local:" + right.id]
      .sort()
      .join("|");
  }

  function isMother(item) {
    return (
      item.isMother === true ||
      item.duplicateRole === "mother" ||
      (Array.isArray(item.aliases) && item.aliases.length > 0)
    );
  }

  function salesByItem(sales) {
    const counts = new Map();
    for (const sale of sales || []) {
      if (sale.cancelled || sale.status === "cancelled") continue;
      const key = String(sale.itemId == null ? "" : sale.itemId);
      if (key)
        counts.set(
          key,
          (counts.get(key) || 0) + Number(sale.qty == null ? 1 : sale.qty),
        );
    }
    return counts;
  }

  function compareIds(left, right) {
    const a = Number(left);
    const b = Number(right);
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a - b;
    return String(left).localeCompare(String(right));
  }

  function createdTime(item) {
    const time = Date.parse(item.createdAt || "");
    return Number.isFinite(time) ? time : Infinity;
  }

  function chooseMother(items, config) {
    const unitsSold = salesByItem(config.sales);
    const mostSold = Math.max(
      0,
      ...items.map(
        (item) =>
          unitsSold.get(String(item.id)) ||
          unitsSold.get(String(item.fbId || "")) ||
          0,
      ),
    );
    const scored = items
      .filter((item) => !["merged", "deleted"].includes(item.status))
      .map((item) => {
        const sold =
          unitsSold.get(String(item.id)) ||
          unitsSold.get(String(item.fbId || "")) ||
          0;
        const cleanName =
          typeof item.name === "string" &&
          item.name.trim() === item.name &&
          !/\s{2,}|[<>{}]/.test(item.name);
        const score = motherScore(item, sold, mostSold, cleanName);
        return { item, score, unitsSold: sold };
      });
    scored.sort(
      (left, right) =>
        right.score - left.score ||
        right.unitsSold - left.unitsSold ||
        createdTime(left.item) - createdTime(right.item) ||
        compareIds(left.item.id, right.item.id),
    );
    return scored[0] || null;
  }

  function motherScore(item, sold, mostSold, cleanName) {
    return (
      (isMother(item) ? 50 : 0) +
      (core.normalizer.normalizeCode(item.code) ? 40 : 0) +
      (item.addedManually || item.source === "manual" || item.createdBy
        ? 25
        : 0) +
      (Number(item.qty || 0) > 0 ? 15 : 0) +
      (sold > 0 && sold === mostSold ? 10 : 0) +
      (cleanName ? 5 : 0)
    );
  }

  function makeProductGroups(results, config) {
    const parent = new Map();
    const find = (key) => {
      const current = parent.get(key);
      if (current == null) {
        parent.set(key, key);
        return key;
      }
      if (current === key) return key;
      const rootKey = find(current);
      parent.set(key, rootKey);
      return rootKey;
    };
    const join = (left, right) => {
      const a = find(left);
      const b = find(right);
      if (a !== b) parent.set([a, b].sort()[1], [a, b].sort()[0]);
    };
    for (const result of results) {
      const identities = result.items.map((item) => String(itemIdentity(item)));
      join(identities[0], identities[1]);
    }
    const components = new Map();
    for (const result of results) {
      const rootKey = find(String(itemIdentity(result.items[0])));
      if (!components.has(rootKey)) components.set(rootKey, []);
      components.get(rootKey).push(result);
    }

    return [...components.values()].map((edges) => {
      const itemMap = new Map();
      for (const edge of edges)
        for (const item of edge.items)
          itemMap.set(String(itemIdentity(item)), item);
      const items = [...itemMap.values()];
      const selection = chooseMother(items, config);
      const motherId = selection ? String(selection.item.id) : "";
      const sortedItems = items.sort((left, right) => {
        if (String(left.id) === motherId) return -1;
        if (String(right.id) === motherId) return 1;
        return compareIds(left.id, right.id);
      });
      const codes = new Set(
        items.map((item) => String(item.code || "").trim()).filter(Boolean),
      );
      const prices = new Set();
      for (const item of items) {
        const buy = Number(item.buyPrice ?? item.buy);
        const sell = Number(item.sellPrice ?? item.sell);
        prices.add(
          (Number.isFinite(buy) ? buy : "") +
            "|" +
            (Number.isFinite(sell) ? sell : ""),
        );
      }
      const mothers = items.filter(isMother).length;
      const topTwo = selection ? chooseMotherAlternatives(items, config) : [];
      const salesCounts = salesByItem(config.sales);
      const motherScores = new Map(
        topTwo.map((entry) => [String(entry.item.id), entry.score]),
      );
      const closeScores =
        topTwo.length > 1 && topTwo[0].score - topTwo[1].score <= 5;
      const checkMother =
        closeScores || codes.size > 1 || prices.size > 1 || mothers > 1;
      const identities = items
        .map((item) => String(itemIdentity(item)))
        .sort();
      const fingerprint = JSON.stringify(
        items
          .map((item) => [
            item.code,
            item.name,
            item.type,
            item.variant || item.sizeSet || item.size,
            item.buyPrice ?? item.buy,
            item.sellPrice ?? item.sell,
            item.notes,
          ])
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      );
      return {
        key: "items:" + identities.join("|"),
        code: selection?.item.code || "",
        variant: String(
          selection?.item.variant ||
            selection?.item.sizeSet ||
            selection?.item.size ||
            "",
        ),
        entity: "items",
        exact: edges.every((edge) => edge.exact),
        confidence: edges.reduce(
          (lowest, edge) => Math.min(lowest, edge.score),
          100,
        ) >= 85
          ? "high"
          : edges.reduce(
                (lowest, edge) => Math.min(lowest, edge.score),
                100,
              ) >= 70
            ? "medium"
            : "low",
        score: Math.round(
          edges.reduce((total, edge) => total + edge.score, 0) / edges.length,
        ),
        reasons: [...new Set(edges.flatMap((edge) => edge.reasons))],
        explanation: {
          score: Math.round(
            edges.reduce((total, edge) => total + edge.score, 0) / edges.length,
          ),
          reasons: [...new Set(edges.flatMap((edge) => edge.reasons))],
          motherScore: selection?.score ?? null,
        },
        items: sortedItems.map((item) => ({
          ...item,
          motherScore: motherScores.get(String(item.id)) || 0,
          unitsSold:
            salesCounts.get(String(item.id)) ||
            salesCounts.get(String(item.fbId || "")) ||
            0,
        })),
        motherId,
        motherSelectionStatus: checkMother ? "check_mother" : "auto_selected",
        source: edges.some((edge) => edge.source === "off_stock")
          ? "off_stock"
          : "scan",
        fingerprint,
      };
    }).sort(
      (left, right) => right.score - left.score || left.key.localeCompare(right.key),
    );
  }

  function chooseMotherAlternatives(items, config) {
    const unitsSold = salesByItem(config.sales);
    const eligible = items
      .filter((item) => !["merged", "deleted"].includes(item.status))
      .map((item) => ({
        item,
        sold:
          unitsSold.get(String(item.id)) ||
          unitsSold.get(String(item.fbId || "")) ||
          0,
      }));
    const mostSold = Math.max(0, ...eligible.map((entry) => entry.sold));
    return eligible
      .map(({ item, sold }) => {
        const cleanName =
          typeof item.name === "string" &&
          item.name.trim() === item.name &&
          !/\s{2,}|[<>{}]/.test(item.name);
        return {
          item,
          score: motherScore(item, sold, mostSold, cleanName),
          unitsSold: sold,
        };
      })
      .sort(
        (left, right) =>
          right.score - left.score ||
          right.unitsSold - left.unitsSold ||
          createdTime(left.item) - createdTime(right.item) ||
          compareIds(left.item.id, right.item.id),
      );
  }

  function detectProducts(items, options) {
    const config = options || {};
    const candidatePairs = core.candidates.generateProductCandidates(
      items || [],
      config,
    );
    const results = [];
    for (const candidate of candidatePairs) {
      const left = candidate.items[0];
      const right = candidate.items[1];
      const score = core.scoring.scoreProductPair(left, right, {
        ...config,
        candidateReasons: candidate.reasons,
      });
      if (!score.stored || (score.level === "low" && !config.showLowConfidence))
        continue;
      results.push({
        key: groupKeyForPair(left, right, score.exact),
        exact: score.exact,
        score: score.score,
        reasons: candidate.reasons,
        explanation: score.explanation,
        items: [left, right],
        source:
          left.source === "off-stock-sale" || right.source === "off-stock-sale"
            ? "off_stock"
            : "scan",
      });
    }
    return makeProductGroups(results, config);
  }

  function detectUnlinkedReferences(records, items) {
    const out = [];
    for (const record of records || []) {
      if (!Array.isArray(record.refs) || !record.refs.length) continue;
      const ranked = (items || [])
        .filter(
          (item) =>
            !item.archived &&
            !item._syncDeleted &&
            !["merged", "deleted"].includes(item.status),
        )
        .map((item) => {
          const ref = record.refs.find(
            (entry) => entry.kind === "item" || entry.field === "itemId",
          ) || record.refs[0];
          const itemCode = record.itemCode || "";
          const itemName = record.itemName || record.name || "";
          const aliases = Array.isArray(item.aliases) ? item.aliases : [];
          const normalizedItemCode = core.normalizer.normalizeCode(itemCode);
          const aliasCodeMatch = aliases.some((alias) =>
            core.normalizer.normalizeCode(
              typeof alias === "string" ? "" : alias.code,
            ) === normalizedItemCode,
          );
          const code = itemCode
            ? normalizedItemCode === core.normalizer.normalizeCode(item.code) ||
              aliasCodeMatch
              ? 100
              : 0
            : null;
          const aliasNames = aliases.map((alias) =>
            typeof alias === "string" ? alias : alias.name || "",
          );
          const name = itemName
            ? Math.max(
                core.algorithms.jaroWinkler(itemName, item.name),
                core.algorithms.tokenSimilarity(itemName, item.name),
                ...aliasNames.flatMap((aliasName) => [
                  core.algorithms.jaroWinkler(itemName, aliasName),
                  core.algorithms.tokenSimilarity(itemName, aliasName),
                ]),
              )
            : null;
          const priceValue = Number(record.priceUsed ?? record.price);
          const min = Number(item.sellPriceMin ?? item.sellPrice ?? 0);
          const max = Number(item.sellPrice ?? 0);
          const price =
            Number.isFinite(priceValue) && priceValue >= Math.min(min, max) && priceValue <= Math.max(min, max)
              ? 100
              : Number.isFinite(priceValue)
                ? 0
                : null;
          const saleTime = Date.parse(record.date || record.createdAt || "");
          const itemTime = Date.parse(item.createdAt || "");
          const existed = Number.isFinite(saleTime) && Number.isFinite(itemTime)
            ? itemTime <= saleTime
              ? 100
              : 0
            : null;
          const values = [
            [code, 50],
            [name, 30],
            [price, 15],
            [existed, 5],
          ].filter(([value]) => value != null);
          const total = values.reduce((sum, [, weight]) => sum + weight, 0);
          const score = total
            ? Math.round(values.reduce((sum, [value, weight]) => sum + value * weight, 0) / total)
            : 0;
          return { item, score, evidence: { code, name, price, existed } };
        })
        .filter((entry) => entry.score >= 50)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      if (ranked.length)
        out.push({
          store: record.store,
          id: record.id,
          fbId: record.fbId || "",
          suggestions: ranked,
          highConfidence: ranked.filter((entry) => entry.score >= 85),
        });
    }
    return out;
  }

  function detectCustomers(customers) {
    return core.candidates.generateCustomerCandidates(customers || [])
      .map((candidate) => {
        const [left, right] = candidate.items;
        const phoneA = core.normalizer.normalizePhone(left.phone);
        const phoneB = core.normalizer.normalizePhone(right.phone);
        const emailA = core.normalizer.normalizeEmail(left.email);
        const emailB = core.normalizer.normalizeEmail(right.email);
        const samePhone = phoneA && phoneA === phoneB;
        const sameEmail = emailA && emailA === emailB;
        const name = Math.max(
          core.algorithms.jaroWinkler(left.name || "", right.name || ""),
          core.algorithms.tokenSimilarity(left.name || "", right.name || ""),
        );
        const score = samePhone || sameEmail
          ? 100
          : Math.min(84, Math.round(name * 0.7 + 30));
        if (score < 50) return null;
        return {
          key: "customer:" + [left.fbId || left.id, right.fbId || right.id].sort().join("|"),
          entity: "customers",
          items: [left, right],
          score,
          confidence: core.scoring.levelFor(score),
          exact: !!(samePhone || sameEmail),
          reasons: candidate.reasons,
          explanation: {
            score,
            level: core.scoring.levelFor(score),
            reasons: candidate.reasons,
            same: [
              ...(samePhone ? ["phone"] : []),
              ...(sameEmail ? ["email"] : []),
            ],
            different: samePhone || sameEmail ? [] : ["name"],
          },
        };
      })
      .filter(Boolean);
  }

  core.detector = Object.freeze({
    detectProducts,
    chooseMother,
    detectCustomers,
    detectUnlinkedReferences,
  });
})(typeof self !== "undefined" ? self : window);
