// Paying suppliers, and choosing the supplier when stock is taken on credit.

import { fmt, money } from "../core/format.js";
import { commitWithBusinessFunds } from "../finance/fund-pool.js";
import { dbAll } from "../db/store.js";
import { requirePermission } from "../auth/access.js";
import { toast } from "../ui/dom.js";
import { showFormSheet } from "../ui/form-sheet.js";
import { refreshUI } from "../ui/refresh.js";
import { agreeToday, enoughMoney } from "../finance/ask-money.js";
import { businessLedgerEffects } from "../finance/ledger-model.js";
import { loadBooks } from "../finance/books.js";
import { MONEY_ACCOUNTS, moneyEntry, withAccountAllocations } from "../finance/post-entry.js";
import { RECORD_STORE, addNamedRecord, listRecords } from "./store.js";
import { loadPurchases, purchaseMoney, supplierAdvance } from "./purchase-model.js";
import { showModule } from "./pages.js";

export const ADVANCE = "advance";

/** One payment for one purchase. Paid from an advance, no money leaves an account now. */
export function supplierPayment(purchase, amount, account, extra = {}, allocations) {
  const fromAdvance = account === ADVANCE;
  const entry = moneyEntry("supplier_payment", { amount, account: fromAdvance ? "unassigned" : account, description: "Paid " + purchase.supplierName + " for " + purchase.ref + (fromAdvance ? " from the advance" : ""), ...extra });
  if (fromAdvance) {
    const effects = businessLedgerEffects("supplier_payment", entry.amount);
    Object.assign(entry, { fromAdvance: true, accountingEffects: { ...effects, cash: 0, supplierAdvances: -entry.amount } });
  }
  return { ...withAccountAllocations(entry, allocations), purchaseId: purchase.id, supplierId: purchase.supplierId, party: purchase.supplierName };
}

/** Purchases of one supplier that are not fully paid, oldest first, read inside a commit. */
async function unpaidOf(t, supplierId) {
  const finances = await t.all("finances");
  const rows = (await t.all(RECORD_STORE)).filter((row) => String(row.id).startsWith("rec:purchase:"));
  const purchases = rows
    .map((row) => ({ ...JSON.parse(row.json), id: row.id }))
    .filter((purchase) => purchase.supplierId === supplierId && purchase.status === "received")
    .map((purchase) => ({ ...purchase, ...purchaseMoney(purchase, finances) }))
    .filter((purchase) => purchase.due > 0)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.receivedAt || "").localeCompare(String(b.receivedAt || "")));
  return { purchases, finances };
}

/**
 * Pay a supplier: the chosen purchase, or the oldest ones first. What is left
 * over is kept as an advance for their next purchase.
 */
export async function saveSupplierPayment({ supplier, purchaseId = "", amount, account, extra = {}, funding }) {
  const value = money(amount);
  if (!(value > 0)) throw new Error("Enter an amount greater than zero");
  return commitWithBusinessFunds(["finances", RECORD_STORE], funding, async (t) => {
    const { purchases, finances } = await unpaidOf(t, supplier.id);
    if (account === ADVANCE && value > supplierAdvance(supplier.id, finances)) throw new Error("The advance is only " + fmt(supplierAdvance(supplier.id, finances)));
    const wanted = purchaseId ? purchases.filter((purchase) => purchase.id === purchaseId) : purchases;
    const owed = money(wanted.reduce((sum, purchase) => sum + purchase.due, 0));
    if ((purchaseId || account === ADVANCE) && value > owed) throw new Error("Only " + fmt(owed) + " is still owed");
    let left = value;
    const remaining = (funding?.allocations || []).map((part) => ({ ...part }));
    const takeAllocations = (part) => {
      if (!remaining.length) return undefined;
      let needed = money(part);
      const taken = [];
      for (const allocation of remaining) {
        const share = money(Math.min(needed, allocation.amount));
        const shortfall = money(Math.min(share, Number(allocation.shortfall) || 0));
        if (share > 0) taken.push({ account: allocation.account, amount: share, ...(shortfall > 0 && { shortfall }) });
        allocation.amount = money(allocation.amount - share);
        if ("shortfall" in allocation) allocation.shortfall = money((Number(allocation.shortfall) || 0) - shortfall);
        needed = money(needed - share);
        if (!needed) break;
      }
      while (remaining.length && remaining[0].amount <= 0) remaining.shift();
      if (needed) throw new Error("Business Fund Pool allocations do not match the supplier payment");
      return taken;
    };
    for (const purchase of wanted) {
      const part = Math.min(left, purchase.due);
      if (!(part > 0)) break;
      await t.add("finances", supplierPayment(purchase, part, account, extra, takeAllocations(part)));
      left = money(left - part);
    }
    if (left > 0)
      await t.add("finances", { ...withAccountAllocations(moneyEntry("supplier_advance", { amount: left, account, description: "Paid " + supplier.name + " in advance", ...extra }), takeAllocations(left)), supplierId: supplier.id, party: supplier.name });
    return { paid: money(value - left), advance: left };
  });
}

/** Debt from before suppliers were asked for: nobody knows whose it is. */
export async function unnamedSupplierDebt() {
  const [books, purchases] = await Promise.all([loadBooks(), loadPurchases()]);
  return money(books.supplierPayables - purchases.reduce((sum, purchase) => sum + purchase.due - purchase.over, 0));
}

