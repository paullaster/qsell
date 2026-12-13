/**
 * Where a person was when they opened a vendor's card. The list they came from puts its name in the address (`?from=review`) so the
 * card's way back leads to that list, and a reload or a shared link keeps it. Only the names below are believed; anything else
 * means the vendor list.
 */
const ORIGINS = {
  review: { href: '/admin/vendors/review', label: 'Review queue' },
  prequalification: { href: '/admin/vendors/prequalification', label: 'Prequalification' },
  expiring: { href: '/admin/vendors/expiring', label: 'Expiring documents' },
  'bank-changes': { href: '/admin/vendors/bank-changes', label: 'Bank changes' },
} as const;

export type VendorOrigin = keyof typeof ORIGINS;

const LIST = { href: '/admin/vendors', label: 'All vendors' } as const;

const isOrigin = (v: string): v is VendorOrigin => Object.hasOwn(ORIGINS, v);

/** The way back from a vendor's card: the list it was opened from, or the vendor list. */
export function backFromVendor(from: string | undefined): { href: string; label: string } {
  return from !== undefined && isOrigin(from) ? ORIGINS[from] : LIST;
}

/** The address of a vendor's card, remembering the list it is opened from. */
export function vendorCardHref(id: string, from: VendorOrigin | null = null): string {
  return from === null ? `/admin/vendors/${id}` : `/admin/vendors/${id}?from=${from}`;
}
