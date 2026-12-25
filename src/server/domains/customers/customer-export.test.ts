import { describe, expect, it } from 'vitest';
import { EMPTY_CUSTOMER_FILTER } from '@/lib/customer-register';
import { buildCustomerFile, customerFilterWords, customerTable } from './customer-export';
import type { CustomerListRow } from './customer-register';

const row = (over: Partial<CustomerListRow> = {}): CustomerListRow => ({
  id: '1',
  number: 'C000000905',
  name: 'Fr. Elphas',
  email: null,
  phone: '0725798809',
  city: null,
  buyerKraPin: null,
  profile: null,
  accountType: 'credit',
  blocked: 'none',
  isActive: true,
  isWalkIn: false,
  transmitInvoicesToKra: true,
  balance: 24500,
  creditLimit: 30000,
  paymentTermDays: 30,
  createdAt: '2026-12-01T10:00:00.000Z',
  overLimit: false,
  ...over,
});

describe('customer download', () => {
  it('leaves a missing value empty and never writes a stand-in', () => {
    const t = customerTable([row()], 'Africa/Nairobi');
    const cells = t.rows[0] ?? [];
    expect(cells[4]).toBe('');
    expect(cells[5]).toBe('');
    expect(cells[6]).toBe('');
    expect(cells[7]).toBe('');
    expect(JSON.stringify(t)).not.toMatch(/N\/A|Not given|Unknown|None"/);
  });

  it('gives a cash customer no credit limit or terms, and keeps money as numbers', () => {
    const t = customerTable([row({ accountType: 'cash', creditLimit: 0, paymentTermDays: 0, balance: 0 })], 'Africa/Nairobi');
    expect(t.rows[0]?.[10]).toBeNull();
    expect(t.rows[0]?.[11]).toBeNull();
    expect(typeof t.rows[0]?.[12]).toBe('number');
  });

  it('totals the limit and the balance over every row', () => {
    const t = customerTable([row(), row({ id: '2', balance: 500, creditLimit: 1000 })], 'Africa/Nairobi');
    expect(t.totals?.[10]).toBe(31000);
    expect(t.totals?.[12]).toBe(25000);
  });

  it('states in words what the list was narrowed by', () => {
    expect(customerFilterWords(EMPTY_CUSTOMER_FILTER, {})).toBe('All customers');
    const words = customerFilterWords({ ...EMPTY_CUSTOMER_FILTER, accountType: 'credit', owing: true, createdFrom: '2026-01-01' }, { group: 'Wholesale' });
    expect(words).toContain('credit accounts');
    expect(words).toContain('in group Wholesale');
    expect(words).toContain('owing money');
    expect(words).toContain('opened from 2026-01-01');
  });

  it('builds a CSV that holds every customer given and the filter in its heading', async () => {
    const file = await buildCustomerFile([row(), row({ id: '2', number: 'C000000906', name: 'Mary' })], 'csv', {
      company: 'SM Engineering',
      filter: { ...EMPTY_CUSTOMER_FILTER, owing: true },
      names: {},
      now: new Date('2026-12-23T08:00:00Z'),
      timeZone: 'Africa/Nairobi',
      printedAt: '23 Dec 2026',
    });
    const text = file.content.toString('utf8');
    expect(file.mime).toContain('text/csv');
    expect(file.fileName).toMatch(/customers/);
    expect(text).toContain('C000000905');
    expect(text).toContain('C000000906');
    expect(text).toContain('owing money');
  });
});
