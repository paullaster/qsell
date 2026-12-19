import { asRecord } from '@/lib/values';
import { engineSettings, type EngineSettings } from '../engine/settings';
import type { KcbSignatureAlgorithm } from './signature';

export interface KcbBuniSettings extends EngineSettings {
  ipn: {
    signatureAlgorithm: KcbSignatureAlgorithm;
    /** off: a person places the payment. by_customer_number: put it on the customer whose number was given as the reference. */
    autoAllocate: 'off' | 'by_customer_number';
  };
}

export function kcbBuniSettings(raw: unknown): KcbBuniSettings {
  const ipn = asRecord(asRecord(raw).ipn);
  return {
    ...engineSettings(raw),
    ipn: {
      signatureAlgorithm: ipn.signatureAlgorithm === 'RSA-SHA512' ? 'RSA-SHA512' : 'RSA-SHA256',
      autoAllocate: ipn.autoAllocate === 'by_customer_number' ? 'by_customer_number' : 'off',
    },
  };
}
