// Scenarios run against the engine with two simulated devices (A and B).
(async () => {
  let failures = 0;
  const check = (name, cond, detail = "") => {
    console.log((cond ? "PASS" : "FAIL") + "  " + name + (detail ? "  — " + detail : ""));
    if (!cond) failures++;
  };
  const dbA = await __openDb("deviceA");
  const dbB = await __openDb("deviceB");
  const hlcByDevice = new Map();
  const use = (d, name, clientId, offsetMs = 0) => {
    if (__device.name) hlcByDevice.set(__device.name, __device.hlc);
    __device.hlc = hlcByDevice.get(name) || { wall: 0, counter: 0 };
    db = d;
    __device.name = name;
    __device.clientId = clientId;
    __device.clockOffsetMs = offsetMs;
  };
  __fs.load(__backup.collections);
  fbDb = {};
  fbReady = true;
  const live = (c) => __backup.collections[c].filter((r) => !r.data._syncDeleted).length;
  const count = async (s) => (await dbAll(s)).length;
  const reads = () => __fs.stats.reads;

  // ── Baseline mode: the original engine on the same data ──
  if (process.env.BASELINE) {
    use(dbA, "A", "device-A");
    for (const attempt of [1, 2]) {
      const r0 = reads();
      try {
        await pullFromFirebase(true);
        console.log(`pull ${attempt}: completed, ${reads() - r0} docs read`);
      } catch (e) {
        console.log(`pull ${attempt}: FAILED after reading ${reads() - r0} docs — ${e.message}`);
      }
    }
    const cursors = (await dbAll("sync_meta")).filter((m) => String(m.key).startsWith("cursor:"));
    console.log(`cursors saved: ${cursors.length}; local sales: ${await count("sales")} of ${live("sales")}`);
    return 0;
  }

  // 1. First sync on an empty device
  use(dbA, "A", "device-A");
  let r0 = reads();
  let t0 = Date.now();
  const first = await pullFromFirebase(true);
  check("1. First pull completes", !!first, `${Date.now() - t0} ms, ${reads() - r0} docs read`);
  // The backup has 8 items whose code+variant duplicate another item (same
  // product entered twice). The app's duplicate repair merges each pair.
  const DUP_ITEMS = 8;
  const expected = (c) => live(c) - (c === "items" ? DUP_ITEMS : 0);
  const mismatches = [];
  for (const c of _SYNCABLE_STORES) {
    const n = await count(c);
    if (n !== expected(c)) mismatches.push(`${c} ${n}/${expected(c)}`);
  }
  check("   Every live cloud record is on the device", !mismatches.length, mismatches.join(", ") || "all 10 collections match (8 duplicate items merged)");
  const dupDeletes = (await dbAll("sync_queue")).filter((q) => q.collection === "items" && q.operation === "delete");
  check("   Each merged duplicate is queued to be marked deleted in the cloud", dupDeletes.length === DUP_ITEMS, `${dupDeletes.length} queued`);
  await processSyncQueue(true);
  const cloudLiveItems = Array.from(__fs.docs("items").values()).filter((d) => !d._syncDeleted).length;
  check("   After upload the cloud agrees with the device", cloudLiveItems === expected("items"), `${cloudLiveItems} live items in cloud`);
  const unresolved = await _readUnresolvedReferences();
  check("   Unresolvable item links are kept and flagged, not fatal", unresolved.length > 0, `${unresolved.length} records flagged`);
  const cursorRows = (await dbAll("sync_meta")).filter((m) => String(m.key).startsWith("cursor2:"));
  check("   Cursors saved for every collection", cursorRows.length === 20, `${cursorRows.length} cursor rows`);

  // 2. The next pull receives only this device's own uploads back; after
  //    that, a pull with nothing new must not re-read the collections.
  r0 = reads();
  const echo = await pullFromFirebase(true);
  check("2. Next pull reads only recent changes", reads() - r0 < 100, `${reads() - r0} docs read instead of 6,013 (${echo.changed} were this device's own uploads coming back)`);
  r0 = reads();
  t0 = Date.now();
  const idle = await pullFromFirebase(true);
  check("   A pull with nothing new changes nothing", idle.changed === 0, `${idle.changed} changed, ${reads() - r0} docs read, ${Date.now() - t0} ms`);

  // 3. A new sale on device B reaches device A, linked to A's own item
  use(dbB, "B", "device-B");
  _legacyPullStateCleared = false;
  await pullFromFirebase(true);
  const bItems = await dbAll("items");
  const item = bItems.find((i) => i.code && i.name);
  const sale = {
    fbId: "sale_test_" + _syncUuid(),
    itemId: item.id,
    itemCode: item.code,
    itemName: item.name,
    qty: 1,
    revenue: 100,
    date: new Date().toISOString(),
    businessDate: "2026-12-17",
  };
  sale.id = await dbAdd("sales", sale);
  await _queueSync("sales", sale);
  const push1 = await processSyncQueue(true);
  check("3. Device B uploads its new sale", push1.processed === 1 && push1.failed === 0, JSON.stringify(push1));
  const cloudSale = __fs.docs("sales").get(sale.fbId);
  check("   Upload carries server time and the item's cloud ID", !!(cloudSale && cloudSale._serverSyncAt instanceof __fs.api.Timestamp && cloudSale.itemFbId === item.fbId), `itemFbId=${cloudSale && cloudSale.itemFbId}`);
  use(dbA, "A", "device-A");
  r0 = reads();
  const third = await pullFromFirebase(true);
  const aSale = (await dbAll("sales")).find((s) => s.fbId === sale.fbId);
  const aItem = (await dbAll("items")).find((i) => i.fbId === item.fbId);
  check("   Device A receives it", !!aSale, `${third.changed} changed, ${reads() - r0} docs read`);
  check("   and links it to A's own copy of the item", !!(aSale && aItem && aSale.itemId === aItem.id && !aSale._unresolvedRefs), `A item id ${aItem && aItem.id}, B item id ${item.id}`);

  // 4. A device with a slow clock is not missed
  use(dbB, "B", "device-B", -2 * 3600 * 1000);
  const bItem = (await dbAll("items")).find((i) => i.fbId === item.fbId);
  bItem.sellPrice = 999;
  await dbPut("items", bItem);
  await _queueSync("items", bItem);
  await processSyncQueue(true);
  use(dbA, "A", "device-A");
  await pullFromFirebase(true);
  const aItemAfter = (await dbAll("items")).find((i) => i.fbId === item.fbId);
  check("4. Edit from a device whose clock is 2 hours behind arrives", aItemAfter && aItemAfter.sellPrice === 999, `price on A: ${aItemAfter && aItemAfter.sellPrice}`);

  // 5. Deleting a sale on B removes it on A (sale tombstones carry no date)
  use(dbB, "B", "device-B");
  const bSale = (await dbAll("sales")).find((s) => s.fbId === sale.fbId);
  await dbDelete("sales", bSale.id);
  await _queueSync("sales", bSale, "delete");
  await processSyncQueue(true);
  const tomb = __fs.docs("sales").get(sale.fbId);
  check("5. Cloud keeps a dateless tombstone", !!(tomb && tomb._syncDeleted && !tomb.date));
  use(dbA, "A", "device-A");
  await pullFromFirebase(true);
  check("   Device A removes the deleted sale", !(await dbAll("sales")).some((s) => s.fbId === sale.fbId));

  // 6. Connecting never renames existing item IDs
  const idsBefore = (await dbAll("items")).map((i) => i.fbId).sort().join("|");
  const queueBefore = (await dbAll("sync_queue")).length;
  await normalizeSyncIds();
  const idsAfter = (await dbAll("items")).map((i) => i.fbId).sort().join("|");
  const queueAfter = (await dbAll("sync_queue")).length;
  check("6. normalizeSyncIds renames nothing and queues nothing", idsBefore === idsAfter && queueBefore === queueAfter, `queued ${queueAfter - queueBefore}`);
  const noCode = { name: "Loose item", qty: 1 };
  const other = { name: "Another loose item", qty: 1 };
  noCode.id = await dbAdd("items", noCode);
  other.id = await dbAdd("items", other);
  await ensureItemFbId(noCode);
  await ensureItemFbId(other);
  check("   Two new items without a code get different IDs", noCode.fbId !== other.fbId, `${noCode.fbId} vs ${other.fbId}`);
  await dbDelete("items", noCode.id);
  await dbDelete("items", other.id);
  for (const q of await dbAll("sync_queue")) await dbDelete("sync_queue", q.id);

  // 7. One rejected record doesn't block the rest of the queue
  use(dbB, "B", "device-B");
  const three = (await dbAll("items")).filter((i) => i.code).slice(1, 4);
  for (const it of three) {
    it.notes = "edited " + Date.now();
    await dbPut("items", it);
    await _queueSync("items", it);
  }
  __fs.rejectWrite.add("items/" + three[1].fbId);
  const push2 = await processSyncQueue(true);
  const left = await dbAll("sync_queue");
  check("7. Other changes upload past a rejected one", push2.processed === 2 && push2.failed === 1, JSON.stringify(push2));
  check("   The rejected one stays queued for retry", left.length === 1 && left[0].recordKey === three[1].fbId);
  __fs.rejectWrite.clear();
  left[0].nextAttemptAt = 0;
  await dbPut("sync_queue", left[0]);
  const push3 = await processSyncQueue(true);
  check("   and uploads once the problem clears", push3.processed === 1 && (await count("sync_queue")) === 0);

  // 8. Records without an HLC are compared by time
  const legacyNewer = { _syncUpdatedAt: "2026-12-01T00:00:00Z", _syncVersion: 50 };
  const hlcOlder = { _hlc: { wall: Date.parse("2026-10-01T00:00:00Z"), counter: 0, clientId: "x" }, _syncVersion: 9000 };
  check("8. A newer record without an HLC beats an older one with an HLC", _compareSyncVersion(legacyNewer, hlcOlder) > 0);

  // 9. One-time backfill of stable item links on the device that created them
  use(dbA, "A", "device-A");
  const aItems = (await dbAll("items")).filter((i) => i.fbId && i.code && i.name);
  const mine = { itemId: aItems[0].id, itemCode: aItems[0].code, itemName: aItems[0].name, fbId: "sale_legacy_mine", _syncClient: "device-A", date: "2026-11-01T10:00:00Z" };
  const theirs = { itemId: aItems[1].id, itemCode: aItems[1].code, fbId: "sale_legacy_theirs", _syncClient: "device-Z", date: "2026-11-01T11:00:00Z" };
  const wrong = { itemId: aItems[2].id, itemCode: "NOT-" + aItems[2].code, fbId: "sale_legacy_wrong", _syncClient: "device-A", date: "2026-11-01T12:00:00Z" };
  for (const s of [mine, theirs, wrong]) s.id = await dbAdd("sales", s);
  const fixed = await _backfillStableForeignIds();
  const q9 = await dbAll("sync_queue");
  check("9. Backfill links this device's own legacy sale", fixed === 1 && q9.some((q) => q.recordKey === "sale_legacy_mine" && q.payload.itemFbId === aItems[0].fbId), `${fixed} fixed`);
  check("   and leaves other devices' records and mismatched codes alone", !q9.some((q) => q.recordKey === "sale_legacy_theirs" || q.recordKey === "sale_legacy_wrong"));
  check("   and runs only once", (await _backfillStableForeignIds()) === 0);
  for (const q of q9) await dbDelete("sync_queue", q.id);
  for (const s of [mine, theirs, wrong]) await dbDelete("sales", s.id);

  // 10. A JSON restore on A reaches B through its normal incremental pull
  await restoreProductionJsonBackup({
    files: [{ text: async () => JSON.stringify(__backup) }],
    value: "x",
  });
  use(dbB, "B", "device-B");
  r0 = reads();
  const afterRestore = await pullFromFirebase(true);
  const bMismatch = [];
  for (const c of _SYNCABLE_STORES) {
    const n = await count(c);
    if (n !== expected(c)) bMismatch.push(`${c} ${n}/${expected(c)}`);
  }
  check("10. Device B picks up a restore done on A", !bMismatch.length, bMismatch.join(", ") || `${afterRestore.changed} changed, ${reads() - r0} docs read`);
  const bItemRestored = (await dbAll("items")).find((i) => i.fbId === item.fbId);
  const backupItem = __backup.collections.items.find((r) => r.id === item.fbId).data;
  check("    including reverting B's newer edit to the backup value", bItemRestored && bItemRestored.sellPrice === backupItem.sellPrice, `price ${bItemRestored && bItemRestored.sellPrice} (backup ${backupItem.sellPrice})`);
  check("    and the sale created after the backup is gone", !(await dbAll("sales")).some((s) => s.fbId === sale.fbId));

  // 11. Full connect on a fresh device, then a realtime update
  const dbC = await __openDb("deviceC");
  use(dbC, "C", "device-C");
  fbReady = false;
  fbDb = null;
  _legacyPullStateCleared = false;
  t0 = Date.now();
  await initFirebase();
  const cItems = await count("items");
  check("11. A fresh device connects and syncs in one go", fbReady && cItems === expected("items") && !_lastSyncError, `fbReady=${fbReady}, ${cItems} items, ${Date.now() - t0} ms, error=${_lastSyncError || "none"}`);
  check("    Listeners are on, filtered by server time", __fs.listeners.length === 10 && __fs.listeners.every((l) => l.q.constraints.some((c) => c.field === "_serverSyncAt")), `${__fs.listeners.length} listeners`);
  check("    Heartbeat and fallback poll are running", !!window._syncHeartbeat && !!window._syncPollTimer);
  use(dbB, "B", "device-B");
  const live1 = (await dbAll("items")).find((i) => i.code);
  live1.sellPrice = 4321;
  await dbPut("items", live1);
  await _queueSync("items", live1);
  await processSyncQueue(true);
  use(dbC, "C", "device-C");
  await __fs.emit("items", live1.fbId);
  const cItem = (await dbAll("items")).find((i) => i.fbId === live1.fbId);
  check("    A realtime update from B is applied on C", cItem && cItem.sellPrice === 4321, `price on C: ${cItem && cItem.sellPrice}`);
  clearInterval(window._syncHeartbeat);
  clearInterval(window._syncPollTimer);

  // 12. Writes landing while a device does its first full read are not lost
  const dbD = await __openDb("deviceD");
  use(dbD, "D", "device-D");
  _legacyPullStateCleared = false;
  let injected = false;
  __fs.hooks.afterQuery = async (name, constraints) => {
    const isFullRead = constraints.some((c) => c.kind === "orderBy" && c.field === "__name__") && !constraints.some((c) => c.kind === "where");
    if (injected || name !== "sales" || !isFullRead) return;
    injected = true;
    // X: ID sorts before this page (already read); written by a device with a
    //    slow clock, so the device-time safety net can't catch it.
    __fs.writeAsOtherDevice("sales", "sale_0000_written_mid_read", {
      fbId: "sale_0000_written_mid_read", qty: 1, revenue: 50, date: "2026-12-17T09:00:00Z",
      _syncUpdatedAt: "2026-01-01T00:00:00.000Z", _syncDeleted: false, _syncClient: "device-slow",
    });
    // Y: written just after X, ID sorts last, so this full read will see it.
    __fs.writeAsOtherDevice("sales", "sale_zzzz_written_after", {
      fbId: "sale_zzzz_written_after", qty: 1, revenue: 60, date: "2026-12-17T09:01:00Z",
      _syncUpdatedAt: "2026-01-01T00:00:00.000Z", _syncDeleted: false, _syncClient: "device-slow",
    });
  };
  await pullFromFirebase(true);
  __fs.hooks.afterQuery = null;
  await pullFromFirebase(true);
  const dSales = await dbAll("sales");
  check("12. A write that lands during a device's first full read is picked up next pull", injected && dSales.some((x) => x.fbId === "sale_0000_written_mid_read") && dSales.some((x) => x.fbId === "sale_zzzz_written_after"));

  // 13. Rules rejecting every upload (e.g. a new field not allowed) must not
  //     archive the whole queue; and archived changes can be retried.
  use(dbB, "B", "device-B");
  for (const q of await dbAll("sync_queue")) await dbDelete("sync_queue", q.id);
  for (const q of await dbAll("sync_dead_letters")) await dbDelete("sync_dead_letters", q.id);
  const five = (await dbAll("items")).filter((i) => i.code).slice(10, 15);
  for (const it of five) {
    it.notes = "rules test " + Date.now();
    await dbPut("items", it);
    await _queueSync("items", it);
  }
  __fs.hooks.rejectAll = true;
  for (let run = 0; run < 12; run++) {
    for (const q of await dbAll("sync_queue")) {
      q.nextAttemptAt = 0;
      await dbPut("sync_queue", q);
    }
    await processSyncQueue(true);
  }
  const archivedCount = (await dbAll("sync_dead_letters")).length;
  check("13. Uploads rejected across the board are kept queued, not archived", archivedCount === 0 && (await count("sync_queue")) === 5, `${archivedCount} archived, ${await count("sync_queue")} still queued after 12 runs`);
  __fs.hooks.rejectAll = false;
  for (const q of await dbAll("sync_queue")) {
    q.nextAttemptAt = 0;
    await dbPut("sync_queue", q);
  }
  const recovered = await processSyncQueue(true);
  check("    and upload once the rules are fixed", recovered.processed === 5 && (await count("sync_queue")) === 0, JSON.stringify(recovered));
  // A single record that keeps failing is still archived after 8 tries...
  const lone = (await dbAll("items")).filter((i) => i.code)[20];
  lone.notes = "bad record";
  await dbPut("items", lone);
  await _queueSync("items", lone);
  const ok = (await dbAll("items")).filter((i) => i.code)[21];
  __fs.rejectWrite.add("items/" + lone.fbId);
  for (let run = 0; run < 9; run++) {
    ok.notes = "fine " + run;
    await dbPut("items", ok);
    await _queueSync("items", ok);
    for (const q of await dbAll("sync_queue")) {
      q.nextAttemptAt = 0;
      await dbPut("sync_queue", q);
    }
    await processSyncQueue(true);
  }
  const dl = await dbAll("sync_dead_letters");
  check("    A single record that keeps failing is still archived", dl.length === 1 && dl[0].recordKey === lone.fbId, `${dl.length} archived`);
  __fs.rejectWrite.clear();
  const requeued = typeof _retryDeadLetters === "function" ? await _retryDeadLetters() : -1;
  const afterRetry = await processSyncQueue(true);
  check("    and archived changes can be sent again", requeued === 1 && afterRetry.processed === 1 && (await count("sync_dead_letters")) === 0, `requeued ${requeued}, ${JSON.stringify(afterRetry)}`);

  for (const t of Object.keys(window).filter((k) => k.startsWith("_retry_"))) clearTimeout(window[t]);
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  return failures;
})();
