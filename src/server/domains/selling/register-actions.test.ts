import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SellingFilter } from '@/lib/selling-register';

const requirePermission = vi.fn<(key: string) => Promise<string>>();
const held = new Set<string>();
const listOrders = vi.fn<(db: unknown, kind: string, f: SellingFilter, zone: string, me: string, cursor: string | null) => Promise<unknown>>();
const listInvoices = vi.fn<(db: unknown, f: SellingFilter, zone: string, me: string, cursor: string | null) => Promise<unknown>>();
const orderTotals = vi.fn<(db: unknown, kind: string, f: SellingFilter, zone: string, me: string) => Promise<unknown>>();

vi.mock('@/server/domains/access-control/guard', () => ({
  requirePermission: (key: string) => requirePermission(key),
  canPermission: (key: string) => Promise.resolve(held.has(key)),
}));
vi.mock('@/server/db/drizzle/client', () => ({ drizzleDb: {} }));
vi.mock('@/server/kernel/numbering/business-date', () => ({ businessTimeZone: () => 'Africa/Nairobi' }));
vi.mock('./selling-register', () => ({
  listOrders: (db: unknown, kind: string, f: SellingFilter, zone: string, me: string, cursor: string | null) => listOrders(db, kind, f, zone, me, cursor),
  listInvoices: (db: unknown, f: SellingFilter, zone: string, me: string, cursor: string | null) => listInvoices(db, f, zone, me, cursor),
  orderTotals: (db: unknown, kind: string, f: SellingFilter, zone: string, me: string) => orderTotals(db, kind, f, zone, me),
  invoiceTotals: vi.fn(),
}));

import { invoiceRegisterAction, orderRegisterAction, orderRegisterTotalsAction } from './register-actions';

describe('whose documents a list shows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    held.clear();
    requirePermission.mockResolvedValue('user-7');
    listOrders.mockResolvedValue({ rows: [], next: null });
    listInvoices.mockResolvedValue({ rows: [], next: null });
    orderTotals.mockResolvedValue({ count: 0, byCurrency: [] });
  });

  it('shows a person their own, whatever the request says, when they may not see everyone\'s', async () => {
    held.add('sales_orders:read');
    const r = await orderRegisterAction('sales_order', { who: 'all', from: '2026-12-15', to: '2026-12-15' });
    expect(r).toMatchObject({ ok: true, data: { can: { everyone: false } } });
    expect(listOrders.mock.calls[0]?.[2]).toMatchObject({ who: 'mine', from: '2026-12-15' });
    expect(listOrders.mock.calls[0]?.[4]).toBe('user-7');
    expect(requirePermission).toHaveBeenCalledWith('sales_orders:read');
  });

  it('shows everyone\'s only to a person who holds the right to, and only when they ask', async () => {
    held.add('credit_sales:read_all');
    const asked = await orderRegisterAction('credit_sale', { who: 'all' });
    expect(asked).toMatchObject({ ok: true, data: { can: { everyone: true } } });
    expect(listOrders.mock.calls[0]?.[2]).toMatchObject({ who: 'all' });
    await orderRegisterAction('credit_sale', {});
    expect(listOrders.mock.calls[1]?.[2]).toMatchObject({ who: 'mine' });
  });

  it('holds the figures and the invoices to the same scope', async () => {
    await orderRegisterTotalsAction('sales_order', { who: 'all' });
    expect(orderTotals.mock.calls[0]?.[3]).toBe('Africa/Nairobi');
    expect(orderTotals.mock.calls[0]?.[2]).toMatchObject({ who: 'mine' });
    expect(orderTotals.mock.calls[0]?.[4]).toBe('user-7');
    await invoiceRegisterAction({ who: 'all' });
    expect(listInvoices.mock.calls[0]?.[1]).toMatchObject({ who: 'mine' });
    expect(requirePermission).toHaveBeenCalledWith('sales_invoices:read');
  });

  it('reads the request as untrusted: a made-up kind, a made-up choice and a very long cursor are not believed', async () => {
    expect(await orderRegisterAction('web_shop', {})).toEqual({ ok: false, error: 'That list is not known.' });
    await orderRegisterAction('sales_order', { payment: 'free', sort: 'random', cursor: 'x'.repeat(1000) });
    expect(listOrders.mock.calls[0]?.[2]).toMatchObject({ payment: '', sort: 'newest' });
    expect(listOrders.mock.calls[0]?.[5]).toBeNull();
  });

  it('says a failure in words and never the internal error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    listOrders.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.1'));
    expect(await orderRegisterAction('sales_order', {})).toEqual({ ok: false, error: 'The list could not be loaded. Please try again.' });
  });
});
