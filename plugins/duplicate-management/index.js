(function (root) {
  const core = root.DuplicateManagerCore;
  const manifest = Object.freeze({
    id: "duplicate-management",
    name: "Duplicate Manager",
    version: "1.2",
    collections: [
      "dup_settings",
      "dup_exceptions",
      "dup_groups",
      "dup_decisions",
      "dup_tasks",
      "dup_audit",
    ],
  });
  const DEFAULT_SETTINGS = Object.freeze({
    batchSize: 500,
    thresholds: { veryHigh: 95, high: 85, medium: 70, low: 50 },
    weights: { code: 35, name: 30, price: 15, variant: 10, type: 5, notes: 5 },
    genericNames: ["shoes", "the", "new", "product"],
    abbreviations: { watts: "watt", tiers: "tier" },
    synonyms: [],
    colours: root.DuplicateManagerCore.variants.defaultColours,
    showLowConfidence: false,
    incrementalMinutes: 30,
  });
  let host = null;
  let active = false;
  let lastScanAt = 0;
  let scanTimer = null;
  let initialScanTimer = null;
  let incrementalTimer = null;
  let changedIds = new Set();
  const fingerprints = new Map();

  function requireHost() {
    if (!host) throw new Error("Duplicate Manager has not been initialized.");
    return host;
  }

  async function persistScan(results, source) {
    const api = requireHost();
    const now = new Date().toISOString();
    for (const group of results) {
      const existing = await api.dbGet("dup_groups", group.key);
      const unchanged = existing && existing.fingerprint === group.fingerprint;
      const record = {
        ...(existing || {}),
        ...group,
        id: group.key,
        status: unchanged && existing.status ? existing.status : "pending",
        source: source || group.source || "scan",
        scannedAt: now,
        updatedAt: now,
      };
      await api.dbPut("dup_groups", record);
    }
    lastScanAt = Date.now();
    const settings = await api.dbGet("dup_settings", "products");
    await api.dbPut("dup_settings", {
      ...(settings || {}),
      id: "products",
      lastScanAt: now,
      updatedAt: now,
    });
    if (api.refreshStatus) await api.refreshStatus();
    return results;
  }

  async function markStaleGroups(entity, activeKeys) {
    const api = requireHost();
    const active = new Set(activeKeys);
    for (const group of await api.dbAll("dup_groups")) {
      const matchesEntity =
        entity === "unlinked"
          ? group.source === "unlinked"
          : group.entity === entity;
      if (!matchesEntity || group.status !== "pending") continue;
      if (active.has(group.key || group.id)) continue;
      await api.dbPut("dup_groups", {
        ...group,
        status: "stale",
        updatedAt: new Date().toISOString(),
      });
    }
  }

  async function scanProducts(options) {
    const api = requireHost();
    if (api.isSyncBusy && (await api.isSyncBusy())) {
      throw new Error("Duplicate scan is waiting for sync to finish.");
    }
    const items = await api.dbAll("items");
    const settings = await api.getSettings("products");
    settings.sales = api.hasStore("sales") ? await api.dbAll("sales") : [];
    const shoeSizes = api.hasStore("shoe_sizes")
      ? await api.dbAll("shoe_sizes")
      : [];
    const enriched = items.map((item) => {
      if (!item.isShoe) return item;
      const sizes = shoeSizes
        .filter((size) => String(size.itemId) === String(item.id))
        .map((size) => size.codeSize || size.size)
        .filter((size) => size != null);
      return { ...item, sizeSet: item.sizeSet || sizes.join(",") };
    });
    const results = root.DuplicateManagerCore.detector.detectProducts(
      enriched,
      settings,
    );
    if (options && options.itemIds) {
      const ids = new Set(options.itemIds.map(String));
      const changed = results.filter((group) =>
        group.items.some((item) => ids.has(String(item.id)) || ids.has(String(item.fbId))),
      );
      const priorAffected = (await api.dbAll("dup_groups")).filter(
        (group) =>
          group.entity === "items" &&
          group.items.some((item) => ids.has(String(item.id)) || ids.has(String(item.fbId))),
      );
      const changedKeys = new Set(changed.map((group) => group.key));
      for (const stale of priorAffected) {
        if (!changedKeys.has(stale.key || stale.id)) {
          await api.dbPut("dup_groups", {
            ...stale,
            status: "stale",
            updatedAt: new Date().toISOString(),
          });
        }
      }
      return persistScan(changed, options.source || "targeted");
    }
    return persistScan(results, options && options.source);
  }

  async function scanUnlinked() {
    const api = requireHost();
    const [items, references] = await Promise.all([
      api.dbAll("items"),
      api.readUnresolvedReferences(),
    ]);
    for (const reference of references) {
      if (!api.hasStore(reference.store)) continue;
      const record = await api.dbGet(reference.store, reference.id);
      if (record) Object.assign(reference, record);
    }
    const results = root.DuplicateManagerCore.detector.detectUnlinkedReferences(
      references,
      items,
    );
    const activeKeys = results.map(
      (group) => "unlinked:" + group.store + ":" + String(group.fbId || group.id),
    );
    await markStaleGroups("unlinked", activeKeys);
    const now = new Date().toISOString();
    for (const group of results) {
      const id = "unlinked:" + group.store + ":" + String(group.fbId || group.id);
      const fingerprint = JSON.stringify(
        group.suggestions.map((entry) => [
          entry.item.fbId || entry.item.id,
          entry.score,
        ]),
      );
      const existing = await api.dbGet("dup_groups", id);
      await api.dbPut("dup_groups", {
        ...(existing || {}),
        ...group,
        id,
        key: id,
        referenceId: group.id,
        entity: group.store,
        fingerprint,
        status:
          existing && existing.fingerprint === fingerprint
            ? existing.status
            : "pending",
        source: "unlinked",
        scannedAt: now,
        updatedAt: now,
      });
    }
    return results;
  }

  async function fullScan(options) {
    const api = requireHost();
    if (api.isSyncBusy && (await api.isSyncBusy()))
      throw new Error("Duplicate scan is waiting for sync to finish.");
    const settings = await api.getSettings("products");
    const [items, customers, shoeSizes, sales] = await Promise.all([
      api.dbAll("items"),
      api.hasStore("customers") ? api.dbAll("customers") : [],
      api.hasStore("shoe_sizes") ? api.dbAll("shoe_sizes") : [],
      api.hasStore("sales") ? api.dbAll("sales") : [],
    ]);
    settings.sales = sales;
    const enrichedItems = items.map((item) => {
      if (!item.isShoe) return item;
      const sizes = shoeSizes
        .filter((size) => String(size.itemId) === String(item.id))
        .map((size) => size.codeSize || size.size)
        .filter((size) => size != null);
      return { ...item, sizeSet: item.sizeSet || sizes.join(",") };
    });
    const batchSize = Math.max(100, Number(settings.batchSize) || 500);
    const scanResult = await new Promise((resolve, reject) => {
      const worker = typeof Worker === "function"
        ? new Worker(new URL("plugins/duplicate-management/core/scan-worker.js", location.href))
        : null;
      if (!worker) {
        (async () => {
          for (let offset = 0; offset < enrichedItems.length; offset += batchSize) {
            if (options && options.signal && options.signal.aborted) {
              const error = new Error("Duplicate scan cancelled.");
              error.name = "AbortError";
              reject(error);
              return;
            }
            if (api.isSyncBusy && (await api.isSyncBusy())) {
              reject(new Error("Duplicate scan paused because sync started."));
              return;
            }
            if (options && options.onProgress)
              options.onProgress(Math.min(offset + batchSize, enrichedItems.length), enrichedItems.length);
            await new Promise((yieldToUi) => setTimeout(yieldToUi, 0));
          }
          resolve({
            products: root.DuplicateManagerCore.detector.detectProducts(enrichedItems, settings),
            customers: root.DuplicateManagerCore.detector.detectCustomers(customers),
          });
        })().catch(reject);
        return;
      }
      worker.onmessage = (event) => {
        const message = event.data || {};
        if (message.type === "progress") {
          if (options && options.onProgress)
            options.onProgress(message.done, message.total);
        } else if (message.type === "complete") {
          worker.terminate();
          resolve(message);
        } else if (message.type === "cancelled") {
          worker.terminate();
          const error = new Error("Duplicate scan cancelled.");
          error.name = "AbortError";
          reject(error);
        } else if (message.type === "error") {
          worker.terminate();
          reject(new Error(message.message || "Duplicate scan failed."));
        }
      };
      worker.onerror = (error) => {
        worker.terminate();
        reject(new Error(error.message || "Duplicate scan worker failed."));
      };
      if (options && options.signal) {
        options.signal.addEventListener(
          "abort",
          () => worker.postMessage({ type: "cancel" }),
          { once: true },
        );
      }
      worker.postMessage({ type: "scan", items: enrichedItems, customers, options: settings });
    });
    if (options && options.signal && options.signal.aborted) {
      const error = new Error("Duplicate scan cancelled.");
      error.name = "AbortError";
      throw error;
    }
    await markStaleGroups(
      "items",
      scanResult.products.map((group) => group.key),
    );
    await markStaleGroups(
      "customers",
      scanResult.customers.map((group) => group.key),
    );
    const products = await persistScan(
      scanResult.products,
      options && options.source || "manual",
    );
    const customerGroups = await persistScan(
      scanResult.customers,
      options && options.source || "manual",
    );
    const unlinked = await scanUnlinked();
    return {
      products,
      customers: customerGroups,
      unlinked,
      scanned: items.length + customers.length,
      lastScanAt,
    };
  }

  async function getSyncReport() {
    const api = requireHost();
    const groups = await api.dbAll("dup_groups");
    const tasks = await api.dbAll("dup_tasks");
    const pending = groups.filter((group) => group.status === "pending");
    return {
      pending: pending.length,
      veryHigh: pending.filter((group) => group.confidence === "very_high").length,
      unlinked: groups.filter(
        (group) => group.source === "unlinked" && group.status === "pending",
      ).length,
      tasks: tasks.filter((task) => ["pending", "in_progress"].includes(task.status)).length,
      lastScanAt:
        lastScanAt ||
        Date.parse((await api.getSettings("products")).lastScanAt || "") ||
        0,
    };
  }

  async function onItemSaved(item) {
    if (!active || !item) return [];
    return scanProducts({ itemIds: [item.id, item.fbId].filter(Boolean), source: "form" });
  }

  async function checkItem(draft) {
    if (!active || !draft) return [];
    const api = requireHost();
    const items = await api.dbAll("items");
    const candidateId =
      draft.id == null ? "draft:" + api.createId() : String(draft.id);
    const candidate = { ...draft, id: candidateId };
    const candidates = items.filter(
      (item) => String(item.id) !== String(draft.id) && !item.archived,
    );
    const groups = root.DuplicateManagerCore.detector.detectProducts(
      [...candidates, candidate],
      await api.getSettings("products"),
    );
    return groups
      .filter((group) =>
        group.items.some((item) => String(item.id) === candidateId),
      )
      .map((group) => ({ ...group, candidateId }));
  }

  async function saveSettings(entity, patch) {
    const api = requireHost();
    if (api.can && !(await api.can("settings")))
      throw new Error("You do not have permission to change duplicate settings.");
    if (!["products", "customers", "unlinked"].includes(entity))
      throw new Error("Unknown Duplicate Manager settings section.");
    if (!patch || typeof patch !== "object" || Array.isArray(patch))
      throw new Error("Duplicate settings must be an object.");
    const existing = await api.dbGet("dup_settings", entity);
    const next = {
      ...(existing || {}),
      ...patch,
      thresholds: {
        ...DEFAULT_SETTINGS.thresholds,
        ...(existing?.thresholds || {}),
        ...(patch.thresholds || {}),
      },
      weights: {
        ...DEFAULT_SETTINGS.weights,
        ...(existing?.weights || {}),
        ...(patch.weights || {}),
      },
    };
    const batchSize = Number(
      next.batchSize == null ? DEFAULT_SETTINGS.batchSize : next.batchSize,
    );
    const incrementalMinutes = Number(
      next.incrementalMinutes == null
        ? DEFAULT_SETTINGS.incrementalMinutes
        : next.incrementalMinutes,
    );
    if (!Number.isInteger(batchSize) || batchSize < 100 || batchSize > 5000)
      throw new Error("Scan batch size must be between 100 and 5,000.");
    if (
      !Number.isInteger(incrementalMinutes) ||
      incrementalMinutes < 5 ||
      incrementalMinutes > 240
    )
      throw new Error("Incremental scan interval must be 5–240 minutes.");
    if (next.weights) {
      const weights = Object.values(next.weights).map(Number);
      if (
        weights.some((weight) => !Number.isFinite(weight) || weight < 0) ||
        weights.reduce((sum, weight) => sum + weight, 0) !== 100
      )
        throw new Error("Duplicate match weights must be non-negative and total 100.");
    }
    if (next.thresholds) {
      const levels = ["low", "medium", "high", "veryHigh"].map((key) =>
        Number(next.thresholds[key]),
      );
      if (
        levels.some((level) => !Number.isFinite(level) || level < 0 || level > 100) ||
        levels.some((level, index) => index > 0 && level <= levels[index - 1])
      )
        throw new Error("Confidence thresholds must increase from 0 to 100.");
    }
    if (next.genericNames && !Array.isArray(next.genericNames))
      throw new Error("Generic names must be an array of words.");
    if (
      next.synonyms != null &&
      (!Array.isArray(next.synonyms) ||
        next.synonyms.some(
          (pair) =>
            !Array.isArray(pair) ||
            pair.length !== 2 ||
            pair.some((word) => typeof word !== "string" || !word.trim()) ||
            pair[0].trim().toLowerCase() === pair[1].trim().toLowerCase(),
        ))
    )
      throw new Error("Synonyms must be pairs of different, non-empty words.");
    const saved = {
      ...next,
      id: entity,
      batchSize,
      incrementalMinutes,
      updatedAt: new Date().toISOString(),
      updatedBy: api.currentUser ? api.currentUser() : "system",
    };
    await api.dbPut("dup_settings", saved);
    if (active) {
      clearTimeout(incrementalTimer);
      incrementalTimer = setTimeout(
        incrementalScan,
        incrementalMinutes * 60 * 1000,
      );
      await fullScan({ source: "settings" });
    }
    if (api.refreshStatus) await api.refreshStatus();
    return this.getSettings(entity);
  }

  function copyRecord(record) {
    return JSON.parse(JSON.stringify(record));
  }

  async function recoverJournals() {
    const api = requireHost();
    if (!api.hasStore("dup_journal")) return;
    for (const journal of await api.dbAll("dup_journal")) {
      if (journal.status === "applying") {
        await api.withSyncWritesSuppressed(async () => {
          for (const change of [...(journal.changes || [])].reverse()) {
            if (change.before)
              await api.dbPut(change.store, copyRecord(change.before));
            else if (change.after?.id != null)
              await api.dbDelete(change.store, change.after.id);
          }
        });
        await api.dbPut("dup_journal", {
          ...journal,
          status: "rolled_back",
          recoveredAt: new Date().toISOString(),
        });
      } else if (
        journal.status === "local_applied" ||
        journal.status === "sync_pending"
      ) {
        try {
          const writes =
            journal.syncWrites ||
            (journal.changes || [])
              .filter((change) => change.store !== "dup_audit")
              .map((change) => ({
                store: change.store,
                record: change.before || change.after,
                operation: change.before ? "upsert" : "delete",
              }))
              .filter((write) => write.record);
          for (const write of writes)
            await api.queueSyncUnlocked(
              write.store,
              write.record,
              write.operation || "upsert",
            );
          await api.dbPut("dup_journal", {
            ...journal,
            status: "complete",
            recoveredAt: new Date().toISOString(),
          });
        } catch (error) {
          await api.dbPut("dup_journal", {
            ...journal,
            status: "sync_pending",
            error: error.message || String(error),
            retryCount: Number(journal.retryCount || 0) + 1,
          });
        }
      }
    }
  }

  async function createPreApprovalBackup(api, operationId) {
    if (!api.hasStore("dup_journal"))
      throw new Error("Approval backup storage is unavailable.");
    const snapshot = {};
    for (const store of [
      "items",
      "shoe_sizes",
      "sales",
      "stock_moves",
      "wishlist",
      "purchase_budgets",
      "finances",
      "business_days",
    ]) {
      if (api.hasStore(store)) snapshot[store] = await api.dbAll(store);
    }
    const backup = {
      id: "backup:" + operationId,
      action: "pre_approval_backup",
      operationId,
      status: "complete",
      createdAt: new Date().toISOString(),
      stores: Object.keys(snapshot),
      snapshot,
    };
    await api.dbPut("dup_journal", backup);
    return backup.id;
  }

  async function mergeItems(options) {
    const api = requireHost();
    options = options || {};
    if (api.can && !(await api.can("merge")))
      throw new Error("You do not have permission to merge products.");
    if (typeof api.withSyncLock !== "function")
      throw new Error("The sync lock is unavailable.");
    const requestedIds = [...new Set((options.itemIds || []).map(String))];
    if (requestedIds.length < 2)
      throw new Error("Select at least two products to merge.");
    if (api.ensureItemFbId) {
      const preflightItems = await api.dbAll("items");
      for (const item of preflightItems) {
        if (requestedIds.includes(String(item.id)) && !item.fbId)
          await api.ensureItemFbId(item);
      }
    }
    return api.withSyncLock(async () => {
      if (api.isSyncBusy && (await api.isSyncBusy()))
        throw new Error("Wait for sync to finish before merging products.");
      const ids = requestedIds;
      const allItems = await api.dbAll("items");
      const selected = allItems.filter((item) => ids.includes(String(item.id)));
      if (selected.length !== ids.length)
        throw new Error("One or more selected products no longer exist.");
      if (
        selected.some(
          (item) =>
            item.archived || ["merged", "deleted"].includes(item.status),
        )
      )
        throw new Error("Archived, merged, and deleted products cannot be merged.");
      const master = selected.find(
        (item) => String(item.id) === String(options.preferredItemId),
      );
      if (!master) throw new Error("Choose an existing selected product as master.");
      if (
        selected.some(
          (item) =>
            item.type !== master.type ||
            !!item.isRecord !== !!master.isRecord ||
            !!item.isShoe !== !!master.isShoe ||
            core.variants.compareVariantAttributes(
              core.variants.extractVariantAttributes(master),
              core.variants.extractVariantAttributes(item),
            ).different,
        )
      )
        throw new Error("The selected products have incompatible types or variants.");

      const groupKey =
        options.groupKey ||
        "items:" +
          selected
            .map((item) => String(item.fbId || "local:" + item.id))
            .sort()
            .join("|");
      const priorJournal = (await api.dbAll("dup_journal")).find(
        (entry) => entry.groupKey === groupKey && entry.action === "merge",
      );
      if (priorJournal?.status === "recovery_required")
        throw new Error(
          "A previous merge needs recovery before this group can be changed.",
        );
      if (priorJournal?.status === "complete")
        throw new Error("This duplicate group has already been resolved.");
      const operationId =
        priorJournal?.status === "rolled_back"
          ? priorJournal.id
          : api.createId();
      const shoeSizeRows = api.hasStore("shoe_sizes")
        ? await api.dbAll("shoe_sizes")
        : [];
      const quantities = new Map();
      for (const item of selected) {
        if (item.status === "merged" || item.status === "deleted")
          throw new Error("Merged and deleted products cannot be merged again.");
        if (item.isShoe) {
          let total = 0;
          for (const size of shoeSizeRows.filter(
            (entry) => String(entry.itemId) === String(item.id),
          )) {
            const quantity = api.readableStockQty
              ? Number(await api.readableStockQty(size, size.id))
              : Number(size.qty || 0);
            if (!Number.isFinite(quantity) || quantity < 0)
              throw new Error(
                "Correct negative or invalid shoe-size stock before merging products.",
              );
            total += quantity;
          }
          quantities.set(String(item.id), total);
        } else {
          quantities.set(
            String(item.id),
            api.readableStockQty
              ? Number(await api.readableStockQty(item))
              : Number(item.qty || 0),
          );
        }
      }
      if ([...quantities.values()].some((qty) => !Number.isFinite(qty) || qty < 0))
        throw new Error("Correct negative or invalid stock before merging products.");
      const policy = "add_both";
      const targetQty = master.isRecord
        ? 0
        : [...quantities.values()].reduce((sum, qty) => sum + qty, 0);
      if (!Number.isFinite(targetQty) || targetQty < 0)
        throw new Error("The merged stock quantity is invalid.");
      const selectedIds = new Set(ids);
      const salesBefore = api.hasStore("sales")
        ? await api.dbAll("sales")
        : [];
      const stockBefore = [...quantities.values()].reduce(
        (sum, quantity) => sum + quantity,
        0,
      );
      const changes = [];
      const changeIndexes = new Map();
      const addChange = (store, before, after) => {
        changes.push({
          store,
          before: before ? copyRecord(before) : null,
          after: after ? copyRecord(after) : null,
        });
      };
      const changedRecords = new Map();
      const stageUpdate = (store, before, after) => {
        after._syncMutationId = after._syncMutationId || api.createId();
        const key = store + "|" + String(after.id);
        if (changeIndexes.has(key)) {
          changes[changeIndexes.get(key)].after = copyRecord(after);
        } else {
          changeIndexes.set(key, changes.length);
          addChange(store, before, after);
        }
        changedRecords.set(store + "|" + String(after.id), {
          store,
          record: after,
        });
      };
      const losers = selected.filter((item) => String(item.id) !== String(master.id));
      const winner = {
        ...master,
        updatedAt: new Date().toISOString(),
        updatedBy: api.currentUser ? api.currentUser() : "system",
        qty: targetQty,
        qtyCache: targetQty,
        isMother: true,
        duplicateRole: "mother",
      };
      const aliases = Array.isArray(master.aliases) ? [...master.aliases] : [];
      for (const child of losers) {
        for (const alias of [
          { name: child.name || "", code: child.code || "" },
          ...(Array.isArray(child.aliases) ? child.aliases : []),
        ]) {
          const nextAlias =
            typeof alias === "string" ? { name: alias, code: "" } : alias;
          if (!nextAlias || (!nextAlias.name && !nextAlias.code)) continue;
          const signature =
            core.normalizer.normalizeText(nextAlias.name) +
            "|" +
            core.normalizer.normalizeCode(nextAlias.code);
          const duplicate = aliases.some((existing) => {
            const value =
              typeof existing === "string" ? { name: existing, code: "" } : existing;
            return (
              core.normalizer.normalizeText(value.name) +
                "|" +
                core.normalizer.normalizeCode(value.code) ===
              signature
            );
          });
          if (!duplicate)
            aliases.push({
              name: String(nextAlias.name || ""),
              code: String(nextAlias.code || ""),
              itemId: child.id,
              addedAt: winner.updatedAt,
            });
        }
      }
      winner.aliases = aliases;
      const ownedCodes = new Set(
        [
          master.code,
          ...aliases.map((alias) =>
            typeof alias === "string" ? "" : alias.code,
          ),
        ]
          .map(core.normalizer.normalizeCode)
          .filter(Boolean),
      );
      for (const other of allItems) {
        if (
          selectedIds.has(String(other.id)) ||
          other.archived ||
          ["merged", "deleted"].includes(other.status)
        )
          continue;
        const otherCodes = [
          other.code,
          ...(Array.isArray(other.aliases)
            ? other.aliases.map((alias) =>
                typeof alias === "string" ? "" : alias.code,
              )
            : []),
        ]
          .map(core.normalizer.normalizeCode)
          .filter(Boolean);
        if (otherCodes.some((otherCode) => ownedCodes.has(otherCode)))
          throw new Error(
            "A code or alias is already owned by another active product.",
          );
      }
      if (api.claimResolution)
        await api.claimResolution(groupKey, {
          operationId,
          deviceId: api.deviceId ? api.deviceId() : "",
          user: api.currentUser ? api.currentUser() : "system",
          action: "merge",
          masterFbId: master.fbId || "",
        });
      const stores = [
        ["stock_moves", "itemId"],
        ["wishlist", "stockedItemId"],
      ];
      const originalRows = new Map();
      for (const [store] of stores) {
        if (api.hasStore(store)) originalRows.set(store, await api.dbAll(store));
      }
      if (api.hasStore("shoe_sizes"))
        originalRows.set("shoe_sizes", shoeSizeRows);
      if (api.hasStore("purchase_budgets"))
        originalRows.set("purchase_budgets", await api.dbAll("purchase_budgets"));

      const shoeSizeTargets = new Map();
      const shoeSizeTotals = new Map();
      const normalizeSize = (value) => {
        const numeric = Number(value);
        return Number.isFinite(numeric)
          ? String(numeric)
          : String(value == null ? "" : value).trim().toLowerCase();
      };
      if (master.isShoe) {
        const masterSizes = shoeSizeRows.filter(
          (size) => String(size.itemId) === String(master.id),
        );
        for (const size of masterSizes) {
          const quantity = api.readableStockQty
            ? Number(await api.readableStockQty(size, size.id))
            : Number(size.qty || 0);
          if (!Number.isFinite(quantity) || quantity < 0)
            throw new Error("Correct invalid stock before merging shoe sizes.");
          shoeSizeTargets.set(String(size.id), String(size.id));
          shoeSizeTotals.set(String(size.id), quantity);
        }
        for (const child of losers) {
          const childSizes = shoeSizeRows.filter(
            (size) => String(size.itemId) === String(child.id),
          );
          for (const size of childSizes) {
            const quantity = api.readableStockQty
              ? Number(await api.readableStockQty(size, size.id))
              : Number(size.qty || 0);
            if (!Number.isFinite(quantity) || quantity < 0)
              throw new Error("Correct invalid stock before merging shoe sizes.");
            const key = normalizeSize(size.size);
            const matchingMaster = masterSizes.find(
              (candidate) => normalizeSize(candidate.size) === key,
            );
            if (matchingMaster) {
              const targetId = String(matchingMaster.id);
              shoeSizeTargets.set(String(size.id), targetId);
              shoeSizeTotals.set(
                targetId,
                (shoeSizeTotals.get(targetId) || 0) + quantity,
              );
              const mergedSize = {
                ...size,
                status: "merged",
                mergedIntoId: matchingMaster.id,
                qty: 0,
                qtyCache: 0,
                updatedAt: new Date().toISOString(),
              };
              stageUpdate("shoe_sizes", size, mergedSize);
            } else {
              shoeSizeTargets.set(String(size.id), String(size.id));
              shoeSizeTotals.set(String(size.id), quantity);
              const adoptedSize = {
                ...size,
                itemId: master.id,
                itemCode: master.code,
                codeSize: master.code + "_" + size.size,
                qty: quantity,
                qtyCache: quantity,
                buyPrice: master.buyPrice ?? master.buy ?? size.buyPrice,
                sellPrice: master.sellPrice ?? master.sell ?? size.sellPrice,
                profit:
                  (master.sellPrice ?? master.sell ?? size.sellPrice ?? 0) -
                  (master.buyPrice ?? master.buy ?? size.buyPrice ?? 0),
                updatedAt: new Date().toISOString(),
              };
              stageUpdate("shoe_sizes", size, adoptedSize);
              masterSizes.push(adoptedSize);
            }
          }
        }
        for (const size of masterSizes) {
          const quantity = shoeSizeTotals.get(String(size.id)) || 0;
          if (quantity !== Number(size.qty ?? 0) ||
              quantity !== Number(size.qtyCache ?? size.qty ?? 0)) {
            stageUpdate("shoe_sizes", size, {
              ...size,
              qty: quantity,
              qtyCache: quantity,
              updatedAt: new Date().toISOString(),
            });
          }
        }
        const stockMoves = originalRows.get("stock_moves") || [];
        if (
          stockMoves.some(
            (move) =>
              selectedIds.has(String(move.itemId)) &&
              (move.sizeId == null || move.sizeId === "") &&
              Number(move.delta || 0) !== 0,
          )
        )
          throw new Error(
            "A shoe stock movement has no size. Reconcile it by size before merging.",
          );
      }

      const nextRows = new Map();
      for (const [store, field] of stores) {
        const rows = originalRows.get(store) || [];
        const updated = [];
        for (const row of rows) {
          if (!selectedIds.has(String(row[field])) || String(row[field]) === String(master.id))
            continue;
          const mappedSizeId =
            store === "stock_moves" && master.isShoe && row.sizeId != null
              ? shoeSizeTargets.get(String(row.sizeId))
              : undefined;
          if (store === "stock_moves" && master.isShoe && row.sizeId != null && !mappedSizeId)
            throw new Error(
              "A shoe stock movement references an unknown size. Reconcile it before merging.",
            );
          const next = {
            ...row,
            [field]: master.id,
            ...(store === "stock_moves"
              ? {
                  itemId: String(master.id),
                  ...(mappedSizeId ? { sizeId: mappedSizeId } : {}),
                }
              : {}),
            ...(store === "wishlist"
              ? { stockedItemFbId: master.fbId }
                : { itemFbId: master.fbId }),
          };
          updated.push(next);
          stageUpdate(store, row, next);
        }
        nextRows.set(store, rows.map((row) => updated.find((entry) => entry.id === row.id) || row));
      }
      for (const row of originalRows.get("purchase_budgets") || []) {
        const history = row.purchaseHistory;
        if (!Array.isArray(history)) continue;
        let changed = false;
        const nextHistory = history.map((entry) => {
          if (!selectedIds.has(String(entry.itemId)) || String(entry.itemId) === String(master.id))
            return entry;
          changed = true;
          return { ...entry, itemId: master.id, itemFbId: master.fbId };
        });
        if (changed)
          stageUpdate("purchase_budgets", row, { ...row, purchaseHistory: nextHistory });
      }

      if (api.hasStore("stock_moves")) {
        const moves = nextRows.get("stock_moves") || originalRows.get("stock_moves") || [];
        const recordMove = (move) => {
          move._syncMutationId = move._syncMutationId || api.createId();
          addChange("stock_moves", null, move);
          changedRecords.set("stock_moves|" + String(move.id), {
            store: "stock_moves",
            record: move,
          });
        };
        if (master.isShoe) {
          if (typeof api.createMergeStockMove !== "function")
            throw new Error("Stock movement support is unavailable.");
          const movedBySize = new Map();
          for (const size of shoeSizeRows.filter(
            (entry) => selectedIds.has(String(entry.itemId)) &&
              String(entry.itemId) !== String(master.id),
          )) {
            const targetId = shoeSizeTargets.get(String(size.id));
            const quantity = api.readableStockQty
              ? Number(await api.readableStockQty(size, size.id))
              : Number(size.qty || 0);
            movedBySize.set(
              String(targetId),
              (movedBySize.get(String(targetId)) || 0) + quantity,
            );
          }
          for (const [sizeId, target] of shoeSizeTotals) {
            const currentQty = moves
              .filter(
                (move) =>
                  String(move.itemId) === String(master.id) &&
                  String(move.sizeId) === sizeId,
              )
              .reduce((sum, move) => sum + Number(move.delta || 0), 0);
            const delta = target - currentQty;
            if (delta) {
              recordMove(
                api.createMergeStockMove({
                  itemId: master.id,
                  sizeId,
                  delta,
                  refId: operationId,
                  actor: api.currentUser ? api.currentUser() : "system",
                }),
              );
            }
            const quantityTransferred = movedBySize.get(sizeId) || 0;
            if (quantityTransferred) {
              const transfer = api.createMergeStockMove({
                itemId: master.id,
                sizeId,
                delta: 0,
                quantityTransferred,
                refId: operationId,
                actor: api.currentUser ? api.currentUser() : "system",
              });
              transfer.id = api.createId();
              transfer.fbId = String(transfer.id);
              transfer.quantityTransferred = quantityTransferred;
              transfer.reason = "merge";
              transfer.source = "duplicate-manager";
              recordMove(transfer);
            }
          }
        } else {
          const currentQty = moves
            .filter(
              (move) =>
                String(move.itemId) === String(master.id) &&
                (move.sizeId == null || move.sizeId === ""),
            )
            .reduce((sum, move) => sum + Number(move.delta || 0), 0);
          const delta = targetQty - currentQty;
          if (delta) {
            if (typeof api.createMergeStockMove !== "function")
              throw new Error("Stock movement support is unavailable.");
            recordMove(
              api.createMergeStockMove({
                itemId: master.id,
                delta,
                refId: operationId,
                actor: api.currentUser ? api.currentUser() : "system",
              }),
            );
          }
          const stockMoved = losers.reduce(
            (sum, item) => sum + quantities.get(String(item.id)),
            0,
          );
          if (stockMoved > 0) {
            if (typeof api.createMergeStockMove !== "function")
              throw new Error("Stock movement support is unavailable.");
            const move = api.createMergeStockMove({
              itemId: master.id,
              delta: 0,
              quantityTransferred: stockMoved,
              refId: operationId,
              actor: api.currentUser ? api.currentUser() : "system",
            });
            move.id = api.createId();
            move.fbId = String(move.id);
            move.quantityTransferred = stockMoved;
            move.reason = "merge";
            move.source = "duplicate-manager";
            recordMove(move);
          }
        }
      }
      stageUpdate("items", master, winner);
      for (const loser of losers) {
        const merged = {
          ...loser,
          status: "merged",
          mergedInto: master.fbId || String(master.id),
          mergedIntoId: master.id,
          mergedAt: winner.updatedAt,
          mergedBy: winner.updatedBy,
          qty: 0,
          qtyCache: 0,
          aliases: [],
          updatedAt: winner.updatedAt,
          updatedBy: winner.updatedBy,
        };
        stageUpdate("items", loser, merged);
      }
      for (const descendant of allItems) {
        if (
          selectedIds.has(String(descendant.id)) ||
          !["merged"].includes(descendant.status)
        )
          continue;
        const pointsToSelected =
          String(descendant.mergedIntoId || "") !== "" &&
          losers.some(
            (loser) =>
              String(descendant.mergedIntoId) === String(loser.id),
          );
        if (!pointsToSelected) continue;
        stageUpdate("items", descendant, {
          ...descendant,
          mergedInto: master.fbId || String(master.id),
          mergedIntoId: master.id,
          updatedAt: winner.updatedAt,
          updatedBy: winner.updatedBy,
        });
      }
      const syncWrites = [...changedRecords.values()].map(({ store, record }) => ({
        store,
        record: { ...record, _syncMutationId: record._syncMutationId || api.createId() },
        operation: "upsert",
      }));
      const audit = {
        id: operationId,
        _syncMutationId: api.createId(),
        operationId,
        groupKey,
        action: "merge",
        user: api.currentUser ? api.currentUser() : "system",
        masterFbId: master.fbId || "",
        recordIds: ids,
        children: losers.map((item) => ({
          id: item.id,
          fbId: item.fbId || "",
          name: item.name || "",
          code: item.code || "",
        })),
        createdAt: new Date().toISOString(),
        stockChoice: policy,
        stockQty: targetQty,
        stockMoved: stockBefore - quantities.get(String(master.id)),
        aliases: winner.aliases,
        pricesBefore: Object.fromEntries(
          selected.map((item) => [
            String(item.id),
            {
              buyPrice: item.buyPrice ?? item.buy ?? null,
              sellPrice: item.sellPrice ?? item.sell ?? null,
            },
          ]),
        ),
      };
      addChange("dup_audit", null, audit);
      syncWrites.push({
        store: "dup_audit",
        record: audit,
        operation: "upsert",
      });

      const backupId = await createPreApprovalBackup(api, operationId);
      const journal = {
        id: operationId,
        groupKey,
        action: "merge",
        masterId: master.id,
        masterFbId: master.fbId || "",
        status: "applying",
        changes,
        syncWrites,
        backupId,
        createdAt: new Date().toISOString(),
      };
      await api.dbPut("dup_journal", journal);
      try {
        await api.withSyncWritesSuppressed(async () => {
          for (const change of changes) {
            if (change.after)
              await api.dbPut(change.store, copyRecord(change.after));
            else if (change.before)
              await api.dbDelete(change.store, change.before.id);
          }
          const savedItems = await api.dbAll("items");
          const byId = new Map(
            savedItems.map((item) => [String(item.id), item]),
          );
          const savedMaster = byId.get(String(master.id));
          const actualStock = selected.reduce((sum, item) => {
            const current = byId.get(String(item.id));
            if (!current) throw new Error("A merged item disappeared during validation.");
            const quantity = Number(current.qty || 0);
            if (quantity < 0)
              throw new Error("A merged item has negative stock.");
            return sum + quantity;
          }, 0);
          if (!savedMaster || actualStock !== stockBefore)
            throw new Error(
              "Stock integrity check failed; the merge was rolled back.",
            );
          if (master.isShoe && api.hasStore("shoe_sizes")) {
            const savedSizes = await api.dbAll("shoe_sizes");
            const motherSizes = savedSizes.filter(
              (size) => String(size.itemId) === String(master.id),
            );
            const sizeStock = motherSizes.reduce(
              (sum, size) => sum + Number(size.qtyCache ?? size.qty ?? 0),
              0,
            );
            if (sizeStock !== targetQty)
              throw new Error(
                "Shoe-size stock integrity check failed; the merge was rolled back.",
              );
            for (const [sizeId, expected] of shoeSizeTotals) {
              const size = motherSizes.find(
                (entry) => String(entry.id) === String(sizeId),
              );
              if (!size || Number(size.qtyCache ?? size.qty ?? 0) !== expected)
                throw new Error(
                  "Stock by size changed during the merge; the merge was rolled back.",
                );
            }
          }
          if (
            losers.some(
              (item) => byId.get(String(item.id))?.status !== "merged",
            )
          )
            throw new Error(
              "Merged-item status validation failed; the merge was rolled back.",
            );
          if (api.hasStore("sales")) {
            const salesAfter = await api.dbAll("sales");
            const bySaleId = (rows) =>
              rows
                .map((sale) => [String(sale.id), JSON.stringify(sale)])
                .sort((a, b) => a[0].localeCompare(b[0]));
            if (
              JSON.stringify(bySaleId(salesBefore)) !==
              JSON.stringify(bySaleId(salesAfter))
            )
              throw new Error(
                "Sales integrity check failed; the merge was rolled back.",
              );
          }
        });
      } catch (error) {
        try {
          await api.withSyncWritesSuppressed(async () => {
            for (const change of [...changes].reverse()) {
              if (change.before)
                await api.dbPut(change.store, copyRecord(change.before));
              else if (change.after?.id != null)
                await api.dbDelete(change.store, change.after.id);
            }
          });
          await api.dbPut("dup_journal", {
            ...journal,
            status: "rolled_back",
            error: error.message || String(error),
          });
        } catch (rollbackError) {
          await api.dbPut("dup_journal", {
            ...journal,
            status: "recovery_required",
            error: error.message || String(error),
            rollbackError: rollbackError.message || String(rollbackError),
          });
          throw new Error(
            "Merge failed and rollback needs attention. Journal " + operationId,
          );
        }
        throw error;
      }
      await api.dbPut("dup_journal", { ...journal, status: "local_applied" });
      try {
        for (const write of syncWrites)
          await api.queueSyncUnlocked(write.store, write.record, write.operation);
        await api.dbPut("dup_journal", {
          ...journal,
          status: "complete",
          completedAt: new Date().toISOString(),
        });
      } catch (error) {
        await api.dbPut("dup_journal", {
          ...journal,
          status: "sync_pending",
          error: error.message || String(error),
        });
        throw new Error(
          "Merge was applied locally but sync is pending. Journal " + operationId,
        );
      }
      if (api.scheduleSync) api.scheduleSync(50);
      if (api.requestBackgroundSync)
        api.requestBackgroundSync().catch((error) =>
          console.warn("[Duplicate Manager] background sync request failed:", error),
        );
      if (api.refreshStatus) await api.refreshStatus();
      return { operationId, master, mergedIds: losers.map((item) => item.id) };
    });
  }

  async function linkReferences(options) {
    const api = requireHost();
    options = options || {};
    if (api.can && !(await api.can("link")))
      throw new Error("You do not have permission to link records.");
    const group = await api.dbGet("dup_groups", options.groupKey);
    if (!group || group.source !== "unlinked")
      throw new Error("The unlinked-reference suggestion is no longer available.");
    const target = await api.dbGet("items", Number(options.itemId));
    if (!target || target.archived)
      throw new Error("Choose an active product to link.");
    if (!target.fbId && api.ensureItemFbId)
      target.fbId = await api.ensureItemFbId(target);
    if (typeof api.withSyncLock !== "function")
      throw new Error("The sync lock is unavailable.");
    return api.withSyncLock(async () => {
      if (api.isSyncBusy && (await api.isSyncBusy()))
        throw new Error("Wait for sync to finish before linking records.");
      const store = group.store;
      if (!api.hasStore(store))
        throw new Error("The referenced record store is unavailable.");
      const records = await api.dbAll(store);
      const original =
        records.find((record) => String(record.id) === String(group.referenceId)) ||
        records.find((record) => String(record.fbId || "") === String(group.fbId || ""));
      if (!original)
        throw new Error("The unlinked record no longer exists on this device.");
      const next = copyRecord(original);
      const itemRefs = (next._unresolvedRefs || []).filter(
        (reference) => reference.label === "item" || reference.kind === "item",
      );
      if (itemRefs.length) {
        for (const reference of itemRefs) {
          next[reference.field] = target.id;
          next[reference.fbField] = target.fbId;
        }
        const remaining = (next._unresolvedRefs || []).filter(
          (reference) => !itemRefs.includes(reference),
        );
        if (remaining.length) next._unresolvedRefs = remaining;
        else delete next._unresolvedRefs;
      } else if (store === "purchase_budgets" && Array.isArray(next.purchaseHistory)) {
        next.purchaseHistory = next.purchaseHistory.map((purchase) => {
          if (!purchase || purchase._unresolvedItemId === undefined) return purchase;
          const linked = { ...purchase, itemId: target.id, itemFbId: target.fbId };
          delete linked._unresolvedItemId;
          return linked;
        });
      } else {
        throw new Error("This record has no unresolved product reference.");
      }
      next.updatedAt = new Date().toISOString();
      next._syncMutationId = api.createId();
      const operationId = api.createId();
      if (api.claimResolution)
        await api.claimResolution(group.id, {
          operationId,
          deviceId: api.deviceId ? api.deviceId() : "",
          user: api.currentUser ? api.currentUser() : "system",
          action: "link",
          masterFbId: target.fbId || "",
        });
      const updatedGroup = {
        ...group,
        _syncMutationId: api.createId(),
        status: "linked",
        linkedItemFbId: target.fbId || "",
        updatedAt: new Date().toISOString(),
      };
      const audit = {
        id: operationId,
        _syncMutationId: api.createId(),
        operationId,
        groupKey: group.id,
        action: "link",
        user: api.currentUser ? api.currentUser() : "system",
        itemFbId: target.fbId || "",
        recordFbId: original.fbId || "",
        createdAt: new Date().toISOString(),
      };
      const changes = [
        { store, before: copyRecord(original), after: copyRecord(next) },
        { store: "dup_groups", before: copyRecord(group), after: updatedGroup },
        { store: "dup_audit", before: null, after: audit },
      ];
      const syncWrites = [
        { store, record: next, operation: "upsert" },
        { store: "dup_groups", record: updatedGroup, operation: "upsert" },
        { store: "dup_audit", record: audit, operation: "upsert" },
      ];
      const journal = {
        id: operationId,
        groupKey: group.id,
        action: "link",
        status: "applying",
        changes,
        syncWrites,
        createdAt: new Date().toISOString(),
      };
      await api.dbPut("dup_journal", journal);
      try {
        await api.withSyncWritesSuppressed(async () => {
          for (const change of changes)
            await api.dbPut(change.store, copyRecord(change.after));
        });
      } catch (error) {
        await api.withSyncWritesSuppressed(async () => {
          for (const change of [...changes].reverse()) {
            if (change.before)
              await api.dbPut(change.store, copyRecord(change.before));
            else if (change.after?.id != null)
              await api.dbDelete(change.store, change.after.id);
          }
        });
        await api.dbPut("dup_journal", {
          ...journal,
          status: "rolled_back",
          error: error.message || String(error),
        });
        throw error;
      }
      await api.dbPut("dup_journal", { ...journal, status: "local_applied" });
      try {
        for (const write of syncWrites)
          await api.queueSyncUnlocked(write.store, write.record, write.operation);
        await api.dbPut("dup_journal", {
          ...journal,
          status: "complete",
          completedAt: new Date().toISOString(),
        });
      } catch (error) {
        await api.dbPut("dup_journal", {
          ...journal,
          status: "sync_pending",
          error: error.message || String(error),
        });
        throw new Error(
          "The record was linked locally but sync is pending. Journal " + operationId,
        );
      }
      if (api.scheduleSync) api.scheduleSync(50);
      if (api.refreshStatus) await api.refreshStatus();
      return { operationId, record: next, item: target };
    });
  }

  async function recordDecision(review, event) {
    const api = requireHost();
    const { previousRejectedPairs, ...reviewRecord } = review;
    const group = {
      ...reviewRecord,
      id: review.groupKey,
      key: review.groupKey,
      entity: "items",
      source: review.source || "review",
    };
    const decision = {
      ...event,
      operationId: event.operationId || event.id,
      groupKey: review.groupKey,
      deviceId: event.deviceId || (api.deviceId ? api.deviceId() : ""),
      user: event.user || event.actor || "system",
      reason: event.reason || event.details || "",
      records: event.records || event.items || [],
    };
    await api.dbPut("dup_groups", group);
    await api.dbPut("dup_decisions", decision);
    await api.dbPut("dup_audit", decision);
    if (api.queueSync) {
      await api.queueSync("dup_groups", group);
      await api.queueSync("dup_decisions", decision);
      await api.queueSync("dup_audit", decision);
    }

    const pairIds = new Set();
    for (const pair of review.rejectedPairs || []) {
      const id = pair.key + "|" + pair.fingerprint;
      pairIds.add(id);
      const exception = {
        id,
        pairKey: pair.key,
        fingerprint: pair.fingerprint,
        groupKey: review.groupKey,
        status: "active",
        updatedAt: review.updatedAt || new Date().toISOString(),
        updatedBy: review.updatedBy || "system",
      };
      await api.dbPut("dup_exceptions", exception);
      if (api.queueSync) await api.queueSync("dup_exceptions", exception);
    }
    for (const oldPair of review.previousRejectedPairs || []) {
      const id = oldPair.key + "|" + oldPair.fingerprint;
      if (pairIds.has(id)) continue;
      const exception = {
        id,
        pairKey: oldPair.key,
        fingerprint: oldPair.fingerprint,
        groupKey: review.groupKey,
        status: "removed",
        deleted: true,
        updatedAt: review.updatedAt || new Date().toISOString(),
        updatedBy: review.updatedBy || "system",
      };
      await api.dbPut("dup_exceptions", exception);
      if (api.queueSync) await api.queueSync("dup_exceptions", exception);
    }

    for (const task of review.tasks || []) {
      const savedTask = { ...task, groupKey: review.groupKey };
      await api.dbPut("dup_tasks", savedTask);
      if (api.queueSync) await api.queueSync("dup_tasks", savedTask);
    }
    if (api.refreshStatus) await api.refreshStatus();
    return { group, decision };
  }

  async function archiveItems(options) {
    const api = requireHost();
    options = options || {};
    if (api.can && !(await api.can("archive")))
      throw new Error("You do not have permission to archive products.");
    const ids = [...new Set((options.itemIds || []).map(String))];
    if (!ids.length) throw new Error("Select at least one product to archive.");
    return api.withSyncLock(async () => {
      if (api.isSyncBusy && (await api.isSyncBusy()))
        throw new Error("Wait for sync to finish before archiving products.");
      const items = await api.dbAll("items");
      const selected = items.filter((item) => ids.includes(String(item.id)));
      if (selected.length !== ids.length)
        throw new Error("One or more selected products no longer exist.");
      const operationId = api.createId();
      const now = new Date().toISOString();
      const backupId = await createPreApprovalBackup(api, operationId);
      const changes = [];
      for (const item of selected) {
        if (api.ensureItemFbId) await api.ensureItemFbId(item);
        const before = copyRecord(item);
        const after = {
          ...item,
          archived: true,
          archivedAt: now,
          archivedBy: api.currentUser ? api.currentUser() : "system",
          archivedReason: options.reason || "",
          updatedAt: now,
          updatedBy: api.currentUser ? api.currentUser() : "system",
        };
        changes.push({ store: "items", before, after });
        await api.dbPut("items", after);
        if (api.queueSyncUnlocked)
          await api.queueSyncUnlocked("items", after, "upsert");
      }
      const audit = {
        id: operationId,
        operationId,
        action: "archive",
        user: api.currentUser ? api.currentUser() : "system",
        reason: options.reason || "",
        records: selected.map((item) => item.fbId || item.id),
        createdAt: now,
      };
      await api.dbPut("dup_audit", audit);
      if (api.queueSyncUnlocked)
        await api.queueSyncUnlocked("dup_audit", audit, "upsert");
      await api.dbPut("dup_journal", {
        id: operationId,
        action: "archive",
        status: "complete",
        changes,
        backupId,
        createdAt: now,
        completedAt: now,
      });
      if (api.refreshStatus) await api.refreshStatus();
      return { operationId, archivedIds: ids };
    });
  }

  async function restoreItems(options) {
    const api = requireHost();
    options = options || {};
    if (api.can && !(await api.can("archive")))
      throw new Error("You do not have permission to restore products.");
    const ids = [...new Set((options.itemIds || []).map(String))];
    if (!ids.length) throw new Error("Select at least one archived product.");
    return api.withSyncLock(async () => {
      if (api.isSyncBusy && (await api.isSyncBusy()))
        throw new Error("Wait for sync to finish before restoring products.");
      const items = await api.dbAll("items");
      const selected = items.filter((item) => ids.includes(String(item.id)));
      if (selected.length !== ids.length)
        throw new Error("One or more selected products no longer exist.");
      const operationId = api.createId();
      const now = new Date().toISOString();
      const changes = [];
      for (const item of selected) {
        const before = copyRecord(item);
        const after = { ...item, updatedAt: now };
        delete after.archived;
        delete after.archivedAt;
        delete after.archivedBy;
        delete after.archivedReason;
        changes.push({ store: "items", before, after });
        await api.dbPut("items", after);
        if (api.queueSyncUnlocked)
          await api.queueSyncUnlocked("items", after, "upsert");
      }
      const audit = {
        id: operationId,
        operationId,
        action: "restore",
        user: api.currentUser ? api.currentUser() : "system",
        records: selected.map((item) => item.fbId || item.id),
        createdAt: now,
      };
      await api.dbPut("dup_audit", audit);
      if (api.queueSyncUnlocked)
        await api.queueSyncUnlocked("dup_audit", audit, "upsert");
      await api.dbPut("dup_journal", {
        id: operationId,
        action: "restore",
        status: "complete",
        changes,
        createdAt: now,
        completedAt: now,
      });
      if (api.refreshStatus) await api.refreshStatus();
      return { operationId, restoredIds: ids };
    });
  }

  async function stockAction(options) {
    const api = requireHost();
    options = options || {};
    if (api.can && !(await api.can("stock")))
      throw new Error("You do not have permission to change stock.");
    const action = String(options.action || "");
    if (!["move_stock", "write_off", "fix_stock"].includes(action))
      throw new Error("Choose a supported stock action.");
    const reason = String(options.reason || "").trim();
    if (!reason) throw new Error("Enter a reason for the stock change.");
    const sourceId = String(options.sourceItemId || "");
    if (!sourceId) throw new Error("Choose the item whose stock will change.");
    if (typeof api.withSyncLock !== "function")
      throw new Error("The sync lock is unavailable.");
    return api.withSyncLock(async () => {
      if (api.isSyncBusy && (await api.isSyncBusy()))
        throw new Error("Wait for sync to finish before changing stock.");
      const allItems = await api.dbAll("items");
      const source = allItems.find((item) => String(item.id) === sourceId);
      if (!source || source.archived || ["merged", "deleted"].includes(source.status))
        throw new Error("Choose an active item.");
      if (source.isRecord)
        throw new Error("Record-only items do not have tracked stock.");
      const isShoe = !!source.isShoe;
      const sizes = isShoe && api.hasStore("shoe_sizes")
        ? await api.dbAll("shoe_sizes")
        : [];
      const normalizeSize = (value) => {
        const numeric = Number(value);
        return Number.isFinite(numeric)
          ? String(numeric)
          : String(value == null ? "" : value).trim().toLowerCase();
      };
      const findSize = (itemId) => {
        if (!isShoe) return null;
        const wanted = normalizeSize(options.size);
        if (!wanted) throw new Error("Choose a shoe size for this stock action.");
        const size = sizes.find(
          (entry) =>
            String(entry.itemId) === String(itemId) &&
            normalizeSize(entry.size) === wanted &&
            entry.status !== "merged",
        );
        if (!size) throw new Error("The selected shoe size is not available.");
        return size;
      };
      const sourceRecord = isShoe ? findSize(source.id) : source;
      const sourceSizeId = isShoe ? sourceRecord.id : null;
      const readQty = async (record, sizeId) =>
        api.readableStockQty
          ? Number(await api.readableStockQty(record, sizeId))
          : Number(record.qty || 0);
      const sourceQty = await readQty(sourceRecord, sourceSizeId);
      if (!Number.isFinite(sourceQty) || sourceQty < 0)
        throw new Error("Correct negative or invalid stock before continuing.");
      const changes = [];
      const changedRecords = new Map();
      const changeIndexes = new Map();
      const stage = (store, before, after) => {
        const key = store + "|" + String(after.id);
        if (changeIndexes.has(key))
          changes[changeIndexes.get(key)].after = copyRecord(after);
        else {
          changeIndexes.set(key, changes.length);
          changes.push({
            store,
            before: before ? copyRecord(before) : null,
            after: copyRecord(after),
          });
        }
        changedRecords.set(key, { store, record: after });
      };
      const affectedItems = new Map([[String(source.id), source]]);
      const stockDeltas = [];
      let stockBefore = sourceQty;
      let stockAfter = sourceQty;
      if (action === "move_stock") {
        const targetId = String(options.targetItemId || "");
        const target = allItems.find((item) => String(item.id) === targetId);
        if (!target || target.archived || ["merged", "deleted"].includes(target.status))
          throw new Error("Choose an active destination item.");
        if (target.isRecord || !!target.isShoe !== isShoe)
          throw new Error("Source and destination stock types must match.");
        if (String(target.id) === sourceId)
          throw new Error("Choose a different destination item.");
        const requestedQty = Number(options.qty);
        if (!Number.isInteger(requestedQty) || requestedQty <= 0)
          throw new Error("Enter a whole quantity greater than zero.");
        if (requestedQty > sourceQty)
          throw new Error("You cannot move more stock than the item has.");
        const targetRecord = isShoe ? findSize(target.id) : target;
        const targetSizeId = isShoe ? targetRecord.id : null;
        const targetQty = await readQty(targetRecord, targetSizeId);
        if (!Number.isFinite(targetQty) || targetQty < 0)
          throw new Error("Destination stock is invalid.");
        stockBefore += targetQty;
        stockAfter = stockBefore;
        const sourceAfter = {
          ...sourceRecord,
          qty: sourceQty - requestedQty,
          qtyCache: sourceQty - requestedQty,
          updatedAt: new Date().toISOString(),
        };
        const targetAfter = {
          ...targetRecord,
          qty: targetQty + requestedQty,
          qtyCache: targetQty + requestedQty,
          updatedAt: new Date().toISOString(),
        };
        stage(isShoe ? "shoe_sizes" : "items", sourceRecord, sourceAfter);
        stage(isShoe ? "shoe_sizes" : "items", targetRecord, targetAfter);
        affectedItems.set(String(target.id), target);
        stockDeltas.push(
          {
            itemId: source.id,
            sizeId: sourceSizeId,
            delta: -requestedQty,
          },
          {
            itemId: target.id,
            sizeId: targetSizeId,
            delta: requestedQty,
          },
        );
      } else if (action === "write_off") {
        const requestedQty = Number(options.qty);
        if (!Number.isInteger(requestedQty) || requestedQty <= 0)
          throw new Error("Enter a whole quantity greater than zero.");
        if (requestedQty > sourceQty)
          throw new Error("You cannot write off more stock than the item has.");
        const after = {
          ...sourceRecord,
          qty: sourceQty - requestedQty,
          qtyCache: sourceQty - requestedQty,
          updatedAt: new Date().toISOString(),
        };
        stage(isShoe ? "shoe_sizes" : "items", sourceRecord, after);
        stockAfter = sourceQty - requestedQty;
        stockDeltas.push({
          itemId: source.id,
          sizeId: sourceSizeId,
          delta: -requestedQty,
        });
      } else {
        const countedQty = Number(options.quantity);
        if (!Number.isInteger(countedQty) || countedQty < 0)
          throw new Error("Enter a whole counted quantity of zero or more.");
        if (countedQty === sourceQty)
          throw new Error("The counted stock matches the current quantity.");
        const delta = countedQty - sourceQty;
        const after = {
          ...sourceRecord,
          qty: countedQty,
          qtyCache: countedQty,
          updatedAt: new Date().toISOString(),
        };
        stage(isShoe ? "shoe_sizes" : "items", sourceRecord, after);
        stockAfter = countedQty;
        stockDeltas.push({
          itemId: source.id,
          sizeId: sourceSizeId,
          delta,
        });
      }

      if (isShoe) {
        for (const [itemId, item] of affectedItems) {
          const itemSizes = sizes.filter(
            (size) => String(size.itemId) === itemId,
          );
          let total = 0;
          for (const size of itemSizes) {
            const staged = changes.find(
              (change) =>
                change.store === "shoe_sizes" &&
                String(change.after.id) === String(size.id),
            );
            total += staged
              ? Number(staged.after.qty)
              : await readQty(size, size.id);
          }
          stage("items", item, {
            ...item,
            qty: total,
            qtyCache: total,
            updatedAt: new Date().toISOString(),
            updatedBy: api.currentUser ? api.currentUser() : "system",
          });
        }
      }
      if (typeof api.createStockMoveRecord !== "function")
        throw new Error("Stock movement support is unavailable.");
      for (const movement of stockDeltas) {
        const record = api.createStockMoveRecord({
          ...movement,
          reason: action,
          refId: api.createId(),
          actor: api.currentUser ? api.currentUser() : "system",
        });
        stage("stock_moves", null, record);
      }
      const operationId = api.createId();
      const now = new Date().toISOString();
      const audit = {
        id: operationId,
        operationId,
        action,
        user: api.currentUser ? api.currentUser() : "system",
        itemId: source.id,
        targetItemId: options.targetItemId || null,
        size: isShoe ? String(options.size) : null,
        stockBefore,
        stockAfter,
        stockDelta: stockAfter - stockBefore,
        reason,
        createdAt: now,
      };
      stage("dup_audit", null, audit);
      const salesBefore = api.hasStore("sales")
        ? await api.dbAll("sales")
        : [];
      const backupId = await createPreApprovalBackup(api, operationId);
      const journal = {
        id: operationId,
        action,
        status: "applying",
        changes,
        backupId,
        createdAt: now,
      };
      await api.dbPut("dup_journal", journal);
      try {
        await api.withSyncWritesSuppressed(async () => {
          for (const change of changes)
            await api.dbPut(change.store, copyRecord(change.after));
          const salesAfter = api.hasStore("sales")
            ? await api.dbAll("sales")
            : [];
          const signature = (rows) =>
            JSON.stringify(
              rows
                .map((sale) => [String(sale.id), JSON.stringify(sale)])
                .sort((left, right) => left[0].localeCompare(right[0])),
            );
          if (signature(salesBefore) !== signature(salesAfter))
            throw new Error("Sales integrity check failed; the stock action was rolled back.");
          for (const movement of stockDeltas) {
            const record = isShoe
              ? await api.dbGet("shoe_sizes", Number(movement.sizeId))
              : await api.dbGet("items", Number(movement.itemId));
            const quantity = record
              ? await readQty(record, isShoe ? movement.sizeId : null)
              : NaN;
            if (!Number.isFinite(quantity) || quantity < 0)
              throw new Error("Stock integrity check failed; the action was rolled back.");
          }
        });
      } catch (error) {
        try {
          await api.withSyncWritesSuppressed(async () => {
            for (const change of [...changes].reverse()) {
              if (change.before)
                await api.dbPut(change.store, copyRecord(change.before));
              else if (change.after?.id != null)
                await api.dbDelete(change.store, change.after.id);
            }
          });
          await api.dbPut("dup_journal", {
            ...journal,
            status: "rolled_back",
            error: error.message || String(error),
          });
        } catch (rollbackError) {
          await api.dbPut("dup_journal", {
            ...journal,
            status: "recovery_required",
            error: error.message || String(error),
            rollbackError: rollbackError.message || String(rollbackError),
          });
          throw new Error("The stock action failed and rollback needs attention. Journal " + operationId);
        }
        throw error;
      }
      await api.dbPut("dup_journal", { ...journal, status: "local_applied" });
      try {
        for (const { store, record } of changedRecords.values()) {
          const syncRecord = { ...record, _syncMutationId: record._syncMutationId || api.createId() };
          if (api.queueSyncUnlocked) await api.queueSyncUnlocked(store, syncRecord, "upsert");
        }
      } catch (error) {
        await api.dbPut("dup_journal", {
          ...journal,
          status: "sync_pending",
          error: error.message || String(error),
        });
        throw new Error("Stock was changed locally but sync is pending. Journal " + operationId);
      }
      await api.dbPut("dup_journal", {
        ...journal,
        status: "complete",
        completedAt: new Date().toISOString(),
      });
      if (api.scheduleSync) api.scheduleSync(50);
      if (api.refreshStatus) await api.refreshStatus();
      return { operationId, action, stockBefore, stockAfter };
    });
  }

  async function deleteItems(options) {
    const api = requireHost();
    options = options || {};
    if (api.can && !(await api.can("delete")))
      throw new Error("You do not have permission to delete products.");
    const ids = [...new Set((options.itemIds || []).map(String))];
    if (!ids.length) throw new Error("Select at least one product to delete.");
    return api.withSyncLock(async () => {
      if (api.isSyncBusy && (await api.isSyncBusy()))
        throw new Error("Wait for sync to finish before deleting products.");
      const items = await api.dbAll("items");
      const selected = items.filter((item) => ids.includes(String(item.id)));
      if (selected.length !== ids.length)
        throw new Error("One or more selected products no longer exist.");
      const mergedChildren = items.filter(
        (item) =>
          item.status === "merged" &&
          selected.some(
            (mother) =>
              String(item.mergedIntoId || "") === String(mother.id),
          ),
      );
      if (mergedChildren.length)
        throw new Error("Choose a new mother before deleting a mother with merged children.");
      const sizes = api.hasStore("shoe_sizes")
        ? await api.dbAll("shoe_sizes")
        : [];
      const sales = api.hasStore("sales") ? await api.dbAll("sales") : [];
      const recentSales = [];
      for (const item of selected) {
        const quantity = item.isShoe
          ? await Promise.all(
              sizes
                .filter(
                  (size) => String(size.itemId) === String(item.id),
                )
                .map((size) =>
                  api.readableStockQty
                    ? api.readableStockQty(size, size.id)
                    : Number(size.qty || 0),
                ),
            ).then((values) => values.reduce((sum, value) => sum + Number(value), 0))
          : api.readableStockQty
            ? Number(await api.readableStockQty(item))
            : Number(item.qty || 0);
        if (!Number.isFinite(quantity) || quantity < 0)
          throw new Error("Correct negative or invalid stock before deleting products.");
        if (quantity > 0)
          throw new Error(
            (item.name || item.code || "This product") +
              " still has stock. Move or write it off before deleting.",
          );
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
        const itemRecentSales = sales.filter((sale) => {
            const date = Date.parse(sale.date || sale.createdAt || "");
            const matches =
              String(sale.itemId || "") === String(item.id) ||
              (!!item.fbId && String(sale.itemFbId || "") === String(item.fbId));
            const recent =
              Number.isFinite(date) &&
              date >= cutoff &&
              !sale.cancelled &&
              sale.status !== "cancelled";
            return matches && recent;
          });
        recentSales.push(...itemRecentSales);
        if (itemRecentSales.length) {
          if (!options.confirmRecentSales)
            throw new Error(
              "This product was sold in the last 30 days. Confirm the warning before deleting it.",
            );
        }
      }
      const operationId = api.createId();
      const now = new Date().toISOString();
      const backupId = await createPreApprovalBackup(api, operationId);
      const changes = [];
      const syncWrites = [];
      for (const item of selected) {
        const deleted = {
          ...item,
          status: "deleted",
          deleted: true,
          deletedAt: now,
          deletedBy: api.currentUser ? api.currentUser() : "system",
          updatedAt: now,
          updatedBy: api.currentUser ? api.currentUser() : "system",
          qty: 0,
        };
        changes.push({
          store: "items",
          before: copyRecord(item),
          after: copyRecord(deleted),
        });
        syncWrites.push({ store: "items", record: deleted });
      }
      const audit = {
        id: operationId,
        operationId,
        action: "delete",
        user: api.currentUser ? api.currentUser() : "system",
        records: selected.map((item) => item.fbId || item.id),
        stockQty: 0,
        recentSalesCount: recentSales.length,
        createdAt: now,
      };
      changes.push({ store: "dup_audit", before: null, after: copyRecord(audit) });
      syncWrites.push({ store: "dup_audit", record: audit });
      const journal = {
        id: operationId,
        action: "delete",
        status: "applying",
        changes,
        backupId,
        syncWrites,
        createdAt: now,
      };
      await api.dbPut("dup_journal", journal);
      try {
        await api.withSyncWritesSuppressed(async () => {
          const currentItemsBeforeWrite = await api.dbAll("items");
          for (const item of selected) {
            const current = currentItemsBeforeWrite.find(
              (entry) => String(entry.id) === String(item.id),
            );
            if (
              !current ||
              current.updatedAt !== item.updatedAt ||
              current.status === "deleted" ||
              current.archived
            )
              throw new Error(
                "The item changed before deletion; no records were changed.",
              );
            if (item.isShoe) {
              const sizeRows = api.hasStore("shoe_sizes")
                ? await api.dbAll("shoe_sizes")
                : [];
              const quantity = sizeRows
                .filter((size) => String(size.itemId) === String(item.id))
                .reduce((sum, size) => sum + Number(size.qty || 0), 0);
              if (quantity !== 0)
                throw new Error("Stock changed before deletion; no records were changed.");
            } else if (Number(current.qty || 0) !== 0) {
              throw new Error("Stock changed before deletion; no records were changed.");
            }
          }
          for (const change of changes)
            await api.dbPut(change.store, copyRecord(change.after));
          const currentSales = api.hasStore("sales")
            ? await api.dbAll("sales")
            : [];
          const saleSignature = (records) =>
            JSON.stringify(
              records
                .map((sale) => [String(sale.id), JSON.stringify(sale)])
                .sort((left, right) => left[0].localeCompare(right[0])),
            );
          if (saleSignature(sales) !== saleSignature(currentSales))
            throw new Error("Sales integrity check failed; deletion was rolled back.");
          const currentItems = await api.dbAll("items");
          if (
            ids.some(
              (id) =>
                currentItems.find((item) => String(item.id) === id)?.status !==
                "deleted",
            )
          )
            throw new Error("Delete status validation failed; deletion was rolled back.");
        });
      } catch (error) {
        try {
          await api.withSyncWritesSuppressed(async () => {
            for (const change of [...changes].reverse()) {
              if (change.before)
                await api.dbPut(change.store, copyRecord(change.before));
              else if (change.after?.id != null)
                await api.dbDelete(change.store, change.after.id);
            }
          });
          await api.dbPut("dup_journal", {
            ...journal,
            status: "rolled_back",
            error: error.message || String(error),
          });
        } catch (rollbackError) {
          await api.dbPut("dup_journal", {
            ...journal,
            status: "recovery_required",
            error: error.message || String(error),
            rollbackError: rollbackError.message || String(rollbackError),
          });
          throw new Error("Deletion failed and rollback needs attention. Journal " + operationId);
        }
        throw error;
      }
      await api.dbPut("dup_journal", { ...journal, status: "local_applied" });
      try {
        if (api.queueSyncUnlocked)
          for (const write of syncWrites)
            await api.queueSyncUnlocked(write.store, write.record, "upsert");
      } catch (error) {
        await api.dbPut("dup_journal", {
          ...journal,
          status: "sync_pending",
          error: error.message || String(error),
        });
        if (api.refreshStatus) await api.refreshStatus();
        if (api.scheduleSync) api.scheduleSync(50);
        return {
          operationId,
          deletedIds: ids,
          syncPending: true,
          warning:
            "Items were marked deleted locally; cloud sync is pending.",
        };
      }
      await api.dbPut("dup_journal", {
        ...journal,
        status: "complete",
        completedAt: new Date().toISOString(),
      });
      if (api.refreshStatus) await api.refreshStatus();
      return { operationId, deletedIds: ids };
    });
  }

  async function undoOperation(options) {
    const api = requireHost();
    options = options || {};
    if (!api.hasStore("dup_journal"))
      throw new Error("Undo journal is unavailable.");
    const id = String(options.operationId || "");
    if (!id) throw new Error("Operation ID is required.");
    const journal = await api.dbGet("dup_journal", id);
    if (!journal) throw new Error("Operation journal was not found.");
    if (!["merge", "link", "archive", "restore", "delete"].includes(journal.action))
      throw new Error("This operation cannot be undone.");
    const age = Date.now() - Date.parse(journal.completedAt || journal.createdAt || "");
    if (!Number.isFinite(age) || age > 7 * 24 * 60 * 60 * 1000)
      throw new Error("Undo is only available within 7 days.");
    if (journal.status !== "complete")
      throw new Error("The operation is not complete and cannot be undone.");
    return api.withSyncLock(async () => {
      if (api.isSyncBusy && (await api.isSyncBusy()))
        throw new Error("Wait for sync to finish before undoing.");
      if (journal.action === "merge" && api.hasStore("sales")) {
        const mergedAt = Date.parse(journal.createdAt || "");
        const sales = await api.dbAll("sales");
        const motherSold = sales.some((sale) => {
          const itemMatches =
            String(sale.itemId || "") === String(journal.masterId || "") ||
            (!!journal.masterFbId &&
              String(sale.itemFbId || "") === String(journal.masterFbId));
          const saleAt = Date.parse(sale.date || sale.createdAt || "");
          return (
            itemMatches &&
            Number.isFinite(saleAt) &&
            Number.isFinite(mergedAt) &&
            saleAt > mergedAt &&
            !sale.cancelled &&
            sale.status !== "cancelled"
          );
        });
        if (motherSold)
          throw new Error(
            "Undo is blocked because the mother has sales recorded after this merge.",
          );
      }
      await api.withSyncWritesSuppressed(async () => {
        for (const change of [...(journal.changes || [])].reverse()) {
          if (change.before) await api.dbPut(change.store, copyRecord(change.before));
          else if (change.after?.id != null)
            await api.dbDelete(change.store, change.after.id);
          if (api.queueSyncUnlocked) {
            if (change.before)
              await api.queueSyncUnlocked(change.store, copyRecord(change.before), "upsert");
            else if (change.after)
              await api.queueSyncUnlocked(change.store, copyRecord(change.after), "delete");
          }
        }
      });
      await api.dbPut("dup_journal", {
        ...journal,
        status: "undone",
        undoneAt: new Date().toISOString(),
        undoneBy: api.currentUser ? api.currentUser() : "system",
      });
      const audit = {
        id: api.createId(),
        operationId: id,
        action: "undo",
        user: api.currentUser ? api.currentUser() : "system",
        createdAt: new Date().toISOString(),
      };
      await api.dbPut("dup_audit", audit);
      if (api.queueSyncUnlocked)
        await api.queueSyncUnlocked("dup_audit", audit, "upsert");
      if (api.scheduleSync) api.scheduleSync(50);
      if (api.refreshStatus) await api.refreshStatus();
      return { operationId: id, undone: true };
    });
  }

  async function bulkMergeExact(options) {
    const api = requireHost();
    const items = await api.dbAll("items");
    const exact = root.DuplicateManagerCore.detector.detectProducts(items, await api.getSettings("products"))
      .filter((group) => group.exact);
    const eligible = [];
    for (const group of exact) {
      const quantities = await Promise.all(
        group.items.map((item) => api.readableStockQty
          ? api.readableStockQty(item)
          : Number(item.qty || 0)),
      );
      const stockValues = [...new Set(quantities.map((qty) => Number(qty)))];
      if (stockValues.length > 1) continue;
      if (options && options.groupKeys && !options.groupKeys.includes(group.key)) continue;
      const master = group.items
        .slice()
        .sort((a, b) =>
          (b.salesCount || 0) - (a.salesCount || 0) ||
          String(b.code || "").length - String(a.code || "").length ||
          String(a.id).localeCompare(String(b.id)),
        )[0];
      eligible.push({ group, master });
    }
    const results = [];
    for (const entry of eligible) {
      results.push(await mergeItems({
        groupKey: entry.group.key,
        preferredItemId: entry.master.id,
        itemIds: entry.group.items.map((item) => item.id),
        stockChoice: "keep_master",
      }));
    }
    return results;
  }

  async function suggestForOffStock(name, price) {
    if (!active) return [];
    const api = requireHost();
    const items = await api.dbAll("items");
    return root.DuplicateManagerCore.detector.detectUnlinkedReferences([{
      store: "sales",
      id: "draft",
      refs: [{ field: "itemId", kind: "item" }],
      itemName: name,
      priceUsed: price,
    }], items);
  }

  async function checkImport(rows) {
    const api = requireHost();
    const existing = await api.dbAll("items");
    const draftItems = (rows || []).map((row, index) => ({
      id: "import:" + index,
      code: row.code,
      name: row.name,
      variant: row.variant,
      type: row.type,
      sellPrice: row.sellPrice,
      buyPrice: row.buyPrice,
    }));
    return {
      internal: root.DuplicateManagerCore.detector.detectProducts(draftItems, await api.getSettings("products")),
      existing: root.DuplicateManagerCore.detector.detectProducts(
        [...existing, ...draftItems],
        await api.getSettings("products"),
      ),
    };
  }

  async function markAsDuplicate(options) {
    const api = requireHost();
    options = options || {};
    if (api.can && !(await api.can("merge")))
      throw new Error("You do not have permission to mark duplicate products.");
    const ids = [...new Set((options.itemIds || []).map(String))];
    if (ids.length < 2)
      throw new Error("Select at least two products to mark as duplicates.");
    const items = (await api.dbAll("items")).filter(
      (item) =>
        ids.includes(String(item.id)) &&
        !item.archived &&
        !["merged", "deleted"].includes(item.status),
    );
    if (items.length !== ids.length)
      throw new Error("One or more selected products are no longer active.");
    const settings = await api.getSettings("products");
    const sales = api.hasStore("sales") ? await api.dbAll("sales") : [];
    const selection = root.DuplicateManagerCore.detector.chooseMother(
      items,
      { ...settings, sales },
    );
    const identities = items
      .map((item) => String(item.fbId || "local:" + item.id))
      .sort();
    const groupKey = options.groupKey || "manual:" + identities.join("|");
    const group = {
      id: groupKey,
      key: groupKey,
      entity: "items",
      source: "manual",
      status: "pending",
      exact: false,
      score: null,
      confidence: "manual",
      reasons: ["manually_marked"],
      items: items.sort((left, right) =>
        String(left.id) === String(selection?.item.id)
          ? -1
          : String(right.id) === String(selection?.item.id)
            ? 1
            : String(left.id).localeCompare(String(right.id)),
      ),
      motherId: selection ? String(selection.item.id) : "",
      motherSelectionStatus: "check_mother",
      fingerprint: JSON.stringify(
        items.map((item) => [item.id, item.code, item.name]).sort(),
      ),
      createdAt: new Date().toISOString(),
      createdBy: api.currentUser ? api.currentUser() : "system",
    };
    await api.dbPut("dup_groups", group);
    if (api.queueSync) await api.queueSync("dup_groups", group);
    if (api.refreshStatus) await api.refreshStatus();
    return group;
  }

  async function setDuplicateMother(options) {
    const api = requireHost();
    options = options || {};
    const group = await api.dbGet("dup_groups", options.groupKey);
    if (!group || !Array.isArray(group.items))
      throw new Error("The duplicate group is no longer available.");
    const item = group.items.find(
      (entry) => String(entry.id) === String(options.itemId),
    );
    if (!item || ["merged", "deleted"].includes(item.status))
      throw new Error("Choose an active item from this duplicate group.");
    const updated = {
      ...group,
      items: [
        item,
        ...group.items.filter((entry) => String(entry.id) !== String(item.id)),
      ],
      motherId: String(item.id),
      motherSelectionStatus: "user_selected",
      updatedAt: new Date().toISOString(),
      updatedBy: api.currentUser ? api.currentUser() : "system",
    };
    await api.dbPut("dup_groups", updated);
    if (api.queueSync) await api.queueSync("dup_groups", updated);
    return updated;
  }

  async function addGroupNote(options) {
    const api = requireHost();
    options = options || {};
    const note = String(options.note || "").trim();
    if (!note) throw new Error("Enter a note before saving.");
    const group = await api.dbGet("dup_groups", options.groupKey);
    if (!group) throw new Error("The duplicate group is no longer available.");
    const entry = {
      text: note,
      user: api.currentUser ? api.currentUser() : "system",
      createdAt: new Date().toISOString(),
    };
    const updated = {
      ...group,
      notes: [...(Array.isArray(group.notes) ? group.notes : []), entry],
      updatedAt: entry.createdAt,
    };
    await api.dbPut("dup_groups", updated);
    if (api.queueSync) await api.queueSync("dup_groups", updated);
    return updated;
  }

  async function removeAlias(options) {
    const api = requireHost();
    options = options || {};
    const item = await api.dbGet("items", Number(options.itemId));
    if (!item || ["merged", "deleted"].includes(item.status))
      throw new Error("The active mother item was not found.");
    const aliases = Array.isArray(item.aliases) ? item.aliases : [];
    const target = aliases.find((alias) => {
      const value = typeof alias === "string" ? { name: alias } : alias;
      return (
        (options.code &&
          core.normalizer.normalizeCode(value.code) ===
            core.normalizer.normalizeCode(options.code)) ||
        (options.name &&
          core.normalizer.normalizeText(value.name) ===
            core.normalizer.normalizeText(options.name))
      );
    });
    if (!target) throw new Error("The alias is not attached to this mother.");
    const aliasValue = typeof target === "string" ? { name: target } : target;
    const sales = api.hasStore("sales") ? await api.dbAll("sales") : [];
    const affectedSales = sales.filter(
      (sale) =>
        (aliasValue.itemId != null &&
          String(sale.itemId || "") === String(aliasValue.itemId)) ||
        (aliasValue.code &&
          core.normalizer.normalizeCode(sale.itemCode) ===
            core.normalizer.normalizeCode(aliasValue.code)),
    ).length;
    const updated = {
      ...item,
      aliases: aliases.filter((alias) => alias !== target),
      updatedAt: new Date().toISOString(),
      updatedBy: api.currentUser ? api.currentUser() : "system",
    };
    await api.dbPut("items", updated);
    if (api.queueSync) await api.queueSync("items", updated);
    const audit = {
      id: api.createId(),
      action: "remove_alias",
      user: api.currentUser ? api.currentUser() : "system",
      itemId: item.id,
      alias: aliasValue,
      affectedSales,
      createdAt: updated.updatedAt,
    };
    await api.dbPut("dup_audit", audit);
    if (api.queueSync) await api.queueSync("dup_audit", audit);
    return { item: updated, affectedSales };
  }

  function queueAfterSync(event) {
    if (!active || !event || !event.detail || event.detail.type !== "pulled") return;
    const changed = event.detail.changed || {};
    (changed.items || []).forEach((id) => changedIds.add(String(id)));
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(async () => {
      if (!changedIds.size) return;
      const ids = [...changedIds];
      changedIds.clear();
      try {
        await scanProducts({ itemIds: ids, source: "after_sync" });
        await scanUnlinked();
        const api = requireHost();
        if (api.refreshStatus) await api.refreshStatus();
      } catch (error) {
        if (!/waiting for sync|paused because sync/i.test(error.message || ""))
          console.error("[Duplicate Manager] after-sync scan failed:", error);
      }
    }, 10000);
  }

  async function incrementalScan() {
    if (!active) return;
    let intervalMinutes = 30;
    try {
      const api = requireHost();
      if (api.isSyncBusy && (await api.isSyncBusy())) return;
      const settings = await api.getSettings("products");
      intervalMinutes = Math.max(
        5,
        Number(settings.incrementalMinutes) || 30,
      );
      const items = await api.dbAll("items");
      const changed = [];
      for (const item of items) {
        const fingerprint = JSON.stringify([
          item.code,
          item.name,
          item.variant,
          item.type,
          item.sellPrice,
          item.buyPrice,
          item.notes,
        ]);
        if (fingerprints.get(String(item.fbId || item.id)) !== fingerprint) {
          fingerprints.set(String(item.fbId || item.id), fingerprint);
          changed.push(item.id);
        }
      }
      if (changed.length)
        await scanProducts({ itemIds: changed, source: "incremental" });
    } catch (error) {
      console.error("[Duplicate Manager] incremental scan failed:", error);
    } finally {
      if (active)
        incrementalTimer = setTimeout(
          incrementalScan,
          intervalMinutes * 60 * 1000,
        );
    }
  }

  async function initialScan() {
    initialScanTimer = null;
    if (!active) return;
    try {
      const api = requireHost();
      const settings = await api.getSettings("products");
      if (settings.lastScanAt) return;
      if (api.isSyncBusy && (await api.isSyncBusy())) {
        initialScanTimer = setTimeout(initialScan, 10000);
        return;
      }
      await fullScan({ source: "initial" });
    } catch (error) {
      console.error("[Duplicate Manager] initial scan failed:", error);
      if (/waiting for sync|paused because sync/i.test(error.message || ""))
        initialScanTimer = setTimeout(initialScan, 10000);
    }
  }

  const api = {
    manifest,
    register() {
      return manifest;
    },
    async init(config) {
      if (!config || typeof config.dbAll !== "function" || typeof config.dbPut !== "function")
        throw new Error("Duplicate Manager host storage adapters are required.");
      host = config;
      if (host.withSyncLock) await host.withSyncLock(recoverJournals);
      else await recoverJournals();
      return this;
    },
    async open(options) {
      const api = requireHost();
      if (api.can && !(await api.can("view")))
        throw new Error("You do not have permission to view duplicate reviews.");
      if (typeof api.openManager !== "function")
        throw new Error("Duplicate Manager navigation is unavailable.");
      return api.openManager(options || {});
    },
    async getPendingJournals() {
      const api = requireHost();
      if (!api.hasStore("dup_journal")) return [];
      return (await api.dbAll("dup_journal")).filter((journal) =>
        ["local_applied", "sync_pending", "recovery_required"].includes(
          journal.status,
        ),
      );
    },
    async retryPendingJournals() {
      const api = requireHost();
      if (api.withSyncLock) await api.withSyncLock(recoverJournals);
      else await recoverJournals();
      if (api.scheduleSync) api.scheduleSync(50);
      if (!api.hasStore("dup_journal")) return [];
      return (await api.dbAll("dup_journal")).filter((journal) =>
        ["local_applied", "sync_pending", "recovery_required"].includes(
          journal.status,
        ),
      );
    },
    async getSettings(entity) {
      const api = requireHost();
      const existing = (await api.dbGet("dup_settings", entity)) || {};
      return {
        ...DEFAULT_SETTINGS,
        ...existing,
        thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(existing.thresholds || {}) },
        weights: { ...DEFAULT_SETTINGS.weights, ...(existing.weights || {}) },
        abbreviations: {
          ...DEFAULT_SETTINGS.abbreviations,
          ...(existing.abbreviations || {}),
        },
        synonyms: Array.isArray(existing.synonyms)
          ? existing.synonyms
          : DEFAULT_SETTINGS.synonyms,
        colours: existing.colours || DEFAULT_SETTINGS.colours,
      };
    },
    saveSettings,
    activate() {
      if (!host) throw new Error("Duplicate Manager must be initialized before activation.");
      if (active) return;
      active = true;
      root.addEventListener("mm:sync", queueAfterSync);
      initialScanTimer = setTimeout(initialScan, 0);
      incrementalTimer = setTimeout(incrementalScan, 30 * 60 * 1000);
    },
    deactivate() {
      active = false;
      root.removeEventListener("mm:sync", queueAfterSync);
      clearTimeout(scanTimer);
      clearTimeout(initialScanTimer);
      clearTimeout(incrementalTimer);
      scanTimer = null;
      initialScanTimer = null;
      incrementalTimer = null;
      changedIds.clear();
    },
    cleanup() {
      this.deactivate();
      host = null;
    },
    scanProducts,
    scanUnlinked,
    mergeItems,
    linkReferences,
    recordDecision,
    scanCustomers: async () => {
      const api = requireHost();
      if (!api.hasStore("customers")) return [];
      const groups = root.DuplicateManagerCore.detector.detectCustomers(
        await api.dbAll("customers"),
      );
      return persistScan(groups, "manual");
    },
    fullScan,
    checkItem,
    warn: checkItem,
    suggestForOffStock,
    checkImport,
    markAsDuplicate,
    setDuplicateMother,
    addGroupNote,
    removeAlias,
    bulkMergeExact,
    stockAction,
    archiveItems,
    restoreItems,
    deleteItems,
    undoOperation,
    onItemSaved,
    getSyncReport,
    detectProducts: (items, options) =>
      root.DuplicateManagerCore.detector.detectProducts(items, options),
    get active() {
      return active;
    },
  };
  root.DuplicateManager = api;
})(window);
