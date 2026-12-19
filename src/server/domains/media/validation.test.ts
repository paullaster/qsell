import { describe, expect, it } from 'vitest';
import { parseExternalUrl } from './validation';
describe('parseExternalUrl with signed links', () => {
  it('refuses a link that will expire and accepts a plain one', () => {
    expect(parseExternalUrl('https://s.example/a.jpg?X-Amz-Signature=1&X-Amz-Expires=60')).toBeNull();
    expect(parseExternalUrl('https://s.example/a.jpg')).toBe('https://s.example/a.jpg');
  });
});
