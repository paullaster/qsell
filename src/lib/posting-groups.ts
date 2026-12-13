/** Which things belong to a posting group, in the words the screens use. Pure. */
export const POSTING_GROUP_KINDS = ['customer', 'vendor', 'item', 'staff', 'bank_account', 'payment_method'] as const;
export type PostingGroupKindName = (typeof POSTING_GROUP_KINDS)[number];

export const isPostingGroupKind = (value: unknown): value is PostingGroupKindName => typeof value === 'string' && (POSTING_GROUP_KINDS as readonly string[]).includes(value);

export const POSTING_GROUP_WORDS: Record<PostingGroupKindName, { tab: string; one: string; groupOf: string; maps: string }> = {
  customer: { tab: 'Customers', one: 'customer', groupOf: 'Customer posting group', maps: 'the receivables and deposits accounts' },
  vendor: { tab: 'Vendors', one: 'vendor', groupOf: 'Vendor posting group', maps: 'the payables and related accounts' },
  item: { tab: 'Items', one: 'item', groupOf: 'Item posting group', maps: 'the sales, stock and cost of sales accounts' },
  staff: { tab: 'Staff', one: 'staff member', groupOf: 'Staff posting group', maps: 'the staff debtors control account' },
  bank_account: { tab: 'Bank accounts', one: 'bank or cash account', groupOf: 'Bank posting group', maps: 'the charges and count difference accounts' },
  payment_method: { tab: 'Payment methods', one: 'payment method', groupOf: 'Bank posting group', maps: 'the cash, bank and cheques-in-clearing accounts' },
};
