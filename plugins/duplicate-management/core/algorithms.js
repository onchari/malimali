(function (root) {
  const core = (root.DuplicateManagerCore = root.DuplicateManagerCore || {});
  const normalizer = core.normalizer;

  function editDistance(left, right) {
    const a = String(left || "");
    const b = String(right || "");
    let previous = Array.from({ length: b.length + 1 }, (_v, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
      const current = [i];
      for (let j = 1; j <= b.length; j += 1) {
        current[j] = Math.min(
          current[j - 1] + 1,
          previous[j] + 1,
          previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
      }
      previous = current;
    }
    return previous[b.length];
  }

  function levenshteinSimilarity(left, right) {
    const a = normalizer.normalizeText(left);
    const b = normalizer.normalizeText(right);
    if (!a && !b) return 100;
    if (!a || !b) return 0;
    return Math.round((1 - editDistance(a, b) / Math.max(a.length, b.length)) * 100);
  }

  function jaroWinkler(left, right) {
    const a = normalizer.normalizeText(left).replace(/\s/g, "");
    const b = normalizer.normalizeText(right).replace(/\s/g, "");
    if (a === b) return a ? 100 : 0;
    if (!a || !b) return 0;
    const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
    const aMatches = new Array(a.length).fill(false);
    const bMatches = new Array(b.length).fill(false);
    let matches = 0;
    for (let i = 0; i < a.length; i += 1) {
      for (let j = Math.max(0, i - range); j <= Math.min(b.length - 1, i + range); j += 1) {
        if (bMatches[j] || a[i] !== b[j]) continue;
        aMatches[i] = true;
        bMatches[j] = true;
        matches += 1;
        break;
      }
    }
    if (!matches) return 0;
    let transpositions = 0;
    let index = 0;
    for (let i = 0; i < a.length; i += 1) {
      if (!aMatches[i]) continue;
      while (!bMatches[index]) index += 1;
      if (a[i] !== b[index]) transpositions += 1;
      index += 1;
    }
    const m = matches;
    const jaro =
      (m / a.length + m / b.length + (m - transpositions / 2) / m) / 3;
    let prefix = 0;
    while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix])
      prefix += 1;
    return Math.round((jaro + prefix * 0.1 * (1 - jaro)) * 100);
  }

  function tokenSimilarity(left, right) {
    const a = new Set(normalizer.normalizeText(left).split(" ").filter(Boolean));
    const b = new Set(normalizer.normalizeText(right).split(" ").filter(Boolean));
    if (!a.size && !b.size) return 100;
    if (!a.size || !b.size) return 0;
    let intersection = 0;
    a.forEach((word) => {
      if (b.has(word)) intersection += 1;
    });
    return Math.round((2 * intersection * 100) / (a.size + b.size));
  }

  function tfidfCosine(left, right, corpus) {
    const documents = (corpus || []).map((value) =>
      normalizer.normalizeText(value).split(" ").filter(Boolean),
    );
    const a = normalizer.normalizeText(left).split(" ").filter(Boolean);
    const b = normalizer.normalizeText(right).split(" ").filter(Boolean);
    if (!a.length || !b.length) return 0;
    const df = new Map();
    for (const document of documents.concat([a, b])) {
      for (const word of new Set(document)) df.set(word, (df.get(word) || 0) + 1);
    }
    const n = Math.max(2, documents.length + 2);
    const vector = (tokens) => {
      const counts = new Map();
      tokens.forEach((word) => counts.set(word, (counts.get(word) || 0) + 1));
      const out = new Map();
      for (const [word, count] of counts)
        out.set(word, (1 + Math.log(count)) * Math.log(1 + n / (1 + (df.get(word) || 0))));
      return out;
    };
    const va = vector(a);
    const vb = vector(b);
    let dot = 0;
    let aa = 0;
    let bb = 0;
    va.forEach((value, word) => {
      aa += value * value;
      dot += value * (vb.get(word) || 0);
    });
    vb.forEach((value) => {
      bb += value * value;
    });
    return aa && bb ? Math.round((dot / Math.sqrt(aa * bb)) * 100) : 0;
  }

  function soundex(value) {
    const text = normalizer.normalizeText(value).replace(/[^a-z]/g, "");
    if (!text) return "";
    const codes = {
      b: "1", f: "1", p: "1", v: "1",
      c: "2", g: "2", j: "2", k: "2", q: "2", s: "2", x: "2", z: "2",
      d: "3", t: "3", l: "4", m: "5", n: "5", r: "6",
    };
    const first = text[0].toUpperCase();
    let prior = codes[text[0]] || "";
    let out = first;
    for (const char of text.slice(1)) {
      const code = codes[char] || "";
      if (code && code !== prior) out += code;
      prior = code;
    }
    return (out + "000").slice(0, 4);
  }

  core.algorithms = Object.freeze({
    editDistance,
    levenshteinSimilarity,
    jaroWinkler,
    tokenSimilarity,
    tfidfCosine,
    soundex,
  });
})(typeof self !== "undefined" ? self : window);
