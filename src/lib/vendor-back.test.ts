import { describe, expect, it } from 'vitest';
import { backFromVendor, vendorCardHref } from './vendor-back';

describe('the way back from a vendor card', () => {
  it('leads to the list the card was opened from', () => {
    expect(backFromVendor('review')).toEqual({ href: '/admin/vendors/review', label: 'Review queue' });
    expect(backFromVendor('bank-changes').href).toBe('/admin/vendors/bank-changes');
  });
  it('leads to the vendor list when nothing, or something unknown, is given', () => {
    expect(backFromVendor(undefined).href).toBe('/admin/vendors');
    expect(backFromVendor('https://evil.example').href).toBe('/admin/vendors');
    expect(backFromVendor('toString').href).toBe('/admin/vendors');
    expect(backFromVendor('__proto__').href).toBe('/admin/vendors');
  });
  it('writes the origin into the card address', () => {
    expect(vendorCardHref('abc', 'review')).toBe('/admin/vendors/abc?from=review');
    expect(vendorCardHref('abc')).toBe('/admin/vendors/abc');
  });
});
