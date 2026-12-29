// Ledger accounts, entry types and card explanations.

export const BUSINESS_LEDGER_ACCOUNTS = {
  cash: "Cash",
  mpesa: "M-Pesa",
  till: "Till",
  bank: "Bank",
  unassigned: "Unassigned",
};

export const BUSINESS_LEDGER_LABELS = {
  opening_balance: "Opening cash balance",
  injection: "Cash Injection",
  investment: "Additional investment",
  loan_received: "Loan received",
  other_income: "Other",
  stock_purchase: "Stocking",
  expense: "Shop Expenses",
  wages: "Daily Wage",
  withdrawal: "Personal withdrawal",
  rent: "Rent",
  damages: "Damages",
  personal_usage: "Personal Usage",
  loan_repayment: "Loan principal repaid",
  customer_deposit: "Customer deposit received",
  customer_deposit_applied: "Customer deposit applied to sale",
  customer_deposit_refund: "Customer deposit refunded",
  supplier_advance: "Supplier advance paid",
  supplier_advance_settled: "Supplier advance applied to stock",
  supplier_credit_purchase: "Stock received on supplier credit",
  supplier_payment: "Supplier payable paid",
  supplier_return_refund: "Supplier return refund",
  supplier_return_credit: "Supplier return credit",
  supplier_rebate: "Supplier rebate received",
  supplier_freight: "Stock delivery / landed cost",
  owner_stock_contribution: "Owner added stock",
  stock_business_use: "Stock used by shop",
  stock_donation: "Stock donated / given away",
  owner_stock_withdrawal: "Owner took stock",
  stock_writeoff: "Damaged / lost stock",
  stock_count_adjustment: "Physical stock-count adjustment",
  stock_transfer: "Stock location transfer",
  bad_debt: "Customer debt written off",
  voucher_sale: "Gift card / voucher sold",
  voucher_redemption: "Gift card / voucher redeemed",
  customer_deposit_forfeit: "Customer deposit forfeited",
  tax_collected: "Tax collected",
  tax_remittance: "Tax remitted",
  equipment_purchase: "Equipment purchased",
  equipment_contribution: "Owner contributed equipment",
  depreciation: "Equipment depreciation",
  cash_adjustment: "Cash-count adjustment",
  account_transfer: "Transfer between cash accounts",
  sale: "Sale",
  credit_sale: "Credit sale (not collected)",
  deposit_sale: "Sale paid from customer deposit",
  voucher_redemption_sale: "Sale paid by gift card / voucher",
  customer_payment: "Customer Debt Payment",
};

export const BUSINESS_LEDGER_STOCK_TYPES = new Set([
  "owner_stock_contribution",
  "supplier_credit_purchase",
  "supplier_advance_settled",
  "supplier_return_refund",
  "supplier_return_credit",
  "stock_business_use",
  "stock_donation",
  "owner_stock_withdrawal",
  "stock_writeoff",
  "stock_count_adjustment",
  "stock_transfer",
]);

export const BUSINESS_LEDGER_STOCK_OUT_TYPES = new Set([
  "supplier_return_refund",
  "supplier_return_credit",
  "stock_business_use",
  "stock_donation",
  "owner_stock_withdrawal",
  "stock_writeoff",
]);

export const BUSINESS_MONEY_POOL_ACCOUNTS = new Set(["cash", "mpesa", "till"]);

export const BUSINESS_LEDGER_CARD_INFO = Object.freeze({
  moneyIn: {
    title: "Money In",
    calculation: "Add positive movements into Cash, Till, and M-Pesa.",
    description:
      "Shows money received into the shop's available Cash, Till, and M-Pesa pool. Bank-only receipts are excluded.",
  },
  moneyOut: {
    title: "Money Out",
    calculation:
      "Add the absolute value of negative movements from Cash, Till, and M-Pesa.",
    description:
      "Shows money paid from the shop's available Cash, Till, and M-Pesa pool. Bank-only payments are excluded.",
  },
  availableFunds: {
    title: "Available Funds",
    calculation: "Opening Cash + Till + M-Pesa + pool movements since opening",
    description:
      "Combines Cash, Till, and M-Pesa. Transfers between these three accounts do not change the total; transfers to or from Bank change it. Bank funds are excluded. This is not profit.",
  },
  trackedStock: {
    title: "Stock Cost",
    calculation:
      "Add (on-hand quantity × recorded buy cost) for each tracked item and footwear size.",
    description:
      "Estimates the cost value of current inventory. Record Only items are excluded.",
  },
  customerCredit: {
    title: "Customer Credit (Deni Letu)",
    calculation:
      "Credit sales − customer payments received +/− credit adjustments.",
    description:
      "Deni letu is money customers owe the shop. If the card says Customer Credit Held, the shop is holding credit for customers.",
  },
  supplierPayables: {
    title: "Supplier Payables",
    calculation:
      "Supplier-credit purchases − supplier payments − supplier credits/returns.",
    description:
      "Shows recorded unpaid balances owed to suppliers.",
  },
  customerDeposits: {
    title: "Customer Deposits Owed",
    calculation: "Customer deposits received − deposits applied or refunded.",
    description:
      "Shows the remaining customer deposits the shop still owes.",
  },
  netPosition: {
    title: "Net Business Position",
    calculation:
      "Available Funds + Bank Balance + Tracked Stock + Net Customer Credit + Supplier Advances + Equipment + Stock-Cost Adjustments − Deposits − Vouchers − Supplier Payables − Loans − Taxes",
    description:
      "Estimates recorded assets minus liabilities. It is not profit, and it depends on the accuracy of recorded stock costs and balances.",
  },
});
