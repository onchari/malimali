// "Sales to check": saved sales whose amounts cannot be right, such as one sale
// refunded on two phones. The app only points them out; a person decides.

import { askYesNo } from "../ui/ask.js?build=3d98d81207b7";
import { escapeHtml, fmt } from "../core/format.js?build=3d98d81207b7";
import { dbAll, dbGet } from "../db/store.js?build=3d98d81207b7";
import { toast } from "../ui/dom.js?build=3d98d81207b7";
import { once } from "../ui/once.js?build=3d98d81207b7";
import { renderDataTable, tableDate } from "../ui/data-table.js?build=3d98d81207b7";
import { requirePermission } from "../auth/access.js?build=3d98d81207b7";
import { requireCurrentOpenDay } from "../day/business-day.js?build=3d98d81207b7";
import { _rememberDeletedSale } from "../sync/delete-markers.js?build=3d98d81207b7";
import { showModule } from "../records/pages.js?build=3d98d81207b7";
import { _historySaleDate } from "./history-range.js?build=3d98d81207b7";
import { salesToCheck } from "./sale-amounts.js?build=3d98d81207b7";
import { markSaleChecked, undoRefundRecord, voidSaleRecord } from "./transactions.js?build=3d98d81207b7";
import { isSaleFromOpenDay } from "./void-sale.js?build=3d98d81207b7";
import { refreshSalesAfterSave } from "./sell-page.js?build=3d98d81207b7";

const ADVICE = {
  refund: "If the customer got the money only once, undo this refund. If they were paid twice, keep it.",
  minus: "Open it and correct the price, or void it if it is from today.",
  code: "Compare it with your M-Pesa messages. One message pays for one sale.",
  twice: "Ask if the customer got the products twice. If not, void or return this one.",
  discount: "Open it and compare it with what the customer paid.",
};

export async function renderSalesCheck(box) {
  renderDataTable(box, "sales_check", {
    title: "Sales to check",
    rows: salesToCheck(await dbAll("sales")).map((row) => ({ ...row, id: String(row.sale.id) })),
    columns: [
      { key: "item", label: "Product", value: (row) => row.sale.itemName || "Item", html: (row) => `<strong>${escapeHtml(row.sale.itemName || "Item")}</strong>` },
      { key: "date", label: "Date", value: (row) => tableDate(_historySaleDate(row.sale)), sortValue: (row) => String(row.sale.date) },
      { key: "why", label: "Problem", value: (row) => row.why },
      { key: "advice", label: "What to do", value: (row) => ADVICE[row.kind] },
      { key: "amount", label: "Amount", type: "money", value: (row) => Number(row.sale.revenue) || 0 },
      { key: "by", label: "By", value: (row) => row.sale.soldBy || "" },
    ],
    actions: (row) =>
      row.kind === "refund"
        ? `<button type="button" class="btn btn-tonal" data-click="undoExtraRefund(${row.sale.id})">Undo refund</button><button type="button" class="btn" data-click="keepCheckedSale(${row.sale.id})">Paid twice, keep</button>`
        : `<button type="button" class="btn btn-tonal" data-click="openSaleDetail(${row.sale.id})">Open</button><button type="button" class="btn" data-click="keepCheckedSale(${row.sale.id})">It is right</button>`,
    empty: { icon: "circle-check", title: "Nothing to check", note: "Every saved sale adds up." },
  });
}

Object.assign(window, {
  undoExtraRefund: once(async (id) => {
    if (!requirePermission("voidSale")) return;
    try {
      const refund = await dbGet("sales", id);
      if (!refund) return toast("This refund is already gone", "");
      if (!(await requireCurrentOpenDay())) return;
      const amount = fmt(-refund.revenue);
      if (!(await askYesNo(`Undo the refund of ${refund.itemName || "this item"} for ${amount}?` + (refund.returnedToStock ? " The stock it added is taken out again." : "")))) return;
      if (isSaleFromOpenDay(refund)) {
        await voidSaleRecord(id, { reason: "Refunded more than once" });
        _rememberDeletedSale(refund);
      } else await undoRefundRecord(id);
      toast("Refund undone. " + amount + " is back in your totals", "ok");
      await refreshSalesAfterSave();
      await showModule();
    } catch (error) {
      toast("The refund was not undone: " + error.message, "err");
    }
  }),
  keepCheckedSale: once(async (id) => {
    if (!requirePermission("voidSale")) return;
    await markSaleChecked(id);
    toast("Marked as checked", "ok");
    await showModule();
  }),
});
