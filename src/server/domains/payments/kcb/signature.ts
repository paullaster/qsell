import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { has } from '@/lib/values';

export type KcbSignatureAlgorithm = 'RSA-SHA256' | 'RSA-SHA512';

export type KcbSignatureCheck = { ok: true } | { ok: false; code: 'NO_KEY' | 'KEY_UNREADABLE' | 'NO_SIGNATURE' | 'BAD_SIGNATURE'; reason: string };

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * KCB signs every notification and sends the signature in the `Signature` header (base64). The check is made on the exact text that
 * arrived, with the public key KCB gave for this organisation (a public key or a certificate, PEM). A key that is not RSA, or is
 * shorter than 2048 bits, is refused rather than trusted.
 */
export function verifyKcbSignature(input: { rawText: string; signature: string | null; publicKeyPem: string | null; algorithm: KcbSignatureAlgorithm }): KcbSignatureCheck {
  if (!has(input.publicKeyPem) || !has(input.publicKeyPem.trim())) return { ok: false, code: 'NO_KEY', reason: 'KCB\'s public key is not saved on this provider, so the signature cannot be checked.' };
  const sig = (input.signature ?? '').trim();
  if (!has(sig) || sig.length > 2048 || !BASE64.test(sig)) return { ok: false, code: 'NO_SIGNATURE', reason: 'The notification has no readable Signature header.' };
  const opened = openKcbPublicKey(input.publicKeyPem);
  if (!opened.ok) return opened;
  const key = opened.key;
  const good = (() => {
    try {
      return verify(input.algorithm === 'RSA-SHA512' ? 'sha512' : 'sha256', Buffer.from(input.rawText, 'utf8'), key, Buffer.from(sig, 'base64'));
    } catch {
      return false;
    }
  })();
  return good ? { ok: true } : { ok: false, code: 'BAD_SIGNATURE', reason: 'The signature does not match the notification.' };
}

/** Opens the key saved for KCB: RSA, at least 2048 bits. The same check is made when it is saved and every time it is used. */
export function openKcbPublicKey(pem: string): { ok: true; key: KeyObject } | { ok: false; code: 'KEY_UNREADABLE'; reason: string } {
  let key: KeyObject;
  try {
    key = createPublicKey(pem);
  } catch {
    return { ok: false, code: 'KEY_UNREADABLE', reason: 'KCB\'s public key cannot be read. Paste the whole PEM, including its BEGIN and END lines.' };
  }
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    return { ok: false, code: 'KEY_UNREADABLE', reason: 'The saved key is not an RSA key of at least 2048 bits.' };
  }
  return { ok: true, key };
}
