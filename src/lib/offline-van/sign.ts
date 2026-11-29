'use client';

import { canonicalDoc, type OfflineDoc, type SignedOfflineDoc } from '@/lib/van-sales/offline';

/** Signs a document with the day's key in the browser (HMAC-SHA256 over the same text the server signs), so a change made after it was written is seen. */
export async function signInBrowser(secret: string, doc: OfflineDoc): Promise<SignedOfflineDoc> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(canonicalDoc(doc)));
  return { ...doc, signature: Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, '0')).join('') };
}
