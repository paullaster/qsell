import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyKcbSignature } from './signature';

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const body = '{"transactionReference":"FT1","transactionAmount":"100.00"}';
const signed = (text: string, alg: 'sha256' | 'sha512' = 'sha256') => sign(alg, Buffer.from(text), pair.privateKey).toString('base64');

describe('KCB Buni notification: the signature', () => {
  it('accepts the signature of exactly this body', () => {
    expect(verifyKcbSignature({ rawText: body, signature: signed(body), publicKeyPem: publicPem, algorithm: 'RSA-SHA256' })).toEqual({ ok: true });
  });

  it('accepts SHA-512 when the provider is set to it, and refuses it when it is not', () => {
    expect(verifyKcbSignature({ rawText: body, signature: signed(body, 'sha512'), publicKeyPem: publicPem, algorithm: 'RSA-SHA512' }).ok).toBe(true);
    expect(verifyKcbSignature({ rawText: body, signature: signed(body, 'sha512'), publicKeyPem: publicPem, algorithm: 'RSA-SHA256' })).toMatchObject({ ok: false, code: 'BAD_SIGNATURE' });
  });

  it('refuses a body that was changed by one character, even a space', () => {
    expect(verifyKcbSignature({ rawText: body.replace('100.00', '900.00'), signature: signed(body), publicKeyPem: publicPem, algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'BAD_SIGNATURE' });
    expect(verifyKcbSignature({ rawText: `${body} `, signature: signed(body), publicKeyPem: publicPem, algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'BAD_SIGNATURE' });
  });

  it('refuses a signature made with another key', () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const forged = sign('sha256', Buffer.from(body), other.privateKey).toString('base64');
    expect(verifyKcbSignature({ rawText: body, signature: forged, publicKeyPem: publicPem, algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'BAD_SIGNATURE' });
  });

  it.each([null, '', '   ', 'not base64!!', 'A'.repeat(3000)])('refuses a missing or unreadable header (%s)', (signature) => {
    expect(verifyKcbSignature({ rawText: body, signature, publicKeyPem: publicPem, algorithm: 'RSA-SHA256' })).toMatchObject({ ok: false, code: 'NO_SIGNATURE' });
  });

  it('refuses everything when no key is saved', () => {
    expect(verifyKcbSignature({ rawText: body, signature: signed(body), publicKeyPem: null, algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'NO_KEY' });
    expect(verifyKcbSignature({ rawText: body, signature: signed(body), publicKeyPem: '  ', algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'NO_KEY' });
  });

  it('says so when the saved key cannot be read, and never throws', () => {
    expect(verifyKcbSignature({ rawText: body, signature: signed(body), publicKeyPem: 'garbage', algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'KEY_UNREADABLE' });
  });

  it('refuses keys that are not RSA or are too short', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
    expect(verifyKcbSignature({ rawText: body, signature: signed(body), publicKeyPem: ec, algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'KEY_UNREADABLE' });
    const short = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const shortPem = short.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const sig = sign('sha256', Buffer.from(body), short.privateKey).toString('base64');
    expect(verifyKcbSignature({ rawText: body, signature: sig, publicKeyPem: shortPem, algorithm: 'RSA-SHA256' })).toMatchObject({ code: 'KEY_UNREADABLE' });
  });
});
