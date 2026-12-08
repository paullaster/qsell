/** Which things belong to a posting group, in the words the screens use. Pure. */
export const POSTING_GROUP_KINDS = ['customer', 'vendor', 'item', 'staff'] as const;
export type PostingGroupKindName = (typeof POSTING_GROUP_KINDS)[number];

export const isPostingGroupKind = (value: unknown): value is PostingGroupKindName => typeof value === 'string' && (POSTING_GROUP_KINDS as readonly string[]).includes(value);

export const POSTING_GROUP_WORDS: Record<PostingGroupKindName, { tab: string; one: string; groupOf: string; maps: string }> = {
  customer: { tab: 'Customers', one: 'customer', groupOf: 'Customer posting group', maps: 'the receivables and deposits accounts' },
  vendor: { tab: 'Vendors', one: 'vendor', groupOf: 'Vendor posting group', maps: 'the payables and related accounts' },
  item: { tab: 'Items', one: 'item', groupOf: 'Item posting group', maps: 'the sales, stock and cost of sales accounts' },
  staff: { tab: 'Staff', one: 'staff member', groupOf: 'Staff posting group', maps: 'the staff debtors control account' },
};
