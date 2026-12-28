import { STEP_TRIGGERS } from './step-triggers';

export interface TriggerField {
  path: string;
  label: string;
  type: 'number' | 'text' | 'boolean';
}

/** The fields whose value is a record of the company (a vendor, a customer, a currency, a branch, a member of staff): chosen from its list, never typed. */
export type FieldPick = 'vendor' | 'customer' | 'currency' | 'branch' | 'staff';
const FIELD_PICKS: Record<string, FieldPick> = {
  'vendor.id': 'vendor',
  'customer.id': 'customer',
  currency: 'currency',
  branchId: 'branch',
  requestedBy: 'staff',
  'payee.id': 'staff',
};
export const pickOf = (path: string): FieldPick | null => FIELD_PICKS[path] ?? null;
/** The lookup each kind of record is chosen from, under the approvals permission. */
export const PICK_SOURCES: Record<FieldPick, string> = { vendor: 'approval-vendors', customer: 'approval-customers', currency: 'approval-currencies', branch: 'approval-branches', staff: 'approval-users' };

export interface TriggerDefinition {
  code: string;
  module: string;
  /** What approver limits are kept per. */
  documentKind: string;
  label: string;
  fields: TriggerField[];
}

const common: TriggerField[] = [
  { path: 'amount', label: 'Amount (base currency)', type: 'number' },
  { path: 'branchId', label: 'Branch', type: 'text' },
  { path: 'requestedBy', label: 'Requested by', type: 'text' },
];

/**
 * The points where a module asks for approval. A developer adds one when a module gains a new
 * place to ask; what happens at it (conditions, steps, approvers) is entirely configuration.
 */
