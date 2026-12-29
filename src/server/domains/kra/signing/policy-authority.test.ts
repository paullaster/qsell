import { describe, expect, it } from 'vitest';
import { KraSigningPolicy } from './policy';

const never = new Proxy({}, { get: () => () => { throw new Error('must not be reached'); } });
const request = { companyId: 'c1', module: 'orders', documentType: 'invoice', customerFlag: null } as never;

function policyFor(authority: string | null) {
  return new KraSigningPolicy(never as never, never as never, never as never, {
    taxAuthorityOf: async () => authority,
  });
}

describe('KRA signing authority gate', () => {
  it.each([[null], ['rra'], ['']])('skips and reaches no other gate when the authority is %j', async (authority) => {
    const decision = await policyFor(authority).decide(request);
    expect(decision.outcome).toBe('skip');
    expect(decision.reason).toBe('AUTHORITY_NOT_KRA');
    expect(decision.gates.map((g) => g.gate)).toEqual(['document', 'authority']);
  });

  it('never signs a proforma, whatever the authority', async () => {
    const decision = await policyFor('kra').decide({ ...(request as object), documentType: 'proforma' } as never);
    expect(decision.reason).toBe('PROFORMA_NEVER_SIGNED');
  });
});
