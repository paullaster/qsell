/**
 * A picture's address must never be a link that stops working. A signed link (S3, Contabo, R2,
 * Google Cloud Storage, Azure) is valid for hours; one saved on a product breaks the day it runs out.
 * These pure helpers recognise such links and turn them into the app's own permanent address.
 */

/** The app's permanent address for a public picture held by a store that has no open address of its own. */
export const PUBLIC_MEDIA_PATH = '/api/media/public/';

const SIGNATURE_PARAMS = [
  'x-amz-signature',
  'x-amz-expires',
  'x-goog-signature',
  'x-goog-expires',
  'x-ms-signature',
] as const;

/** Whether the link carries a signature or an expiry, so it will stop working. */
export function isExpiringUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value, 'https://placeholder.invalid');
  } catch {
    return false;
  }
  const names = new Set([...url.searchParams.keys()].map((name) => name.toLowerCase()));
  if (SIGNATURE_PARAMS.some((name) => names.has(name))) return true;
  // Azure shared-access links and CloudFront-style signed links.
  return (names.has('sig') && names.has('se')) || (names.has('signature') && names.has('expires'));
}

/** The part of a stored key that follows `public/`, taken from a signed link's path; null when it has none. */
export function publicKeyFromSignedUrl(value: string): string | null {
  if (!isExpiringUrl(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const at = url.pathname.indexOf('/public/');
  if (at < 0) return null;
  const rest = url.pathname.slice(at + '/public/'.length);
  return rest === '' ? null : rest;
}

/**
 * The address to hand out for a stored picture link. A signed link becomes the permanent path, and
 * a relative path gets `origin` in front so another website can load it. Anything else is unchanged.
 */
export function stableMediaUrl(value: string, origin: string): string {
  if (value === '') return value;
  const base = origin.replace(/\/+$/, '');
  const rest = publicKeyFromSignedUrl(value);
  if (rest !== null) return `${base}${PUBLIC_MEDIA_PATH}${rest}`;
  if (value.startsWith('/') && !value.startsWith('//')) return `${base}${value}`;
  return value;
}

/**
 * The tenant id in a Contabo public address, from the owner id the store reports. The owner id reads
 * `<tenant id>$<account number>` (some stores add `:<user>`); only the part before either mark belongs in the address.
 */
export function tenantFromOwnerId(ownerId: string): string {
  return ownerId.trim().split(/[$:]/)[0] ?? '';
}
