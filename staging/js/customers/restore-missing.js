// Brings back customers who were lost. Up to version 2.5.1 two customers could
// share one cloud record, so other phones had the sales and debts of a person
// who was not in the customer list.

import { commit } from "../db/commit.js?build=51b86018488d";
import { dbAll } from "../db/store.js?build=51b86018488d";
import { _syncUuid } from "../db/sync-clock.js?build=51b86018488d";
import { ownCustomerFbId, stableCustomerFbId } from "../sync/identity.js?build=51b86018488d";
import { phoneNumber } from "../core/format.js?build=51b86018488d";

/** Call when everything has been downloaded. Returns how many were brought back. */
export async function restoreMissingCustomers() {
  const customers = await dbAll("customers");
  const known = new Set(customers.map((customer) => String(customer.customerId)));
  const taken = new Set(customers.map((customer) => customer.fbId));
  const missing = new Map(); // customerId -> their newest record
  for (const row of [...(await dbAll("sales")), ...(await dbAll("customer_txns"))]) {
    if (!row.customerId || known.has(String(row.customerId))) continue;
    const seen = missing.get(row.customerId);
    const at = String(row.createdAt || row.date || "");
    missing.set(row.customerId, {
      name: !seen || at > seen.last ? row.customerName || seen?.name || "" : seen.name,
      first: seen && seen.first < at ? seen.first : at,
      last: seen && seen.last > at ? seen.last : at,
    });
  }
  if (!missing.size) return 0;
  await commit(["customers"], async (t) => {
    const now = await t.all("customers");
    for (const [customerId, { name, first }] of missing) {
      if (now.some((customer) => String(customer.customerId) === String(customerId))) continue;
      const usual = stableCustomerFbId({ customerId });
      const mutation = _syncUuid();
      const digits = /^C-(\+?\d{9,})$/.exec(customerId);
      await t.add("customers", {
        customerId,
        fbId: taken.has(usual) ? ownCustomerFbId(customerId) : usual,
        name: name || "Customer " + customerId.slice(-4),
        phone: digits ? phoneNumber(digits[1]) : "",
        createdAt: first || new Date().toISOString(),
        createdBy: "restored",
        // Older than anything typed: a phone that still has the customer keeps its details.
        _syncMutationId: mutation,
        fieldTimes: JSON.stringify({ base: { wall: 0, counter: 0, clientId: "" } }),
        fieldTimesFor: mutation,
      });
    }
  });
  return missing.size;
}
