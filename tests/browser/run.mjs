// npm run test:browser. Opens the real app in Chromium with sample data and does
// what staff do. It runs on localhost, where the app never syncs, and every
// request to another address is refused as well, so the shop's data is never touched.
//
// Set CHROMIUM to the browser's path to use one that is already installed.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "playwright";
import { root } from "../../scripts/app-files.mjs";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = http.createServer(async (request, response) => {
  const requestedPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname).replace(/^\/+/, "");
  const file = path.resolve(root, requestedPath || "index.html");
  try {
    if (!file.startsWith(root + path.sep)) throw new Error("outside the project");
    const content = await readFile(file);
    response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" }).end(content);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const home = "http://127.0.0.1:" + server.address().port + "/";

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const context = await browser.newContext({ viewport: { width: 412, height: 900 } });
const refused = [];
await context.route("**/*", (route) => {
  if (route.request().url().startsWith(home)) return route.continue();
  refused.push(route.request().url());
  return route.abort();
});
const page = await context.newPage();
// SLOW=6 makes the computer as slow as a cheap phone.
if (process.env.SLOW) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: Number(process.env.SLOW) });
const crashes = [];
page.on("pageerror", (error) => crashes.push(error.message));
page.on("dialog", (dialog) => dialog.accept());

const PIN = "482716";
const CLERK_PIN = "591738";
const pause = (time = 400) => new Promise((resolve) => setTimeout(resolve, time));
const isOpen = (id) => page.locator("#" + id).evaluate((element) => element.classList.contains("open"));
const activePage = () => page.locator(".page.active").first().getAttribute("id");
const lines = () => page.locator("#sales-cart-lines .cart-line").count();
const inApp = (work, value) => page.evaluate(work, value);

async function signIn(name, pin) {
  await page.fill("#login-user", name);
  await page.fill("#login-pin", pin);
  await page.click(".login-btn");
  await pause(700);
}

