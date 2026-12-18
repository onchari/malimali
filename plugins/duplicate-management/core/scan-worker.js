importScripts(
  "normalizer.js",
  "variants.js",
  "algorithms.js",
  "candidates.js",
  "scoring.js",
  "detector.js",
);

let cancelled = false;

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type === "cancel") {
    cancelled = true;
    return;
  }
  if (message.type !== "scan") return;
  cancelled = false;
  const items = Array.isArray(message.items) ? message.items : [];
  for (let offset = 0; offset < items.length; offset += 500) {
    if (cancelled) {
      self.postMessage({ type: "cancelled" });
      return;
    }
    self.postMessage({
      type: "progress",
      done: Math.min(offset + 500, items.length),
      total: items.length,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (cancelled) {
    self.postMessage({ type: "cancelled" });
    return;
  }
  try {
    const products = self.DuplicateManagerCore.detector.detectProducts(
      items,
      message.options || {},
    );
    const customers = self.DuplicateManagerCore.detector.detectCustomers(
      message.customers || [],
    );
    self.postMessage({ type: "complete", products, customers });
  } catch (error) {
    self.postMessage({
      type: "error",
      message: error && error.message ? error.message : String(error),
    });
  }
};
