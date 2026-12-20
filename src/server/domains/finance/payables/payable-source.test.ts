import { describe, expect, it } from 'vitest';
import { FinanceError } from '../errors';
import { PayableSourceRegistry, manualSource, type PayableSource } from './payable-source';

const fake = (type: string, payeeTypes: PayableSource['payeeTypes']): PayableSource => ({ type, label: type, payeeTypes, verify: () => Promise.resolve([]) });

describe('payable sources', () => {
  it('refuses two sources of one name', () => {
    const registry = new PayableSourceRegistry().register(fake('a', ['employee']));
    expect(() => registry.register(fake('a', ['other']))).toThrow(/already registered/);
  });

  it('says in words when a kind of payment is not set up', () => {
    expect(() => new PayableSourceRegistry().get('payroll')).toThrow(FinanceError);
  });

  it('offers a screen only the sources that may pay that kind of payee', () => {
    const registry = new PayableSourceRegistry().register(fake('claim', ['employee'])).register(fake('tax', ['authority'])).register(manualSource);
    expect(registry.forPayee('employee').map((s) => s.type)).toEqual(['claim', 'manual']);
    expect(registry.forPayee('authority').map((s) => s.type)).toEqual(['tax', 'manual']);
    expect(registry.forPayee('vendor')).toEqual([]);
  });
});

/** A stand-in for the transaction that answers every account lookup with the rows given. */
const tx = (rows: unknown[]) => ({ select: () => ({ from: () => ({ where: () => Promise.resolve(rows) }) }) }) as never;
const payee = { type: 'employee' as const, ref: null, name: 'Wanjiru' };
const claim = (over: Partial<Parameters<typeof manualSource.verify>[3][number]> = {}) => ({ sourceType: 'manual', sourceId: null, description: 'Mileage claim', amount: '1500.00', glAccountId: 'acc-1', ...over });
const open = { type: 'posting', blocked: false, direct: true, source: 'manual' };

describe('a payment written by Finance', () => {
  it('passes a line charged to an open posting account', async () => {
    const out = await manualSource.verify(tx([open]), 'co', payee, [claim()], null);
    expect(out).toEqual([{ description: 'Mileage claim', amount: '1500.00', glAccountId: 'acc-1' }]);
  });

  it('names the line that has no account', async () => {
    await expect(manualSource.verify(tx([open]), 'co', payee, [claim(), claim({ glAccountId: null })], null)).rejects.toThrow(/Line 2: choose the account/);
  });

  it('refuses an account that is not the company’s, is blocked, or is a control account', async () => {
    for (const row of [undefined, { ...open, blocked: true }, { ...open, type: 'heading' }, { ...open, direct: false }, { ...open, source: 'engine_only' }]) {
      await expect(manualSource.verify(tx(row === undefined ? [] : [row]), 'co', payee, [claim()], null)).rejects.toThrow(/cannot be charged directly/);
    }
  });

  it('asks what the payment is for', async () => {
    await expect(manualSource.verify(tx([open]), 'co', payee, [claim({ description: ' a ' })], null)).rejects.toThrow(/say what the payment is for/);
  });
});
