import { describe, expect, it } from 'vitest';
import { vendorLanding } from './vendor-landing';

describe('vendorLanding', () => {
  it('keeps a page inside the portal', () => {
    expect(vendorLanding('/vendor/invoices?x=1')).toBe('/vendor/invoices?x=1');
  });
  it.each(['/vendor/register', '/vendor/register?a=1', '/vendor/login', '/vendor/login?callbackUrl=%2Fvendor', null, undefined, '', '/admin', '//evil.com', '/vendorx'])(
    'sends %s to the portal home',
    (to) => {
      expect(vendorLanding(to)).toBe('/vendor');
    },
  );
});