export const TRIGGERS: TriggerDefinition[] = [
  {
    code: 'sales_order.submitted',
    module: 'sales',
    documentKind: 'sales_order',
    label: 'Sales order submitted',
    fields: [
      ...common,
      { path: 'discountPercent', label: 'Largest line discount %', type: 'number' },
      { path: 'orderDiscountPercent', label: 'Whole-order discount %', type: 'number' },
      { path: 'belowFloor', label: 'Any line below its price floor', type: 'boolean' },
      {
        path: 'floorShortfallPercent',
        label: 'Biggest shortfall under a price floor %',
        type: 'number',
      },
      { path: 'customer.id', label: 'Customer', type: 'text' },
      { path: 'customer.accountType', label: 'Customer account type', type: 'text' },
      {
        path: 'customer.overCreditLimit',
        label: 'Over the customer credit limit',
        type: 'boolean',
      },
      { path: 'customer.isBlocked', label: 'Customer blocked', type: 'boolean' },
      { path: 'salesModule', label: 'Sales channel', type: 'text' },
    ],
  },
  {
    code: 'sales_quote.submitted',
    module: 'sales',
    documentKind: 'sales_quote',
    label: 'Quote submitted',
    fields: [
      ...common,
      { path: 'discountPercent', label: 'Largest line discount %', type: 'number' },
      { path: 'quoteDiscountPercent', label: 'Whole-quote discount %', type: 'number' },
      { path: 'marginPercent', label: 'Gross margin %', type: 'number' },
      { path: 'belowFloor', label: 'Margin below the company floor', type: 'boolean' },
      { path: 'belowPriceFloor', label: 'Any line below its price floor', type: 'boolean' },
      {
        path: 'floorShortfallPercent',
        label: 'Biggest shortfall under a price floor %',
        type: 'number',
      },
      { path: 'overridePercent', label: 'Biggest price reduction from list %', type: 'number' },
      {
        path: 'overrideOverLimit',
        label: 'A price reduction beyond the requester’s limit',
        type: 'boolean',
      },
      { path: 'customer.id', label: 'Customer', type: 'text' },
    ],
  },
  {
    code: 'credit_note.requested',
    module: 'finance',
    documentKind: 'credit_note',
    label: 'Credit note requested',
    fields: [
      ...common,
      { path: 'reasonCode', label: 'Reason', type: 'text' },
      { path: 'isFullReturn', label: 'Credits the whole invoice', type: 'boolean' },
    ],
  },
  {
    code: 'crm_campaign.launch',
    module: 'crm',
    documentKind: 'crm_campaign',
    label: 'Campaign sent to many customers',
    fields: [
      { path: 'branchId', label: 'Branch', type: 'text' },
      { path: 'requestedBy', label: 'Requested by', type: 'text' },
      { path: 'amount', label: 'People it goes to', type: 'number' },
      { path: 'channel', label: 'Channel (sms, email or whatsapp)', type: 'text' },
    ],
  },
  {
    code: 'shift.close_requested',
    module: 'sales',
    documentKind: 'shift_close',
    label: 'Till shift closed with a difference beyond the allowance',
    fields: [
      ...common,
      { path: 'variance', label: 'Difference (counted minus expected; negative is short)', type: 'number' },
      { path: 'absoluteVariance', label: 'Size of the difference', type: 'number' },
      { path: 'expectedCash', label: 'What the till should hold', type: 'number' },
      { path: 'registerId', label: 'Till', type: 'text' },
    ],
  },
  {
    code: 'refund.payout',
    module: 'finance',
    documentKind: 'refund',
    label: 'Refund to a customer',
    fields: [
      ...common,
      { path: 'reasonCode', label: 'Reason', type: 'text' },
      { path: 'methodKind', label: 'How it is paid (cash, mobile money, bank, cheque)', type: 'text' },
      { path: 'source', label: 'What it is owed from (credit note, wallet, receipt)', type: 'text' },
      { path: 'destinationChanged', label: 'Paid somewhere other than the customer\'s recorded details', type: 'boolean' },
      { path: 'customer.id', label: 'Customer', type: 'text' },
    ],
  },
  {
    code: 'credit_adjustment.requested',
    module: 'finance',
    documentKind: 'credit_adjustment',
    label: 'Customer credit given up, added or taken off',
    fields: [
      ...common,
      { path: 'kind', label: 'What it does (waive_excess, wallet_increase, wallet_decrease)', type: 'text' },
      { path: 'reasonCode', label: 'Reason', type: 'text' },
      { path: 'customer.id', label: 'Customer', type: 'text' },
    ],
  },
  {
    code: 'provider.disbursement',
    module: 'finance',
    documentKind: 'provider_operation',
    label: 'Payout through a payment provider',
    fields: [
      ...common,
      { path: 'operation', label: 'Kind of payout (b2c, b2pochi, b2c_topup, reversal, b2b_paybill, b2b_buygoods, tax_remittance)', type: 'text' },
      { path: 'providerId', label: 'Provider', type: 'text' },
    ],
  },
  {
    code: 'po.release',
    module: 'vendors',
    documentKind: 'vendor_po',
    label: 'Purchase order released',
    fields: [
      ...common,
      { path: 'vendor.id', label: 'Vendor', type: 'text' },
      { path: 'categoryId', label: 'Category', type: 'text' },
      { path: 'currency', label: 'Currency', type: 'text' },
      { path: 'noRfq', label: 'Ordered without a request for quotation', type: 'boolean' },
      { path: 'qualificationOverride', label: 'Vendor not qualified; override used', type: 'boolean' },
      { path: 'requiresAdvancePayment', label: 'Needs an advance payment', type: 'boolean' },
    ],
  },
  {
    code: 'rfq.award',
    module: 'vendors',
    documentKind: 'rfq_award',
    label: 'Request for quotation awarded',
    fields: [
      ...common,
      { path: 'vendors', label: 'Number of vendors awarded', type: 'number' },
      { path: 'lines', label: 'Number of lines awarded', type: 'number' },
      { path: 'notLowest', label: 'A vendor who is not the lowest bid was chosen on a line', type: 'boolean' },
    ],
  },
  {
    code: 'vendor.invoice',
    module: 'vendors',
    documentKind: 'vendor_invoice',
    label: 'Supplier invoice sent for approval',
    fields: [
      ...common,
      { path: 'vendor.id', label: 'Vendor', type: 'text' },
      { path: 'matchOverridden', label: 'The check found differences and they were accepted', type: 'boolean' },
      { path: 'isAdvance', label: 'An advance (proforma) invoice', type: 'boolean' },
      { path: 'currency', label: 'Currency', type: 'text' },
    ],
  },
  {
    code: 'vendor.payment',
    module: 'vendors',
    documentKind: 'vendor_payment',
    label: 'Payment voucher sent for approval',
    fields: [
      ...common,
      { path: 'vendor.id', label: 'Vendor', type: 'text' },
      { path: 'payee.type', label: 'Kind of payee, when not a supplier (employee, authority, custodian, other)', type: 'text' },
      { path: 'payee.name', label: 'Name of the payee, when not a supplier', type: 'text' },
      { path: 'voucherKind', label: 'What it pays (invoices, on account, advance)', type: 'text' },
      { path: 'methodKind', label: 'How it is paid (cash, mobile money, bank, cheque)', type: 'text' },
      { path: 'currency', label: 'Currency', type: 'text' },
    ],
  },
  {
    code: 'vendor.payment_release',
    module: 'vendors',
    documentKind: 'vendor_payment_release',
    label: 'Approved payment ready to be paid',
    fields: [
      ...common,
      { path: 'vendor.id', label: 'Vendor', type: 'text' },
      { path: 'payee.type', label: 'Kind of payee, when not a supplier (employee, authority, custodian, other)', type: 'text' },
      { path: 'voucherKind', label: 'What it pays (invoices, on account, advance)', type: 'text' },
      { path: 'methodKind', label: 'How it is paid (cash, mobile money, bank, cheque)', type: 'text' },
      { path: 'currency', label: 'Currency', type: 'text' },
    ],
  },
  {
    code: 'vendor.advance_payment',
    module: 'vendors',
    documentKind: 'vendor_advance',
    label: 'Advance payment sent for approval',
    fields: [...common, { path: 'vendor.id', label: 'Vendor', type: 'text' }, { path: 'advanceKind', label: 'Kind of advance (supplier, salary, expense)', type: 'text' }, { path: 'payee.id', label: 'Member of staff paid', type: 'text' }, { path: 'currency', label: 'Currency', type: 'text' }],
  },
  {
    code: 'petty_cash.voucher',
    module: 'finance',
    documentKind: 'petty_cash_voucher',
    label: 'Petty cash voucher sent for approval',
    fields: [...common, { path: 'float.id', label: 'Petty cash float', type: 'text' }, { path: 'voucherKind', label: 'What it pays (expense, vendor invoice)', type: 'text' }, { path: 'currency', label: 'Currency', type: 'text' }],
  },
  {
    code: 'stock_adjustment.submitted',
    module: 'inventory',
    documentKind: 'stock_adjustment',
    label: 'Stock adjustment submitted',
    fields: [
      ...common,
      { path: 'quantity', label: 'Quantity change', type: 'number' },
      { path: 'percentOfOnHand', label: 'Change as % of on-hand', type: 'number' },
      { path: 'reasonCode', label: 'Reason', type: 'text' },
    ],
  },
  {
    code: 'customer.credit_limit_changed',
    module: 'sales',
    documentKind: 'customer_credit_limit',
    label: 'Customer credit limit changed',
    fields: [
      ...common,
      { path: 'newLimit', label: 'New limit', type: 'number' },
      { path: 'oldLimit', label: 'Old limit', type: 'number' },
    ],
  },
  {
    code: 'customer_credit_settings.enable_over_limit',
    module: 'sales',
    documentKind: 'customer_credit_settings',
    label: 'Allowing sales beyond available customer credit',
    fields: [...common, { path: 'allowOverCreditLimit', label: 'Allow over-limit sales', type: 'boolean' }],
  },
  {
    code: 'price_list.publish',
    module: 'sales',
    documentKind: 'price_list',
    label: 'Price list published',
    fields: [...common, { path: 'changedLines', label: 'Lines changed', type: 'number' }],
  },
  {
    code: 'discount_rule.publish',
    module: 'sales',
    documentKind: 'discount_rule',
    label: 'Discount rule put in force',
    fields: [
      ...common,
      { path: 'ruleKind', label: 'Kind (line or order)', type: 'text' },
      { path: 'rewardPercent', label: 'Largest percentage given', type: 'number' },
      { path: 'budget', label: 'Budget (0 if none)', type: 'number' },
      { path: 'hasEndDate', label: 'Has an end date', type: 'boolean' },
      { path: 'requiresCoupon', label: 'Needs a coupon code', type: 'boolean' },
      {
        path: 'projectedGiveaway',
        label: 'Projected give-away over the last 90 days of sales (0 if not estimated)',
        type: 'number',
      },
      { path: 'projectedYearly', label: 'Projected give-away over a year', type: 'number' },
      {
        path: 'marginAfterPercent',
        label: 'Margin % on the covered sales after it (0 if unknown)',
        type: 'number',
      },
    ],
  },
  {
    code: 'rebate.settle',
    module: 'sales',
    documentKind: 'rebate_settlement',
    label: 'Rebate paid to a customer',
    fields: [
      ...common,
      { path: 'programCode', label: 'Rebate programme', type: 'text' },
      { path: 'periodKey', label: 'Period', type: 'text' },
      { path: 'basis', label: 'Purchases counted', type: 'number' },
      { path: 'percent', label: 'Rebate % reached', type: 'number' },
    ],
  },
  {
    code: 'price_list.live_change',
    module: 'sales',
    documentKind: 'price_list_change',
    label: 'Price change on a list in force',
    fields: [
      ...common,
      { path: 'changedLines', label: 'Prices changed', type: 'number' },
      { path: 'largestRisePercent', label: 'Largest price rise %', type: 'number' },
      { path: 'largestCutPercent', label: 'Largest price cut %', type: 'number' },
      { path: 'newProducts', label: 'Products newly priced', type: 'number' },
      { path: 'removesPrices', label: 'Stops pricing products', type: 'boolean' },
      { path: 'headerChange', label: 'Changes who or when the list applies', type: 'boolean' },
      { path: 'listKind', label: 'List kind (list or contract)', type: 'text' },
      { path: 'listCode', label: 'List code', type: 'text' },
    ],
  },
];

