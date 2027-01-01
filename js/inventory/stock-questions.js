// Questions about stock before it is saved: a changed buying price, stock taken
// on credit, and earlier sales that can use a cost that is known now.

import { askYesNo } from "../ui/ask.js";
import { fmt, fmtN, money } from "../core/format.js";
import { toast } from "../ui/dom.js";
import { showFormSheet } from "../ui/form-sheet.js";
import { agreeToday, enoughMoney } from "../finance/ask-money.js";
import { newRecordId } from "../records/store.js";
import { supplierFor } from "../records/supplier-payments.js";
import { salesWithoutCost, useCostForSales } from "../sales/transactions.js";

/**
 * Before stock is received: who is owed, whether the account holds enough, and
 * a closed day. Null when it should not be saved, otherwise { supplier, extra }.
 */
export async function agreeToReceive(source, cost) {
  const supplier = await supplierFor(source);
  if (supplier === null) return null;
  const funding =
    !["credit", "owned"].includes(source) && cost > 0
      ? await enoughMoney(source, cost)
      : null;
  if (!["credit", "owned"].includes(source) && cost > 0 && !funding) return null;
  const extra = await agreeToday();
  return extra && { supplier, extra, ...(funding && { poolAllocations: funding.allocations }) };
}

/** The same for many items at once: stock on credit becomes one purchase together. */
export async function agreeToImport(source, cost) {
  const agreed = await agreeToReceive(source, cost);
  if (agreed?.supplier) agreed.supplier = { ...agreed.supplier, purchaseId: newRecordId("purchase") };
  return agreed;
}

/**
 * A buying price was changed on a form. "mistake": the old one was wrong.
 * "new": the price went up or down from now on. Null when it was cancelled.
 */
export function askCostChange({ name, before, after, qty }) {
  if (!(qty > 0) || !(before > 0) || !(after > 0) || money(before) === money(after)) return Promise.resolve("mistake");
  const difference = money((after - before) * qty);
  return new Promise((resolve) =>
    showFormSheet({
      title: "Why does the buying price change?",
      note: `${name}: from ${fmt(before)} to ${fmt(after)}, with ${fmtN(qty)} in stock.`,
      button: "Continue",
      fields: [
        {
          name: "why",
          label: "Choose one",
          type: "select",
          wide: true,
          required: true,
          options: [
            ["", "Choose one"],
            ["new", "The price changed. What I have was bought at the old price"],
            ["mistake", `The old price was wrong. My stock is worth ${fmt(Math.abs(difference))} ${difference > 0 ? "more" : "less"}`],
          ],
        },
      ],
      save: async ({ why }) => resolve(why),
      cancel: () => resolve(null),
    }),
  );
}

/** A cost became known: offer it to earlier sales that had none, so their profit is known too. */
export async function offerCostToSales(item, each, sizeText = "") {
  if (!(each > 0)) return;
  const sales = await salesWithoutCost(item.id, sizeText);
  if (!sales.length) return;
  const many = sales.length === 1 ? "1 earlier sale" : fmtN(sales.length) + " earlier sales";
  if (!(await askYesNo(`${many} of ${item.name || item.code} had no buying price. Use ${fmt(each)} for ${sales.length === 1 ? "it" : "them"}?\n\nTheir profit becomes known. The money and the stock stay as they are.`))) return;
  await useCostForSales(sales.map((sale) => sale.id), each);
  toast("Cost added to " + many, "ok");
}
