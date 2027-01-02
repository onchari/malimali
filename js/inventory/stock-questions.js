// Questions about stock before it is saved: a changed buying price, stock taken
// on credit, and earlier sales that can use a cost that is known now.

import { askYesNo } from "../ui/ask.js";
import { fmt, fmtN, money } from "../core/format.js";
import { toast } from "../ui/dom.js";
import { showFormSheet } from "../ui/form-sheet.js";
import { _overlay } from "../ui/saving-overlay.js";
import { agreeToday, enoughMoney } from "../finance/ask-money.js";
import { newRecordId } from "../records/store.js";
import { supplierFor } from "../records/supplier-payments.js";
import { salesWithoutCost, useCostForSales } from "../sales/transactions.js";

export function askForStockCount({
  name,
  counts,
  opening = false,
  reasons = [],
  saving = false,
}) {
  if (saving) _overlay.hide();
  const fields = counts.map((count, index) => ({
    name: "quantity-" + index,
    label: count.label,
    type: "number",
    value: count.qty,
    required: true,
    wide: true,
  }));
  if (!opening)
    fields.push({
      name: "why",
      label: "If it is different, why?",
      type: "select",
      options: reasons,
    });
  if (opening)
    fields.push({
      name: "physicallyCounted",
      label: "I physically counted this stock",
      type: "checkbox",
      wide: true,
    });
  return new Promise((resolve) =>
    showFormSheet({
      title: "Count " + name,
      note: opening
        ? "The counted quantities become the opening stock."
        : "The app says " +
          counts.map((count) => count.qty).join(", ") +
          ". If the count is different, its cost is saved as a loss or a gain.",
      fields,
      button: "Save count",
      async save(values) {
        if (opening && !values.physicallyCounted)
          throw new Error("Confirm that you physically counted this stock");
        const quantities = counts.map(
          (_count, index) => values["quantity-" + index],
        );
        if (quantities.some((qty) => qty > 999999))
          throw new Error("Enter a whole number from 0 to 999,999");
        resolve({ quantities, why: opening ? null : values.why });
        if (saving) _overlay.show("Saving...");
      },
      cancel: () => resolve(null),
    }),
  );
}

/**
 * Before stock is received: who is owed, whether the account holds enough, and
 * a closed day. Null when it should not be saved.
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
  return extra && { supplier, extra, funding };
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