async function afterPayment() {
  await refreshUI({ list: false });
  await showModule();
}

/** Pay one purchase. */
export async function payPurchase(id) {
  if (!requirePermission("purchases")) return;
  const purchase = (await loadPurchases()).find((entry) => entry.id === id);
  if (!(purchase?.due > 0)) return toast("Nothing is owed on this purchase", "");
  const advance = supplierAdvance(purchase.supplierId, await dbAll("finances"));
  showFormSheet({
    title: "Pay " + purchase.supplierName,
    note: "Still owed on " + purchase.ref + ": " + fmt(purchase.due),
    button: "Save payment",
    fields: [
      { name: "amount", label: "Amount", type: "money", required: true, value: purchase.due },
      { name: "account", label: "Pay from", type: "select", options: [...MONEY_ACCOUNTS, ...(advance > 0 ? [[ADVANCE, "Advance already paid (" + fmt(advance) + ")"]] : [])] },
    ],
    async save({ amount, account }) {
      if (money(amount) > purchase.due) throw new Error("Only " + fmt(purchase.due) + " is still owed");
      const funding = account === ADVANCE ? null : await enoughMoney(account, amount);
      if (account !== ADVANCE && !funding) throw new Error("Not saved. Check the accounts, or choose another account");
      const extra = await agreeToday();
      if (!extra) return toast("Not saved", "");
      await saveSupplierPayment({ supplier: { id: purchase.supplierId, name: purchase.supplierName }, purchaseId: id, amount, account, extra, funding });
      toast("Payment saved", "ok");
      await afterPayment();
    },
  });
}

const NO_NAME = "none";

/** Pay a supplier without choosing the purchase first. */
export async function paySupplier(chosen = "") {
  if (!requirePermission("purchases")) return;
  const [suppliers, purchases, unnamed] = await Promise.all([listRecords("supplier"), loadPurchases(), unnamedSupplierDebt()]);
  const owed = (id) => money(purchases.filter((purchase) => purchase.supplierId === id).reduce((sum, purchase) => sum + purchase.due, 0));
  if (!suppliers.length && !(unnamed > 0)) return toast("Add the supplier first, under More, Suppliers", "err");
  const list = suppliers.map((supplier) => ({ ...supplier, owed: owed(supplier.id) })).sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name));
  showFormSheet({
    title: "Pay a supplier",
    note: "The oldest purchase is paid first. Anything above what you owe is kept as an advance.",
    button: "Save payment",
    fields: [
      {
        name: "supplier",
        label: "Supplier",
        type: "select",
        required: true,
        value: chosen,
        options: [["", "Choose a supplier"], ...list.map((supplier) => [supplier.id, supplier.name + (supplier.owed ? ", you owe " + fmt(supplier.owed) : "")]), ...(unnamed > 0 ? [[NO_NAME, "Older debt without a supplier: " + fmt(unnamed)]] : [])],
      },
      { name: "amount", label: "Amount", type: "money", required: true },
      { name: "account", label: "Pay from", type: "select", options: MONEY_ACCOUNTS },
    ],
    async save({ supplier: id, amount, account }) {
      if (id === NO_NAME && money(amount) > unnamed) throw new Error("Only " + fmt(unnamed) + " of the older debt is left");
      const funding = await enoughMoney(account, amount);
      if (!funding) throw new Error("Not saved. Check the accounts, or choose another account");
      const extra = await agreeToday();
      if (!extra) return toast("Not saved", "");
      if (id === NO_NAME) {
        await commitWithBusinessFunds(["finances"], funding, (t) =>
          t.add("finances", withAccountAllocations(moneyEntry("supplier_payment", { amount, account, description: "Paid older supplier debt", ...extra }), funding.allocations)),
        );
        toast("Payment saved", "ok");
      } else {
        const { advance } = await saveSupplierPayment({ supplier: list.find((entry) => entry.id === id), amount, account, extra, funding });
        toast(advance ? "Saved. " + fmt(advance) + " is kept as an advance" : "Payment saved", "ok");
      }
      await afterPayment();
    },
  });
}

/**
 * Stock taken on credit needs a supplier. Resolves { id, name }, undefined when
 * the stock was not on credit, or null when nobody was chosen.
 */
export async function supplierFor(source) {
  if (source !== "credit") return undefined;
  const suppliers = (await listRecords("supplier")).sort((a, b) => a.name.localeCompare(b.name));
  return new Promise((resolve) =>
    showFormSheet({
      title: "Who do you owe for this?",
      note: "It is saved as a purchase, so you can pay it or return goods later.",
      button: "Continue",
      fields: [
        ...(suppliers.length ? [{ name: "supplier", label: "Supplier", type: "select", options: [["", "Choose, or type a new one"], ...suppliers.map((supplier) => [supplier.id, supplier.name])] }] : []),
        { name: "name", label: suppliers.length ? "New supplier" : "Supplier's name", required: !suppliers.length },
      ],
      async save({ supplier: id, name }) {
        const known = suppliers.find((supplier) => (id ? supplier.id === id : supplier.name.toLowerCase() === name.toLowerCase()));
        if (!known && !name) throw new Error("Choose a supplier, or type a name");
        resolve(known || (await addNamedRecord("supplier", { name })));
      },
      cancel: () => resolve(null),
    }),
  );
}

Object.assign(window, {
  payPurchase,
  paySupplier,
});
