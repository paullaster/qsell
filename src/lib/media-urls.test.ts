import { describe, expect, it } from 'vitest';
import { isExpiringUrl, publicKeyFromSignedUrl, stableMediaUrl, tenantFromOwnerId } from './media-urls';

const signed =
  'https://usc1.contabostorage.com/noels-deliveries/qsell/public/product/a-b.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=86400&X-Amz-Signature=abc';

describe('expiring links', () => {
  it('recognises signed links of the common stores', () => {
    expect(isExpiringUrl(signed)).toBe(true);
    expect(isExpiringUrl('https://s.example/a.jpg?X-Goog-Signature=1')).toBe(true);
    expect(isExpiringUrl('https://s.example/a.jpg?sv=1&se=2026&sig=x')).toBe(true);
  });
  it('leaves plain links alone', () => {
    expect(isExpiringUrl('https://cdn.example/a.jpg?w=300')).toBe(false);
    expect(isExpiringUrl('/api/media/public/product/a.jpg')).toBe(false);
    expect(isExpiringUrl('not a url')).toBe(false);
  });
});

describe('stableMediaUrl', () => {
  it('turns a signed link into the permanent path on the given origin', () => {
    expect(publicKeyFromSignedUrl(signed)).toBe('product/a-b.jpg');
    expect(stableMediaUrl(signed, 'https://qsell.example/')).toBe(
      'https://qsell.example/api/media/public/product/a-b.jpg',
    );
  });
  it('puts the origin in front of a relative path and keeps other links', () => {
    expect(stableMediaUrl('/api/media/public/product/a.jpg', 'https://q.test')).toBe(
      'https://q.test/api/media/public/product/a.jpg',
    );
    expect(stableMediaUrl('https://cdn.example/a.jpg', 'https://q.test')).toBe('https://cdn.example/a.jpg');
    expect(stableMediaUrl('', 'https://q.test')).toBe('');
  });
  it('does not guess when a signed link has no public folder', () => {
    const other = 'https://s.example/b/private/x.jpg?X-Amz-Signature=1';
    expect(stableMediaUrl(other, 'https://q.test')).toBe(other);
  });
});

describe('tenantFromOwnerId', () => {
  it('keeps only the tenant id, not the account number or the user', () => {
    expect(tenantFromOwnerId('f623f3c5a07b43c49ff3f0694278d977$15543321')).toBe('f623f3c5a07b43c49ff3f0694278d977');
    expect(tenantFromOwnerId('abc123:someone')).toBe('abc123');
    expect(tenantFromOwnerId(' abc123 ')).toBe('abc123');
    expect(tenantFromOwnerId('')).toBe('');
  });
});
