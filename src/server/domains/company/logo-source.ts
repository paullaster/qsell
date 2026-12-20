import { sniffImage } from '@/server/domains/media/validation';

/** The largest logo read back from the media provider. The upload itself is held to 2 MB. */
const MAX_BYTES = 2 * 1024 * 1024;
const TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { data: Buffer; at: number }>();

const isRemote = (url: string | null | undefined): url is string => typeof url === 'string' && /^https?:\/\//i.test(url);

/**
 * The company's logo lives with the media provider, so a printout cannot read it from disk: it is fetched once, checked to be a picture,
 * and kept in memory for an hour. Printing is synchronous, so the profile read primes this first and the printout then only looks it up.
 * A logo that cannot be fetched or is not a picture is left out, and the company's name still heads the page.
 */
export async function primeLogo(url: string | null | undefined, fetcher: typeof fetch = fetch, now: number = Date.now()): Promise<void> {
  if (!isRemote(url)) return;
  const have = cache.get(url);
  if (have !== undefined && now - have.at < TTL_MS) return;
  try {
    const res = await fetcher(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return;
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length === 0 || data.length > MAX_BYTES || sniffImage(data) === null) return;
    cache.set(url, { data, at: now });
  } catch {
    // The provider is slow or away: print without the logo this time and try again on the next profile read.
  }
}

/** The logo's bytes if it was primed and is still fresh, else null. */
export function cachedLogo(url: string | null | undefined, now: number = Date.now()): Buffer | null {
  if (!isRemote(url)) return null;
  const have = cache.get(url);
  return have === undefined || now - have.at >= TTL_MS ? null : have.data;
}

/** For tests: forgets everything. */
export function clearLogoCache(): void {
  cache.clear();
}