export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  sales_order: 'Sales orders',
  sales_quote: 'Quotes',
  shift_close: 'Till shift closes',
  credit_note: 'Credit notes',
  crm_campaign: 'Campaigns to customers',
  refund: 'Refunds',
  stock_adjustment: 'Stock adjustments',
  customer_credit_limit: 'Customer credit limits',
  customer_credit_settings: 'Customer credit settings',
  price_list: 'Price lists',
  price_list_change: 'Price changes',
  discount_rule: 'Discount rules',
  rebate_settlement: 'Rebate payments',
  provider_operation: 'Payments sent out through a provider',
  rfq_award: 'Awards of requests for quotation',
  vendor_po: 'Purchase orders',
  vendor_invoice: 'Supplier invoices',
  vendor_payment: 'Vendor payments',
  vendor_payment_release: 'Payment releases',
  vendor_advance: 'Advance payments',
  petty_cash_voucher: 'Petty cash vouchers',
};

export const MODULE_LABELS: Record<string, string> = {
  sales: 'Sales',
  finance: 'Finance',
  inventory: 'Inventory',
  vendors: 'Vendors and payables',
  crm: 'Customer relationships',
};

// The steps one person takes and another approves (see step-triggers.ts) join the list.
TRIGGERS.push(...STEP_TRIGGERS.map(({ code, module, documentKind, label, fields }) => ({ code, module, documentKind, label, fields })));

export function triggerByCode(code: string): TriggerDefinition | undefined {
  return TRIGGERS.find((t) => t.code === code);
}
