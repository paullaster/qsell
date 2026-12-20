import { describe, expect, it } from 'vitest';
import { ageingTable, advanceFilterWords, advanceTable, buildAdvanceFile, isAdvanceFormat } from './advance-export';
import type { AdvanceExportRow } from './advance-service';

const row = (over: Partial<AdvanceExportRow> = {}): AdvanceExportRow => ({ number: 'ADV-2026-00001', kind: 'expense', status: 'paid', payee: 'Wanjiku Mwangi', order: null, currency: 'KES', amount: '10000.00', recovered: '4000.00', writtenOn: '2026-12-10', paidOn: '2026-12-12', deadline: '2026-12-30', reason: 'Travel', ...over });
const filter = { view: 'recovery' as const, search: '', kind: '' as const, from: '', to: '' };

describe('the advance downloads', () => {
  it('makes one row per advance with money as numbers, and totals them when all are in one currency', () => {
    const t = advanceTable([row(), row({ number: 'ADV-2026-00002', amount: '5000.00', recovered: '0.00' })]);
    expect(t.rows[0]).toContain(10000);
    expect(t.rows[0]?.[2]).toBe('In recovery');
    expect(t.totals?.[8]).toBe(15000);
    expect(t.totals?.[10]).toBe(11000);
  });
  it('draws no total across currencies', () => {
    expect(advanceTable([row(), row({ currency: 'USD' })]).totals).toBeUndefined();
  });
  it('says in words what the list was narrowed by', () => {
    expect(advanceFilterWords({ view: 'all', search: '', kind: '', from: '', to: '' })).toBe('All advance payments');
    expect(advanceFilterWords({ ...filter, kind: 'salary', from: '2026-12-01' })).toBe('Advance payments out and not cleared, of kind salary advance, written from 2026-12-01');
  });
  it('accepts only the three formats', () => {
    expect(['csv', 'xlsx', 'pdf', 'docx', null, 3].map(isAdvanceFormat)).toEqual([true, true, true, false, false, false]);
  });
  it('builds a CSV file named for the business, with the header and the rows', async () => {
    const file = await buildAdvanceFile([row()], 'csv', { company: 'Acme', filter, now: new Date('2026-12-20T08:00:00Z'), timeZone: 'Africa/Nairobi', printedAt: '20 Dec 2026' });
    expect(file.mime).toContain('text/csv');
    expect(file.fileName).toMatch(/\.csv$/);
    const text = file.content.toString('utf8');
    expect(text).toContain('Advance no.');
    expect(text).toContain('Wanjiku Mwangi');
  });
  it('builds a PDF and an Excel file too', async () => {
    const input = { company: 'Acme', filter, now: new Date('2026-12-20T08:00:00Z'), timeZone: 'Africa/Nairobi', printedAt: '20 Dec 2026' };
    expect((await buildAdvanceFile([row()], 'pdf', input)).content.subarray(0, 4).toString()).toBe('%PDF');
    expect((await buildAdvanceFile([row()], 'xlsx', input)).content.subarray(0, 2).toString()).toBe('PK');
  });
});

describe('the ageing download', () => {
  const line = { kind: 'expense' as const, holder: 'u1', name: 'Wanjiku Mwangi', currency: 'KES', advances: 2, oldest: 45, d0_30: '1000.00', d31_60: '500.00', d61_90: '0.00', d91_plus: '0.00', total: '1500.00' };
  it('makes a row for each holder with the bands as numbers, and totals them in one currency', () => {
    const t = ageingTable([line, { ...line, name: 'Otieno', total: '200.00', d0_30: '200.00', d31_60: '0.00' }]);
    expect(t.rows[0]).toContain(1500);
    expect(t.totals?.[9]).toBe(1700);
    expect(ageingTable([line, { ...line, currency: 'USD' }]).totals).toBeUndefined();
  });
});
