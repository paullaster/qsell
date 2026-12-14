import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, required } from '@/lib/values';
import { supplierStatementAddsUp } from '@/lib/vendor-statement';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('the supplier statement (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  const ctx = () => ({
    companyId,
    actor: { type: 'user' as const, id: 'staff-1' },
    origin: { surface: 't', action: 'a' },
  });

  const vendor = async () =>
    (
      await c.vendors.createByStaff(
        ctx(),
        {
          legalName: `Statement ${randomUUID().slice(0, 5)}`,
          tradingName: '',
          vendorType: 'company',
          taxId: `ST${randomUUID().slice(0, 8).toUpperCase()}`,
          email: 'st@statement.test',
          phone: '',
          country: '',
          paymentTermDays: '30',
          currency: '',
          approvedExpenseVendor: false,
          notes: '',
        },
        false,
      )
    ).id;
  const entry = async (
    vendorId: string,
    type: 'invoice' | 'payment' | 'credit_memo',
    amount: string,
    postingDate: string,
    over: { remaining?: string; dueDate?: string; currency?: string; no?: string } = {},
  ) => {
    await db
      .insert(schema.vendorLedgerEntries)
      .values({
        companyId,
        vendorId,
        documentType: type,
        documentNo: over.no ?? `D-${randomUUID().slice(0, 6)}`,
        amount,
        remainingAmount: over.remaining ?? '0',
        currency: over.currency ?? 'KES',
        postingDate,
        dueDate: over.dueDate ?? null,
      });
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    c = (await import('@/server/di/container')).getContainer();
    const [co] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'SS',
        tradingName: 'SS',
        email: 'ss@ss.test',
        phone: '1',
        streetAddress: 's',
        city: 'c',
        countyOrState: 'x',
        postalCode: '1',
        kraPin: 'P',
      })
      .returning();
    companyId = required(co).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
  });

  it('carries the balance forward, lists the period oldest first and ends on what is owed', async () => {
    const v = await vendor();
    await entry(v, 'invoice', '300.00', '2026-10-01');
    await entry(v, 'invoice', '1000.00', '2026-11-20', {
      remaining: '1000.00',
      dueDate: '2026-12-05',
    });
    await entry(v, 'payment', '-400.00', '2026-12-02', { no: 'PV-1' });
    await entry(v, 'invoice', '500.00', '2026-12-10', {
      remaining: '500.00',
      dueDate: '2027-01-10',
    });
    const found = required(
      await c.payablesReports.supplierStatement(companyId, v, {
        from: '2026-12-01',
        to: '2026-12-31',
        asOf: '2026-12-14',
      }),
    );
    const s = found.statement;
    expect(s).toMatchObject({
      currency: 'KES',
      openingBalance: '1300.00',
      totalCharges: '500.00',
      totalPayments: '400.00',
      closingBalance: '1400.00',
      statementDate: '2026-12-14',
    });
    expect(s.lines.map((l) => [l.kind, l.balance, l.open])).toEqual([
      ['Payment', '900.00', ''],
      ['Invoice', '1400.00', '500.00'],
    ]);
    expect(supplierStatementAddsUp(s)).toBe(true);
    expect(s.ageing.find((b) => b.label === '1–30 days late')).toMatchObject({
      amount: '1000.00',
      count: 1,
    });
    expect(s.ageing.find((b) => b.label === 'Not yet due')).toMatchObject({
      amount: '500.00',
      count: 1,
    });
  });

  it('never mixes currencies or vendors, and says which currencies there are', async () => {
    const v = await vendor();
    const other = await vendor();
    await entry(v, 'invoice', '100.00', '2026-12-01');
    await entry(v, 'invoice', '50.00', '2026-12-02', { currency: 'USD' });
    await entry(other, 'invoice', '999.00', '2026-12-03');
    const kes = required(
      await c.payablesReports.supplierStatement(companyId, v, {
        currency: 'KES',
        asOf: '2026-12-14',
      }),
    );
    expect(kes.currencies.sort()).toEqual(['KES', 'USD']);
    expect(kes.statement.closingBalance).toBe('100.00');
    const usd = required(
      await c.payablesReports.supplierStatement(companyId, v, {
        currency: 'USD',
        asOf: '2026-12-14',
      }),
    );
    expect(usd.statement.closingBalance).toBe('50.00');
    const unknown = required(
      await c.payablesReports.supplierStatement(companyId, v, {
        currency: 'XXX',
        asOf: '2026-12-14',
      }),
    );
    expect(unknown.statement.currency).toBe('KES');
  });

  it('shows a credit balance with a minus sign, and answers nothing for another company’s vendor', async () => {
    const v = await vendor();
    await entry(v, 'payment', '-250.00', '2026-12-01');
    expect(
      required(await c.payablesReports.supplierStatement(companyId, v, { asOf: '2026-12-14' }))
        .statement.closingBalance,
    ).toBe('-250.00');
    expect(
      await c.payablesReports.supplierStatement(randomUUID(), v, { asOf: '2026-12-14' }),
    ).toBeNull();
  });

  it('refuses to list a period longer than the limit, and still gives the figures', async () => {
    const v = await vendor();
    await entry(v, 'invoice', '10.00', '2026-12-01');
    await entry(v, 'invoice', '20.00', '2026-12-02');
    const found = required(
      await c.payablesReports.supplierStatement(companyId, v, { asOf: '2026-12-14' }, 1),
    );
    expect(found).toMatchObject({ truncated: true, count: 2 });
    expect(found.statement.lines).toHaveLength(0);
  });

  it('keeps a vendor with nothing posted to an empty statement', async () => {
    const v = await vendor();
    const found = required(
      await c.payablesReports.supplierStatement(companyId, v, { asOf: '2026-12-14' }),
    );
    expect(found.statement).toMatchObject({
      currency: '',
      openingBalance: '0.00',
      closingBalance: '0.00',
    });
    expect(found.statement.lines).toHaveLength(0);
  });
});
