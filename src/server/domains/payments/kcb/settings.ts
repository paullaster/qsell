import { asRecord } from '@/lib/values';
import { engineSettings, type EngineSettings } from '../engine/settings';
import type { KcbSignatureAlgorithm } from './signature';

export type KcbVerificationMode = 'confirmed_only' | 'signature_and_ip';

export interface KcbBuniSettings extends EngineSettings {
  ipn: {
    signatureAlgorithm: KcbSignatureAlgorithm;
    /** off: a person places the payment. by_customer_number: put it on the customer whose number was given as the reference. */
    autoAllocate: 'off' | 'by_customer_number';
    /**
     * confirmed_only (the default): a payment is counted only after KCB's own query or an uploaded bank statement confirms it.
     * signature_and_ip: a notice with a valid KCB signature from an allowed sender address is counted at once.
     */
    verification: KcbVerificationMode;
  };
  /** Where access tokens are asked for. Either the provider's own API address, or an address of its own. */
  auth: {
    sameAsApi: boolean;
    /** Used only when sameAsApi is false: an https address with no path. */
    baseUrl: string;
  };
}

export function kcbBuniSettings(raw: unknown): KcbBuniSettings {
  const ipn = asRecord(asRecord(raw).ipn);
  const auth = asRecord(asRecord(raw).auth);
  return {
    ...engineSettings(raw),
    ipn: {
      signatureAlgorithm: ipn.signatureAlgorithm === 'RSA-SHA512' ? 'RSA-SHA512' : 'RSA-SHA256',
      autoAllocate: ipn.autoAllocate === 'by_customer_number' ? 'by_customer_number' : 'off',
      verification: ipn.verification === 'signature_and_ip' ? 'signature_and_ip' : 'confirmed_only',
    },
    auth: { sameAsApi: auth.sameAsApi !== false, baseUrl: plainHttpsAddress(auth.baseUrl) },
  };
}

export const KCB_TOKEN_PATH = '/oauth2/token';

/** An https address without credentials, query or fragment, no trailing slash; anything else is empty. */
export function plainHttpsAddress(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** The token address: the auth base address (the provider's API address unless the provider says otherwise) plus /oauth2/token. */
export function kcbTokenUrl(apiBaseUrl: string, settings: unknown): string {
  const { auth } = kcbBuniSettings(settings);
  const base = !auth.sameAsApi && auth.baseUrl !== '' ? auth.baseUrl : apiBaseUrl;
  return `${base.replace(/\/+$/, '')}${KCB_TOKEN_PATH}`;
}
