import { afterEach, describe, expect, it, vi } from 'vitest';
import { cachedLogo, clearLogoCache, primeLogo } from './logo-source';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const answer = (data: Buffer, ok = true) => vi.fn(() => Promise.resolve({ ok, arrayBuffer: () => Promise.resolve(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) } as unknown as Response));
afterEach(clearLogoCache);

describe('the company logo held by the media provider', () => {
  it('is fetched once, kept in memory, and then found by a printout', async () => {
    const fetcher = answer(PNG);
    await primeLogo('https://cdn.example.test/logo.png', fetcher);
    expect(cachedLogo('https://cdn.example.test/logo.png')?.length).toBe(PNG.length);
    await primeLogo('https://cdn.example.test/logo.png', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('is fetched again after an hour', async () => {
    const fetcher = answer(PNG);
    const t = 1_000_000;
    await primeLogo('https://cdn.example.test/a.png', fetcher, t);
    expect(cachedLogo('https://cdn.example.test/a.png', t + 59 * 60_000)).not.toBeNull();
    expect(cachedLogo('https://cdn.example.test/a.png', t + 61 * 60_000)).toBeNull();
    await primeLogo('https://cdn.example.test/a.png', fetcher, t + 61 * 60_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('leaves out anything that is not a picture, an error answer, a failure, or a logo of an old local address', async () => {
    await primeLogo('https://cdn.example.test/page.html', answer(Buffer.from('<html>not a picture</html>')));
    expect(cachedLogo('https://cdn.example.test/page.html')).toBeNull();
    await primeLogo('https://cdn.example.test/gone.png', answer(PNG, false));
    expect(cachedLogo('https://cdn.example.test/gone.png')).toBeNull();
    await primeLogo('https://cdn.example.test/down.png', vi.fn(() => Promise.reject(new Error('offline'))));
    expect(cachedLogo('https://cdn.example.test/down.png')).toBeNull();
    const fetcher = answer(PNG);
    await primeLogo('/api/company/logo/logo-1.png', fetcher);
    await primeLogo(null, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(cachedLogo('/api/company/logo/logo-1.png')).toBeNull();
  });
  it('refuses a logo larger than a logo may be', async () => {
    await primeLogo('https://cdn.example.test/big.png', answer(Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)])));
    expect(cachedLogo('https://cdn.example.test/big.png')).toBeNull();
  });
});
