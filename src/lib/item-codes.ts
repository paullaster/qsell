import type { HsCodeSource } from './hs-code';

/** The customs and tax codes of one item as the item card shows them. Plain data; the readers are in `server/domains/item-card/facts.ts`. */

export type KraRegistrationStatus = 'pending' | 'registered' | 'unconfirmed' | 'failed';

export interface KraRegistration {
  /** Registered for the whole company, or for one branch that acts on its own. */
  scope: 'company' | 'branch';
  branchName: string | null;
  /** The item code KRA gave. Null until KRA has confirmed it. */
  code: string | null;
  status: KraRegistrationStatus;
  /** Why KRA refused it, when it did. */
  problem: string | null;
}

export interface ItemCodes {
  hs: HsCodeSource | null;
  registrations: KraRegistration[];
}

export const KRA_STATUS_WORDS: Record<KraRegistrationStatus, string> = {
  pending: 'Sent to KRA, waiting for the code',
  registered: 'Registered',
  unconfirmed: 'Sent to KRA, the code has not come back yet',
  failed: 'KRA did not accept it',
};