const steps = {
  async "a starting PIN must be replaced before anything opens"() {
    await page.goto(home);
    await page.locator(".login-btn:not([disabled])").waitFor({ timeout: 60000 });
    await signIn("onchari", "1234");
    await page.locator("#pin-sheet.open").waitFor({ timeout: 15000 }).catch(async () => assert.fail("no PIN form: " + (await page.locator("#login-error").innerText())));
    assert.equal(await page.locator("#login-screen").isVisible(), true);
    await page.fill("#pin-new", PIN);
    await page.fill("#pin-again", PIN);
    await page.click("#pin-sheet .quick-sell-submit");
    await page.locator("#login-screen").waitFor({ state: "hidden" });
  },
  async "scrolling over a number field does not change its value"() {
    await page.evaluate(() => {
      const scroller = document.createElement("div");
      scroller.id = "wheel-test-scroller";
      scroller.style.cssText = "position:fixed;top:200px;left:20px;width:180px;height:100px;overflow:auto;z-index:99999;background:white";
      scroller.innerHTML = '<input id="wheel-test-number" type="number" value="12"><div style="height:300px"></div>';
      document.body.append(scroller);
      document.getElementById("wheel-test-number").focus();
    });
    await page.mouse.move(40, 210);
    await page.mouse.wheel(0, 100);
    await pause();
    assert.equal(await page.inputValue("#wheel-test-number"), "12");
    assert.ok(await page.locator("#wheel-test-scroller").evaluate((element) => element.scrollTop > 0));
    await page.locator("#wheel-test-scroller").evaluate((element) => element.remove());
  },
  async "opening stock is confirmed in the stock-count step"() {
    assert.equal(await page.locator("#stock-count-confirmed").count(), 0);
    await page.evaluate(() => {
      import("/js/inventory/stock-questions.js").then(({ askForStockCount }) => {
        window.__stockCountConfirmation = askForStockCount({
          name: "Test item",
          counts: [{ label: "How many are on the shelf now?", qty: 3 }],
          opening: true,
          saving: true,
        });
      });
    });
    await page.locator("#form-sheet.open").waitFor();
    const body = await page.locator("#form-sheet-body").innerText();
    assert.match(await page.locator("#form-sheet-title").innerText(), /Count Test item/);
    assert.match(body, /opening stock/);
    assert.equal(await page.inputValue("#form-quantity-0"), "3");
    assert.match(body, /I physically counted this stock/);
    await page.fill("#form-quantity-0", "4");
    await page.locator("#form-physicallyCounted").check();
    await page.locator("#form-sheet-body button[type=submit]").click();
    assert.deepEqual(
      await page.evaluate(async () => await window.__stockCountConfirmation),
      { quantities: [4], why: null },
    );
    await page.evaluate(async () => {
      const { _overlay } = await import("/js/ui/saving-overlay.js");
      _overlay.hide();
      delete window.__stockCountConfirmation;
    });
    await pause(400);
  },
  async "shoe parent row opens product details"() {
    const itemId = await inApp(async () => {
      const { saveFootwear } = await import("/js/inventory/stock-transactions.js");
      const item = await saveFootwear({
        product: {
          code: "PARENT-SHOE-TEST",
          name: "Parent shoe test",
          type: "Footwear",
          isShoe: true,
          isRecord: false,
          buyPrice: 650,
          sellPrice: 950,
        },
        rows: [
          { size: 38, qty: 2, buy: 650, sell: 950 },
          { size: 40, qty: 4, buy: 650, sell: 950 },
        ],
        source: "owned",
      });
      const { renderList } = await import("/js/inventory/stock-list.js");
      const { showPage } = await import("/js/ui/navigation.js");
      showPage("list");
      await renderList();
      return item.item.id;
    });
    const parentRow = page.locator(
      `tr.stock-table-shoe-group[data-item-id="${itemId}"]`,
    );
    await parentRow.waitFor({ state: "visible" });
    await parentRow.locator(".stock-table-product").click();
    await page.locator("#detail-sheet.active").waitFor();
    assert.equal(await page.locator("#sh-title").innerText(), "Parent shoe test");
    assert.equal(await page.locator("#sh-qty").innerText(), "6 pcs");
    await page.evaluate(() => window.openShoeSizeCard("PARENT-SHOE-TEST", 38));
    await page.locator("#sh-shoe-sizes .sh-detail-size-btn").waitFor();
    assert.equal(await page.locator("#sh-qty").innerText(), "2 pcs");
    assert.equal(
      await page.locator("#sh-shoe-sizes .sh-detail-size-btn").innerText(),
      "38\n2 pcs",
    );
    assert.equal(await page.locator("#shoe-size-action-sheet.open").count(), 0);
    await page.evaluate(() => window.closeSheet());
    await page.locator("#detail-sheet.active").waitFor({ state: "hidden" });
    await parentRow.locator(".stock-table-expand").click();
    const childRow = page.locator(
      `#stock-shoe-group-${itemId} tr[data-shoe-size="40"]`,
    );
    await childRow.waitFor({ state: "visible" });
    await childRow.locator(".stock-table-product").click();
    await page.locator("#detail-sheet.active").waitFor();
    assert.equal(await page.locator("#sh-qty").innerText(), "4 pcs");
    assert.equal(
      await page.locator("#sh-shoe-sizes .sh-detail-size-btn").count(),
      1,
    );
    assert.equal(
      await page.locator("#sh-shoe-sizes .sh-detail-size-btn").innerText(),
      "40\n4 pcs",
    );
    await page.locator("#sh-count-btn").click();
    await page.locator("#stock-details-form").waitFor({ state: "visible" });
    assert.equal(
      await page.locator("#stock-details-quantity").innerText(),
      "4 pcs",
    );
    await page.locator("#sh-count-btn").click();
    await page.evaluate(async () => {
      const { dbAll, dbPut } = await import("/js/db/store.js");
      const size = (await dbAll("shoe_sizes")).find(
        (record) =>
          record.itemCode === "PARENT-SHOE-TEST" &&
          Number(record.size) === 40,
      );
      size.qty = size.qtyCache = 0;
      await dbPut("shoe_sizes", size);
      await window.preloadShoeSizesForRestock("PARENT-SHOE-TEST");
    });
    assert.equal(await page.locator("#sz-40").isDisabled(), true);
    await page.evaluate((id) => window.openShoeSizeRestock(id, 40), itemId);
    await page.locator("#restock-view").waitFor({ state: "visible" });
    assert.equal(await page.locator("#rs-stock").innerText(), "4 pcs");
  },
  async "shoe stock count manages all selected sizes"() {
    await inApp(async () => {
      const { saveFootwear } = await import("/js/inventory/stock-transactions.js");
      const { openSheet } = await import("/js/inventory/item-detail.js");
      const { item } = await saveFootwear({
        product: {
          code: "MULTI-COUNT-SHOE",
          name: "Multi count shoe",
          type: "Footwear",
          isShoe: true,
          isRecord: false,
          buyPrice: 300,
          sellPrice: 500,
        },
        rows: [
          { size: 38, qty: 2, buy: 300, sell: 500 },
          { size: 40, qty: 4, buy: 300, sell: 500 },
        ],
        source: "owned",
      });
      await openSheet(item.id);
      return item.id;
    });
    await page.locator('#sh-shoe-sizes [data-sh-size="38"]').click();
    await page.locator('#sh-shoe-sizes [data-sh-size="40"]').click();
    await page.locator("#sh-count-btn").click();
    await page.locator("#stock-details-form").waitFor({ state: "visible" });
    await page.locator("#stock-action-count").click();
    await page.locator("#form-sheet.open").waitFor();
    assert.equal(await page.inputValue("#form-quantity-0"), "2");
    assert.equal(await page.inputValue("#form-quantity-1"), "4");
    const countForm = await page.locator("#form-sheet-body").innerText();
    assert.match(countForm, /Size 38 count/);
    assert.match(countForm, /Size 40 count/);
    await page.fill("#form-quantity-0", "3");
    await page.fill("#form-quantity-1", "5");
    await page.locator("#form-sheet-body button[type=submit]").click();
    await page.waitForFunction(() =>
      document.getElementById("toast")?.textContent.includes("Stock set: size 38 to 3"),
    );
    assert.equal(
      await page.locator('#sh-shoe-sizes [data-sh-size="38"]').innerText(),
      "38\n3 pcs",
    );
    assert.equal(
      await page.locator('#sh-shoe-sizes [data-sh-size="40"]').innerText(),
      "40\n5 pcs",
    );
    assert.ok(
      (await page.locator('#sh-shoe-sizes [data-sh-size="38"]').getAttribute("class")).includes("selected"),
    );
    assert.ok(
      (await page.locator('#sh-shoe-sizes [data-sh-size="40"]').getAttribute("class")).includes("selected"),
    );
  },
  async "stock actions start and stop tracking from the item"() {
    const itemId = await inApp(async () => {
      const { createItem } = await import("/js/inventory/stock-transactions.js");
      const item = await createItem(
        {
          code: "TRACK-ACTION",
          name: "Track action test",
          type: "General",
          buyPrice: 10,
          sellPrice: 20,
          isRecord: true,
        },
        { qty: 0, source: "owned", unitBuy: 10 },
      );
      const { _savePhotoRecord } = await import("/js/photos/photo-store.js");
      await _savePhotoRecord(
        "item_" + item.id,
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rZsAAAAASUVORK5CYII=",
      );
      await openSheet(item.id);
      return item.id;
    });
    const originalViewport = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
    }));
    await page.setViewportSize({ width: 390, height: 720 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await pause(150);
    const actionBar = await page.locator("#sh-action-row").evaluate((element) => ({
      position: getComputedStyle(element).position,
      bottomGap: innerHeight - element.getBoundingClientRect().bottom,
    }));
    assert.equal(actionBar.position, "sticky");
    assert.ok(actionBar.bottomGap >= -2 && actionBar.bottomGap < 160);
    await page.setViewportSize(originalViewport);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator("#sh-action-row .btn-del").click();
    assert.match(await page.locator(".ask-box").innerText(), /Permanently delete/);
    await page.locator(".ask-box").getByRole("button", { name: "Cancel" }).click();
    await page.locator(".ask-box").waitFor({ state: "detached" });
    assert.equal(await page.locator("#detail-sheet .page-head .btn-edit").count(), 0);
    assert.deepEqual(
      await page.locator("#sh-action-row button").evaluateAll((buttons) =>
        buttons.map((button) => button.innerText.trim()),
      ),
      ["Edit", "Manage stock", "Remove"],
    );
    assert.equal(
      await page.locator("#restock-panel").evaluate((panel) =>
        Boolean(panel.compareDocumentPosition(document.getElementById("sh-action-row")) & Node.DOCUMENT_POSITION_FOLLOWING),
      ),
      true,
    );
    await page.locator("#sh-count-btn").click();
    await page.locator("#stock-details-form").waitFor({ state: "visible" });
    assert.equal(await page.locator("#stock-details-title").count(), 0);
    assert.equal(await page.locator("#stock-details-name").count(), 0);
    assert.equal(await page.locator("#stock-details-code").count(), 0);
    assert.equal(
      await page.locator("#stock-details-form button").getByText("Done").count(),
      0,
    );
    assert.equal(await page.locator("#stock-actions-sheet").count(), 0);
    assert.equal(
      await page.locator("#stock-details-mode-toggle").isChecked(),
      false,
    );
    assert.equal(
      await page.locator("#stock-details-quantity").innerText(),
      "Not tracked",
    );
    await page.locator('label[for="stock-details-mode-toggle"]').click();
    await page.locator("#form-sheet.open").waitFor();
    assert.match(await page.locator("#form-sheet-title").innerText(), /Count Track action test/);
    await page.fill("#form-quantity-0", "6");
    await page.locator("#form-physicallyCounted").check();
    await page.locator("#form-sheet-body button[type=submit]").click();
    await page.locator("#form-sheet.open").waitFor({ state: "hidden" });
    await page.waitForFunction(() =>
      document.getElementById("toast")?.textContent.includes("Stock tracking started"),
    );
    let saved = await inApp(async (id) => {
      const { dbGet } = await import("/js/db/store.js");
      const item = await dbGet("items", id);
      return [item.isRecord, item.qty, item.stockCountConfirmed];
    }, itemId);
    assert.deepEqual(saved, [false, 6, true]);
    assert.equal(
      await page.locator("#stock-details-mode-toggle").isChecked(),
      true,
    );

    await page.locator("#sh-count-btn").click();
    await page.locator("#stock-details-form").waitFor({ state: "visible" });
    assert.equal(
      await page.locator("#stock-details-mode-toggle").isChecked(),
      true,
    );
    assert.equal(
      await page.locator("#stock-details-quantity").innerText(),
      "6 pcs",
    );
    assert.notEqual(
      await page.locator("#stock-details-last-count").innerText(),
      "No count recorded",
    );
    assert.notEqual(
      await page.locator("#stock-details-last-count-by").innerText(),
      "Not recorded",
    );
    assert.equal(await page.locator("#stock-action-restock").isVisible(), true);
    assert.equal(await page.locator("#stock-action-count").isVisible(), true);
    await page.locator("#stock-action-count").click();
    await page.locator("#form-sheet.open").waitFor();
    assert.equal(await page.locator("#form-physicallyCounted").count(), 0);
    assert.equal(await page.locator("#form-why").isVisible(), true);
    await page.locator("#form-sheet-body button").getByText("Cancel").click();
    await page.locator("#form-sheet.open").waitFor({ state: "hidden" });
    await page.locator("#sh-count-btn").click();
    await page.locator("#stock-details-form").waitFor({ state: "visible" });
    await page.locator("#stock-action-count").click();
    await page.locator("#form-sheet.open").waitFor();
    await page.fill("#form-quantity-0", "6");
    await page.locator("#form-why").selectOption("count");
    await page.locator("#form-sheet-body button[type=submit]").click();
    await page.locator("#form-sheet.open").waitFor({ state: "hidden" });
    await page.waitForFunction(() =>
      document.getElementById("toast")?.textContent.includes("Stock set to 6"),
    );
    await page.locator("#sh-count-btn").click();
    await page.locator("#stock-details-form").waitFor({ state: "visible" });
    assert.notEqual(
      await page.locator("#stock-details-last-count").innerText(),
      "No count recorded",
    );
    await page.locator('label[for="stock-details-mode-toggle"]').click();
    await page.locator(".ask-box").getByRole("button", { name: "Yes" }).click();
    await page.locator(".ask-box").waitFor({ state: "detached" });
    await page.waitForFunction(() =>
      document.getElementById("toast")?.textContent.includes("Stock tracking stopped"),
    );
    saved = await inApp(async (id) => {
      const { dbGet } = await import("/js/db/store.js");
      const item = await dbGet("items", id);
      return [item.isRecord, item.qty, item.stockCountConfirmed];
    }, itemId);
    assert.deepEqual(saved, [true, 0, false]);

    await page.locator("#sh-action-row .btn-edit").click();
    await page.locator("#page-add.item-details-edit-mode").waitFor();
    assert.equal(await page.locator("#f-code").isVisible(), true);
    assert.equal(await page.locator("#f-name").isVisible(), true);
    assert.equal(await page.locator("#f-notes").isVisible(), true);
    assert.equal(await page.locator("#add-photo-preview").isVisible(), true);
    assert.equal(await page.locator("#add-photo-remove").isVisible(), true);
    assert.equal(await page.locator("#f-category-field").isVisible(), false);
    assert.equal(await page.locator("#std-pricing-section").isVisible(), false);
    await page.locator("#f-code").fill("TRACK-ACTION-EDITED");
    await page.locator("#f-name").fill("Edited item details");
    await page.locator("#f-notes").fill("Shelf label description");
    await page.locator("#add-photo-remove").click();
    await page.locator("#save-btn").click();
    await page.waitForFunction(() =>
      document.getElementById("toast")?.textContent.includes("Item details updated"),
    );
    const updated = await inApp(async (id) => {
      const { dbGet } = await import("/js/db/store.js");
      const { getItemPhoto } = await import("/js/photos/photo-store.js");
      const item = await dbGet("items", id);
      return {
        code: item.code,
        name: item.name,
        notes: item.notes,
        qty: item.qty,
        buyPrice: item.buyPrice,
        sellPrice: item.sellPrice,
        type: item.type,
        hasPhoto: !!getItemPhoto(id),
      };
    }, itemId);
    assert.deepEqual(updated, {
      code: "TRACK-ACTION-EDITED",
      name: "Edited item details",
      notes: "Shelf label description",
      qty: 0,
      buyPrice: 10,
      sellPrice: 20,
      type: "General",
      hasPhoto: false,
    });
  },
  async "a cash sale takes its stock and prints a receipt"() {
    await inApp(async () => {
      const { createItem } = await import("/js/inventory/stock-transactions.js");
      for (const [code, sellPrice] of [["TEST1", 100], ["TEST2", 250]])
        await createItem(
          { code, name: "Test " + code, type: "General", buyPrice: 60, sellPrice, profit: sellPrice - 60, isRecord: false, createdAt: new Date().toISOString() },
          { qty: 20, source: "owned", unitBuy: 60, label: "Test" },
        );
      showPage("sell");
      showSalesTab("sell");
    });
    await page.fill("#sell-search", "test1");
    await page.press("#sell-search", "Enter");
    await pause(600);
    await inApp(() => openCart());
    assert.equal(await lines(), 1);
    for (const selector of ["#sales-cart-payment", "#sales-cart-split", "#sales-cart-details", "#sales-cart-customer"])
      assert.equal(await page.locator(selector).count(), 0);
    await inApp(() => completeCart());
    await pause(600);
    assert.equal(await isOpen("receipt-sheet"), true);
    const receiptText = await page.locator("#receipt-body").innerText();
    assert.match(receiptText, /\b100\b/);
    assert.doesNotMatch(receiptText, /\bKES\b/);
    const saved = await inApp(async () => {
      const { dbAll } = await import("/js/db/store.js");
      const sale = (await dbAll("sales")).at(-1);
      return [sale.itemCode, sale.revenue, sale.paymentMethod, (await dbAll("items")).find((item) => item.code === "TEST1").qty];
    });
    assert.deepEqual(saved, ["TEST1", 100, "cash", 19]);
  },
  async "Escape closes a sheet and focus goes back"() {
    assert.equal(await page.locator("#receipt-sheet").evaluate((sheet) => (sheet.contains(document.activeElement) ? "inside" : document.activeElement.outerHTML.slice(0, 200))), "inside");
    await page.keyboard.press("Escape");
    await pause();
    assert.equal(await isOpen("receipt-sheet"), false);
  },
  async "header shows sync status and progress"() {
    assert.equal(await page.locator(".global-sync-summary").isVisible(), true);
    await inApp(async () => {
      const { _publishSyncPluginState } = await import("/js/settings/sync-status.js");
      _publishSyncPluginState({
        connection: "connected",
        operation: "uploading",
        progress: { percent: 42, processed: 21, total: 50, stage: "Upload" },
        counts: { pendingUploads: 29, pendingDownloads: 0, failed: 0 },
      });
    });
    await page.locator("#sync-status-progress").waitFor({ state: "visible" });
    assert.equal(await page.locator("#sync-status-title").innerText(), "Syncing");
    assert.equal(await page.locator("#sync-status-percent").innerText(), "42%");
    assert.equal(await page.locator("#sync-status-progress-track").isVisible(), true);

    await page.setViewportSize({ width: 320, height: 900 });
    assert.equal(await page.locator(".header").evaluate((header) => header.scrollWidth <= header.clientWidth), true);
    await page.setViewportSize({ width: 1200, height: 900 });
    assert.equal(await page.locator("#sync-status-detail").isVisible(), true);
    assert.equal(await page.locator("#sync-status-operation").isVisible(), true);
    await page.setViewportSize({ width: 412, height: 900 });
    await inApp(async () => {
      const { _publishSyncPluginState } = await import("/js/settings/sync-status.js");
      _publishSyncPluginState({
        connection: "disabled",
        operation: "idle",
        progress: { percent: undefined, processed: 0, total: 0 },
        counts: { pendingUploads: 0, pendingDownloads: 0, failed: 0 },
      });
    });
  },
  async "history totals omit item count and align figures"() {
    await inApp(() => showPage("history"));
    await page.locator("#hist-period-filter").selectOption("all");
    const totalRow = page.locator(".hist-days-total-row");
    await totalRow.waitFor();
    const cells = totalRow.locator("td");
    assert.equal((await cells.nth(2).innerText()).trim(), "");
    assert.doesNotMatch(await totalRow.innerText(), /\bitems sold\b/i);
    for (const index of [1, 3, 4, 5]) {
      assert.equal(
        await cells.nth(index).evaluate((cell) => getComputedStyle(cell).textAlign),
        "right",
      );
    }
    const daysTable = page.locator(".hist-days-table");
    const daysTableWrap = page.locator(".hist-days-table-wrap");
    for (const width of [320, 412, 575]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await daysTable.locator("thead th").nth(1).isVisible(), false);
      assert.equal(await daysTable.locator("thead th").nth(2).isVisible(), false);
      assert.ok(
        await daysTableWrap.evaluate((element) => element.scrollWidth <= element.clientWidth),
        "sales history should fit without horizontal scrolling at " + width + "px",
      );
    }
    await page.setViewportSize({ width: 1200, height: 900 });
    assert.equal(await daysTable.locator("thead th").nth(1).isVisible(), true);
    assert.equal(await daysTable.locator("thead th").nth(2).isVisible(), true);
    await page.setViewportSize({ width: 412, height: 900 });
  },
  async "New stock uses cash by default without asking for its source"() {
    await inApp(() => {
      showPage("inventory");
      cancelEdit();
      showInventoryTab("add");
    });
    await page.locator("#f-stock-source-field").waitFor({ state: "hidden" });
    assert.equal(
      await inApp(async () => {
        const { readStockSource } = await import("/js/inventory/item-form.js");
        return readStockSource();
      }),
      "cash",
    );
    assert.equal(await page.locator("#pi-stock-source").count(), 0);
  },
  async "Inventory and Sales can choose list or card views independently"() {
    await inApp(() => {
      showPage("inventory");
      showInventoryTab("stock");
    });
    const inventory = page.locator("#inventory-stock-slot [data-stocklist]");
    await inventory.locator('[data-stocklist-view="list"][aria-pressed="true"]').waitFor();
    await inventory.locator('[data-stocklist-view="cards"]').click();
    await inventory.locator(".inventory-stock-table-wrap.is-cards").waitFor();

    await inApp(() => {
      showPage("sell");
      showSalesTab("sell");
    });
    const sales = page.locator("[data-stocklist-sales]");
    await sales.locator('[data-stocklist-view="list"][aria-pressed="true"]').waitFor();
    await sales.locator('[data-stocklist-view="cards"]').click();
    await sales.locator(".pos-grid:not(.is-list)").waitFor();
    await sales.locator('[data-stocklist-view="list"]').click();
    await sales.locator(".pos-grid.is-list").waitFor();

    await inApp(() => {
      showPage("inventory");
      showInventoryTab("stock");
    });
    await inventory.locator('[data-stocklist-view="cards"][aria-pressed="true"]').waitFor();
    await inApp(() => {
      showPage("sell");
      showSalesTab("sell");
    });
    await sales.locator('[data-stocklist-view="list"][aria-pressed="true"]').waitFor();
  },
  async "inventory can bulk count and change category for selected products"() {
    const ids = await inApp(async () => {
      const { createItem } = await import("/js/inventory/stock-transactions.js");
      const { activeItems, setAllItems } = await import("/js/inventory/catalog-state.js");
      const createdAt = new Date().toISOString();
      const first = await createItem(
        { code: "BULKA", name: "Bulk count A", type: "General", buyPrice: 20, sellPrice: 30, isRecord: true, createdAt },
        { qty: 0, source: "owned" },
      );
      const second = await createItem(
        { code: "BULKB", name: "Bulk count B", type: "General", buyPrice: 10, sellPrice: 20, isRecord: true, createdAt },
        { qty: 0, source: "owned" },
      );
      setAllItems(await activeItems());
      showPage("inventory");
      showInventoryTab("stock");
      return [first.id, second.id];
    });
    const inventoryList = page.locator("#page-inventory [data-stocklist]");
    await inventoryList.locator(".inventory-select-mode").waitFor();
    await inventoryList.locator('[data-stocklist-view="list"]').click();
    await inventoryList.locator(".inventory-select-mode").click();
    await inventoryList.locator(".inventory-select-all").waitFor();
    for (const id of ids)
      await inventoryList.locator(`.inventory-select-item input[value="${id}"]`).check();
    await inventoryList.getByRole("button", { name: "Track selected", exact: true }).click();
    await page.locator("#form-count_" + ids[0]).fill("3");
    await page.locator("#form-count_" + ids[1]).fill("5");
    await page.locator("#form-physicallyCounted").check();
    await page.locator("#form-sheet-body button[type=submit]").click();
    await page.locator("#form-sheet.open").waitFor({ state: "hidden" });
    const tracked = await inApp(async (itemIds) => {
      const { dbAll } = await import("/js/db/store.js");
      return (await dbAll("items"))
        .filter((item) => itemIds.includes(item.id))
        .map((item) => [item.isRecord, item.qty, item.stockCountConfirmed]);
    }, ids);
    assert.deepEqual(tracked, [[false, 3, true], [false, 5, true]]);

    await inventoryList.locator(".inventory-select-mode").waitFor();
    await inventoryList.locator(".inventory-select-mode").click();
    await inventoryList.locator(".inventory-select-all").waitFor();
    for (const id of ids)
      await inventoryList.locator(`.inventory-select-item input[value="${id}"]`).check();
    await inventoryList.getByRole("button", { name: "Change category", exact: true }).click();
    await page.locator("#form-category").selectOption({ label: "Clothes" });
    await page.locator("#form-sheet-body button[type=submit]").click();
    await page.locator("#form-sheet.open").waitFor({ state: "hidden" });
    const categories = await inApp(async (itemIds) => {
      const { dbAll } = await import("/js/db/store.js");
      return (await dbAll("items"))
        .filter((item) => itemIds.includes(item.id))
        .map((item) => item.type);
    }, ids);
    assert.deepEqual(categories, ["Clothes", "Clothes"]);
  },
  async "Back closes a sheet first, then goes to the page before"() {
    await inApp(() => showPage("inventory"));
    await pause();
    await inApp(() => openModule("invoices"));
    await pause(700);
    await page.locator("#module-body tbody tr").first().click();
    await pause();
    assert.equal(await isOpen("receipt-sheet"), true);
    await page.goBack();
    await pause();
    assert.deepEqual([await isOpen("receipt-sheet"), await activePage()], [false, "page-more"]);
    await page.goBack();
    await pause();
    assert.equal(await activePage(), "page-inventory");
  },
  async "a returned product gives back its money and stock"() {
    const result = await inApp(async () => {
      const { dbAll } = await import("/js/db/store.js");
      const sale = (await dbAll("sales")).findLast((entry) => entry.itemCode === "TEST1");
      await openRefund(sale.id);
      document.getElementById("refund-reason").value = "too small";
      await confirmRefund();
      return [(await dbAll("sales")).at(-1).revenue, (await dbAll("items")).find((item) => item.code === "TEST1").qty];
    });
    assert.deepEqual(result, [-100, 20]);
  },
  async "an ID from the cloud cannot run code"() {
    await inApp(async () => {
      const { commit } = await import("/js/db/commit.js");
      const { putRecord } = await import("/js/records/store.js");
      await commit(["app_settings"], (t) => putRecord(t, { id: "rec:quotation:x');window.__attacked=1;('", ref: "QT-1", date: "2026-01-01", status: "open", lines: [], customerName: "x" }));
      await openModule("quotations");
    });
    await pause(700);
    await page.locator("#module-body tbody tr").first().click();
    await pause();
    assert.equal(await inApp(() => window.__attacked), undefined);
  },
  async "a clerk needs a manager for a large discount, and sees no profit"() {
    await inApp(async (pin) => {
      const { savePin } = await import("/js/auth/pins.js");
      const { saveStaff } = await import("/js/auth/staff-accounts.js");
      const { commit } = await import("/js/db/commit.js");
      const { putRecord } = await import("/js/records/store.js");
      await savePin("asha", pin, { isNew: true });
      await saveStaff({ username: "asha", name: "Asha", role: "clerk" });
      await commit(["app_settings"], (t) => putRecord(t, { id: "rec:limits:discount", clerk: 10 }));
      localStorage.removeItem("development:mg_session");
    }, CLERK_PIN);
    await page.goto(home);
    await page.locator(".login-btn:not([disabled])").waitFor({ timeout: 60000 });
    await signIn("asha", CLERK_PIN);
    await inApp(async () => {
      showPage("inventory");
      await window.toggleInventorySelectionMode();
      window.toggleInventoryItemSelection(1, true);
      await window.bulkUntrackSelected();
    });
    assert.equal(
      await page.locator("#page-inventory [data-stocklist] .inventory-select-mode").count(),
      0,
    );
    assert.equal(await page.locator("#toast").innerText(), "Only Onchari, the admin, can make bulk inventory changes");
    const clerkPage = await activePage();
    await page.locator("#sync-status-bar").click();
    await page.locator("#notif-panel").waitFor({ state: "visible" });
    assert.equal(await activePage(), clerkPage);
    assert.equal(await page.locator("#sync-plugin-root").isVisible(), true);
    const syncStatus = await page
      .locator("#sync-plugin-root [data-el='statusBarTitle']")
      .innerText();
    assert.ok(syncStatus.trim());
    assert.equal(
      await page.locator("#sync-status-bar").getAttribute("aria-expanded"),
      "true",
    );
    await page.locator("#sync-plugin-root [data-action='close']").click();
    await page.locator("#notif-panel").waitFor({ state: "hidden" });
    assert.equal(
      await page.locator("#sync-status-bar").getAttribute("aria-expanded"),
      "false",
    );
    await inApp(async () => {
      const { dbAll } = await import("/js/db/store.js");
      await addProductToCart((await dbAll("items")).find((item) => item.code === "TEST2").id);
      openCart();
      await changeCartExtra("discount", 50);
      completeCart();
    });
    await pause(700);
    assert.match(await page.locator("#form-sheet-body").innerText(), /discount of 20% \(your limit is 10%\)/);
    await page.selectOption("#form-approver", "onchari");
    await page.fill("#form-pin", PIN);
    await page.locator("#form-sheet-body button[type=submit]").click();
    await pause(900);
    assert.equal(await isOpen("receipt-sheet"), true);
    assert.equal(await inApp(() => document.body.classList.contains("hide-costs")), true);
    await page.keyboard.press("Escape");
  },
  async "a shortage at the count needs a reason, and the books still agree"() {
    await inApp(async () => {
      await import("/js/auth/session.js");
      localStorage.removeItem("development:mg_session");
    });
    await page.goto(home);
    await page.locator(".login-btn:not([disabled])").waitFor({ timeout: 60000 });
    await signIn("onchari", PIN);
    await inApp(() => showPage("operations"));
    await pause(900);
    if (await page.locator("#op-cash").isVisible()) {
      for (const [id, value] of [["op-cash", "5000"], ["op-till", "0"], ["op-mpesa", "0"]]) await page.fill("#" + id, value);
      await page.getByRole("button", { name: "Save and lock opening" }).click();
      await pause(900);
      if (await isOpen("form-sheet")) {
        await page.fill("#form-reason", "Start of the test");
        await page.locator("#form-sheet-body button[type=submit]").click();
        await pause(900);
      }
    }
    const holds = await inApp(async () => (await getBusinessLedgerSnapshot()).accountBalances);
    await inApp(() => document.getElementById("day-financial-summary").setAttribute("open", ""));
    for (const [id, value] of [["cl-cash", holds.cash - 100], ["cl-till", holds.till], ["cl-mpesa", holds.mpesa]]) await page.fill("#" + id, String(value));
    await page.getByRole("button", { name: "Check the money" }).click();
    await pause(900);
    assert.match(await page.locator("#form-sheet-title").innerText(), /KES 100 less than expected/);
    await page.fill("#form-reason", "Bought tea");
    await page.locator("#form-sheet-body button[type=submit]").click();
    await pause(1200);
    assert.match(await page.locator("#day-reconcile-insights").innerText(), /Short by KES 100 at the count[\s\S]*Bought tea/);
    const books = await inApp(async () => {
      const { sides, unexplainedStock, accountBalances } = await getBusinessLedgerSnapshot();
      return [sides.difference, unexplainedStock, accountBalances.cash];
    });
    assert.deepEqual(books, [0, 0, holds.cash - 100]);
    await inApp(() => openModule("money-check"));
    await pause(900);
    assert.match(await page.locator("#module-body").innerText(), /Everything agrees|The totals agree/);
  },
  async "typed work is not lost without a question"() {
    const question = page.locator("dialog.ask-box");
    await inApp(() => openModule("suppliers"));
    await pause(500);
    await page.click("#module-action");
    await pause();
    await page.locator("#form-sheet input").first().fill("Mama Njeri");
    await page.keyboard.press("Escape");
    assert.match(await question.innerText(), /Leave without saving\?/);
    await page.keyboard.press("Escape");
    await pause();
    assert.equal(await isOpen("form-sheet"), true);
    await page.goBack();
    await question.getByRole("button", { name: "Leave" }).click();
    await pause();
    assert.equal(await isOpen("form-sheet"), false);

    await inApp(() => openModule("new-purchase"));
    await pause(600);
    await page.fill("#po-note", "half done");
    await inApp(() => showPage("sell"));
    await pause();
    await inApp(() => openModule("new-purchase"));
    await pause(600);
    assert.equal(await page.inputValue("#po-note"), "half done");
    await page.getByRole("button", { name: "Start again" }).click();
    await pause(600);
    assert.equal(await page.inputValue("#po-note"), "");
  },
  async "More finds a page by its name"() {
    await inApp(() => openModule());
    await page.fill("#menu-search", "expense cat");
    assert.equal(await page.locator("#module-body .menu-card:visible").count(), 1);
    await page.press("#menu-search", "Enter");
    await pause(500);
    assert.equal(await page.locator("#module-title").innerText(), "Expense categories");
  },
  async "nothing is wider than a phone or a tablet"() {
    for (const width of [320, 820]) {
      await page.setViewportSize({ width, height: 900 });
      for (const key of ["invoices", "report-invoices", "report-staff"]) {
        await inApp((id) => openModule(id), key);
        await pause(500);
        assert.ok((await inApp(() => document.documentElement.scrollWidth)) <= width, key + " at " + width);
      }
    }
    await page.setViewportSize({ width: 412, height: 900 });
  },
  async "a long product list grows while scrolling, and Back returns to the same place"() {
    await inApp(async () => {
      const { createItem } = await import("/js/inventory/stock-transactions.js");
      for (let i = 0; i < 90; i++) await createItem({ code: "LONG" + i, name: "Long list " + i, type: "General", buyPrice: 50, sellPrice: 80 }, { qty: 3, source: "owned" });
    });
    await inApp(() => showPage("list"));
    await pause(700);
    const rows = page.locator("#page-inventory tr[data-item-id]");
    const first = await rows.count();
    assert.ok(first >= 60 && first < 90, String(first));
    await page.locator("#page-inventory .list-more").scrollIntoViewIfNeeded();
    await pause(500);
    const count = await rows.count();
    assert.ok(count > 90, String(count));
    await rows.nth(80).scrollIntoViewIfNeeded();
    const before = await inApp(() => scrollY);
    await rows.nth(80).click();
    await pause(700);
    assert.equal(await activePage(), "detail-sheet");
    await page.goBack();
    await pause(900);
    assert.ok(Math.abs((await inApp(() => scrollY)) - before) < 5);
  },
  async "a cart sold in one tab is gone in the other"() {
    await inApp(async () => {
      showPage("sell");
      await addProductToCart((await (await import("/js/db/store.js")).dbAll("items")).find((item) => item.code === "LONG1").id);
    });
    const other = await context.newPage();
    await other.goto(home);
    await other.waitForFunction(() => document.querySelectorAll("#sales-cart-lines .cart-line").length === 1);
    await inApp(async () => {
      openCart();
      await completeCart();
      closeReceipt();
      closeSuccessSplash();
    });
    await other.waitForFunction(() => document.querySelectorAll("#sales-cart-lines .cart-line").length === 0, null, { timeout: 5000 });
    await other.close();
  },
  async "text that slips into the page cannot run"() {
    await inApp(() => {
      const box = document.createElement("div");
      box.innerHTML = '<img src="nothing.png" onerror="window.__ran = 1"><button id="bad" onclick="window.__ran = 2">x</button>';
      document.body.append(box);
      document.getElementById("bad").click();
    });
    await pause(400);
    assert.equal(await inApp(() => window.__ran), undefined);
    await inApp(() => document.getElementById("bad").parentElement.remove());
  },
  async "pages have no serious accessibility faults"() {
    const axe = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
    await page.evaluate(axe); // Not as a script tag: the security policy refuses those.
    for (const name of ["sell", "history", "inventory", "operations", "more"]) {
      await inApp((id) => showPage(id), name);
      await pause(900);
      const found = await inApp(() => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }));
      const serious = found.violations.filter((entry) => ["serious", "critical"].includes(entry.impact));
      assert.deepEqual(serious.map((entry) => entry.id + ": " + entry.nodes[0].html.slice(0, 120)), [], name);
    }
  },
  async "nothing crashed, and nothing but the Firebase SDK was asked for"() {
    assert.deepEqual(crashes, []);
    assert.deepEqual(refused.filter((url) => !url.startsWith("https://www.gstatic.com/firebasejs/")), []);
  },
};

let failed = 0;
const selectedTest = process.env.BROWSER_TEST;
for (const [name, run] of Object.entries(steps)) {
  if (
    selectedTest &&
    name !== "a starting PIN must be replaced before anything opens" &&
    !name.includes(selectedTest)
  )
    continue;
  try {
    await run();
    console.log("ok   " + name);
  } catch (error) {
    failed += 1;
    console.log("FAIL " + name + "\n     " + String(error.message).split("\n").slice(0, 12).join("\n     "));
  }
}
await browser.close();
server.close();
console.log(failed ? failed + " failed" : "All browser tests pass");
process.exitCode = failed ? 1 : 0;
