// Ledger accounts, entry types and card explanations.

export const BUSINESS_LEDGER_ACCOUNTS = {
  cash: "Cash",
  mpesa: "M-Pesa",
  till: "Till",
  bank: "Bank",
  unassigned: "No account",
};

export const BUSINESS_LEDGER_LABELS = {
  opening_balance: "Opening cash balance",
  injection: "Cash Injection",
  investment: "Additional investment",
  loan_received: "Loan received",
  other_income: "Other",
  stock_purchase: "Stock bought",
  expense: "Shop Expenses",
  wages: "Daily Wage",
  withdrawal: "Personal withdrawal",
  rent: "Rent",
  damages: "Paid for damage",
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
  stock_count_adjustment: "Stock corrected",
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
  cash_adjustment: "Money short or over",
  account_transfer: "Transfer between cash accounts",
  loan_interest: "Loan interest",
  opening_stock: "Stock from before version 2.5",
  goods_used: "Uncounted goods sold or used",
  old_customer_debt: "Older customer debt",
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
export const BUSINESS_FUND_DRAW_ORDER = Object.freeze(["bank", "mpesa", "till", "cash"]);

/** Money that is running costs, for profit after costs. */
export const EXPENSE_TYPES = ["expense", "wages", "rent", "damages", "loan_interest"];

export const BUSINESS_LEDGER_CARD_INFO = Object.freeze({
  startBalance: {
    title: "Money at the start",
    calculation: "Cash + M-Pesa + Till just before the period begins",
    description: "What the records say was in the shop before the first day shown. Bank money is shown separately.",
  },
  moneyIn: {
    title: "Money in",
    calculation: "Everything that came into Cash, M-Pesa and Till",
    description: "Goods exchanged for other goods are left out, because no money moved. Money moved between your own accounts counts only when it came from the bank.",
  },
  moneyOut: {
    title: "Money out",
    calculation: "Everything that left Cash, M-Pesa and Till",
    description: "Money moved between your own accounts counts only when it went to the bank.",
  },
  countDifference: {
    title: "Short or over at counts",
    calculation: "Money counted − money expected, at each count",
    description: "When the counted money is not what the records say, the difference is recorded here with its reason, so nothing disappears.",
  },
  availableFunds: {
    title: "Available funds",
    calculation: "Money at the start + Money In − Money Out ± short or over",
    description: "Cash, M-Pesa and Till together. Bank money is shown separately. This is not profit.",
  },
  businessFundPool: {
    title: "Business Fund Pool",
    calculation: "Cash + M-Pesa + Till + Bank",
    description: "One combined view of the money in the four business accounts. It is not extra money: every outflow is still recorded against the account or accounts that paid it.",
  },
  trackedStock: {
    title: "Stock cost",
    calculation: "What the pieces on the shelf cost you",
    description: "Pieces without a known buying price are counted beside it, not guessed. Record Only items are left out.",
  },
  customerCredit: {
    title: "Customers owe the shop",
    calculation: "Credit sales − customer payments − debts written off",
    description: "Money customers owe the shop. It is the same total as on the Customers page.",
  },
  supplierPayables: {
    title: "Owed to suppliers",
    calculation: "Goods received on credit − payments − goods returned",
    description: "Money the shop still has to pay for stock it already received.",
  },
  customerDeposits: {
    title: "Customer deposits",
    calculation: "Deposits received and money paid above a debt − deposits used or given back",
    description: "Money that still belongs to customers.",
  },
  netPosition: {
    title: "Net business position",
    calculation: "What the shop has (money, stock, customer credit, equipment) − what it owes (suppliers, deposits, gift cards, loans, tax)",
    description: "This is not profit. It is only as good as the recorded costs and counts.",
  },
});
