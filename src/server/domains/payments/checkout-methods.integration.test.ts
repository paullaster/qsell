import { booksStart } from '@/server/testing/books-start';
import { testCustomerId } from '@/server/testing/order-customer';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';

import { has, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type { FinanceServices } from '@/server/domains/finance';
import type { PaymentService } from './service';
import type { FinanceContext } from '@/server/domains/finance/errors';
import type { BranchRow } from '@/server/db/drizzle/schema';

/**
 * A customer paying at checkout goes through the payment method of the order's branch: the
 * provider's credentials are used, and the order is pinned to the method so the books post to
 * its bank account and G/L account.   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('checkout through payment methods (database)', () => {
  type Db = DrizzleDb;
  let db: Db;
  let schema: typeof mod_server_db_drizzle_schema;
  let fin: FinanceServices;
  let service: PaymentService;
  let companyId: string;
  let ctx: FinanceContext;
  let branchA: BranchRow;
  let branchB: BranchRow;
  let providerId: string;
  let methodA: string;
  let methodB: string;
  const seen: { creds: Record<string, string>; baseUrl: string; phone: string }[] = [];
  const run = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;

  const order = async (branchId: string) => {
    seq += 1;
    const id = `co_${run}_${seq}`;
    await db.execute(sql`INSERT INTO orders (currency, id, order_number, user_id, branch_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, payment_method, payment_status, trade_customer_id)
      VALUES ('KES', ${id}, ${`CO-${run}-${seq}`}, 'u', ${branchId}::uuid, 'n', 'e@x.io', '254700000001', '{"street":"s","city":"c","countyOrState":"x","country":"k"}'::jsonb, 100, 16, 0, 116, 'mpesa_daraja', 'pending', ${await testCustomerId(db)}::uuid)`);
    return { id, number: `CO-${run}-${seq}` };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    const { PaymentService } = await import('./service');
    const { PaymentRegistry } = await import('./registry');
    const c = getContainer();
    fin = c.finance;
    // The provider's own adapter is replaced by one that only records what it was given.
    const fake = {
      code: 'mpesa_daraja' as const,
      capabilities: ['collect'] as const,
      initiate(input: { customerPhone: string }, creds: Record<string, string>, _settings: unknown, baseUrl: string) {
        seen.push({ creds, baseUrl, phone: input.customerPhone });
        return Promise.resolve({ status: 'pending' as const, providerReference: 'CHK1', customerMessage: 'STK sent' });
      },
      handleCallback() {
        return Promise.resolve({ ok: true, status: 'successful' as const });
      },
      testConnection() {
        return Promise.resolve({ ok: true, message: 'ok' });
      },
    };
    service = new PaymentService(db, new PaymentRegistry([fake]));
    const [company] = await db.insert(schema.companySettings).values({ legalName: 'CK', tradingName: 'CK', email: 'a@b.c', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P', publicBaseUrl: 'https://shop.example' }).returning();
    companyId = company.id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    ctx = { companyId, actor: { type: 'user', id: 'tester' }, origin: { surface: 'test', action: 'run' } };
    await fin.setup.applyTemplate(ctx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
    [branchA, branchB] = await Promise.all(['A', 'B'].map(async (n) => (await db.insert(schema.branches).values({ companyId, code: `CK${run}${n}`, name: `Branch ${n}`, isDefault: false }).returning())[0]));
    providerId = (await fin.paymentProviders.create(ctx, { providerCode: 'mpesa_daraja', displayName: 'M-Pesa Checkout' })).id;
    await fin.paymentProviders.setCredentials(ctx, providerId, { consumerKey: 'K', consumerSecret: 'S', passkey: 'P', shortcode: '174379' });
    await db.update(schema.paymentProviderConfigs).set({ isEnabled: true, lastTestOk: true }).where(eq(schema.paymentProviderConfigs.id, providerId));
    const accts = await fin.setup.listAccounts(companyId);
    const mk = async (branch: typeof branchA, gl: string, name: string) => {
      const b = await fin.bankAccounts.create(ctx, { code: `CKB${run}${++seq}`, name, kind: 'mobile_money', currency: 'KES' });
      return (await fin.paymentMethods.create(ctx, { code: `CKM${run}${seq}`, name, kind: 'mobile_money', balancingBankAccountId: b.id, providerId, branchId: branch.id, glAccountId: gl })).id;
    };
    methodA = await mk(branchA, required(accts.find((a) => a.no === '1125')).id, 'M-Pesa — A');
    methodB = await mk(branchB, required(accts.find((a) => a.no === '1130')).id, 'M-Pesa — B');
  });

  it('the branch\'s own method is used: the provider\'s credentials are sent and the order is pinned to the method', async () => {
    const o = await order(branchA.id);
    const out = await service.initiatePayment({ branch: branchA, providerCode: 'mpesa_daraja', orderId: o.id, orderNumber: o.number, amount: 116, currency: 'KES', customerName: 'n', customerEmail: 'e@x.io', customerPhone: '254700000001' });
    expect(out.attempt.status).toBe('pending');
    expect(out.attempt.providerConfigId).toBe(providerId);
    expect(required(seen.at(-1)).creds).toMatchObject({ consumerKey: 'K', shortcode: '174379' });
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, o.id));
    expect(row.paymentMethodId).toBe(methodA);
    expect(row.paymentMethod).toBe('mpesa_daraja');
  });

  it('a customer who pays from another phone: the prompt goes there, and the attempt and the order keep that number', async () => {
    const o = await order(branchA.id);
    const out = await service.initiatePayment({ branch: branchA, providerCode: 'mpesa_daraja', orderId: o.id, orderNumber: o.number, amount: 116, currency: 'KES', customerName: 'n', customerEmail: 'e@x.io', customerPhone: '254722222222', recordPhone: '254722222222' });
    expect(required(seen.at(-1)).phone).toBe('254722222222');
    expect(out.attempt.customerPhone).toBe('254722222222');
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, o.id));
    expect(row.paymentPhone).toBe('254722222222');
    // The contact number is untouched.
    expect(row.customerPhone).toBe('254700000001');
    // A second try from yet another number is a new attempt with its own number; the order shows the latest.
    const again = await service.initiatePayment({ branch: branchA, providerCode: 'mpesa_daraja', orderId: o.id, orderNumber: o.number, amount: 116, currency: 'KES', customerName: 'n', customerEmail: 'e@x.io', customerPhone: '254733333333', recordPhone: '254733333333' });
    expect(again.attempt.id).not.toBe(out.attempt.id);
    const attempts = await db.select().from(schema.paymentAttempts).where(eq(schema.paymentAttempts.orderId, o.id));
    expect(attempts.map((a) => a.customerPhone).sort()).toEqual(['254722222222', '254733333333']);
    const [after] = await db.select().from(schema.orders).where(eq(schema.orders.id, o.id));
    expect(after.paymentPhone).toBe('254733333333');
  });

  it('a payment that does not use a phone leaves the order\'s payment number empty', async () => {
    const o = await order(branchA.id);
    await service.initiatePayment({ branch: branchA, providerCode: 'mpesa_daraja', orderId: o.id, orderNumber: o.number, amount: 116, currency: 'KES', customerName: 'n', customerEmail: 'e@x.io', customerPhone: '254700000001' });
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, o.id));
    expect(row.paymentPhone).toBeNull();
  });

  it('another branch goes through its own method of the same provider, to its own G/L account', async () => {
    const o = await order(branchB.id);
    await service.initiatePayment({ branch: branchB, providerCode: 'mpesa_daraja', orderId: o.id, orderNumber: o.number, amount: 116, currency: 'KES', customerName: 'n', customerEmail: 'e@x.io', customerPhone: '254700000001' });
    const [row] = await db.select().from(schema.orders).where(eq(schema.orders.id, o.id));
    expect(row.paymentMethodId).toBe(methodB);
    const [m] = await db.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.id, required(row.paymentMethodId)));
    const [gl] = await db.select().from(schema.glAccounts).where(eq(schema.glAccounts.id, m.glAccountId));
    expect(gl.no).toBe('1130');
  });

  it('a provider that is switched off takes no payment, and says so', async () => {
    await db.update(schema.paymentProviderConfigs).set({ isEnabled: false }).where(eq(schema.paymentProviderConfigs.id, providerId));
    const o = await order(branchA.id);
    await expect(service.initiatePayment({ branch: branchA, providerCode: 'mpesa_daraja', orderId: o.id, orderNumber: o.number, amount: 116, currency: 'KES', customerName: 'n', customerEmail: 'e@x.io', customerPhone: '254700000001' })).rejects.toThrow(/not enabled for this branch/);
    await db.update(schema.paymentProviderConfigs).set({ isEnabled: true }).where(eq(schema.paymentProviderConfigs.id, providerId));
  });

  it('an order made through the order repository picks the method of its branch and provider', async () => {
    const { OrderRepository } = await import('@/server/domains/orders/repository');
    const repo = new OrderRepository(db);
    const base = {
      customerName: 'n', customerEmail: 'e@x.io', customerPhone: '254700000001', shippingAddress: { street: 's', city: 'c', countyOrState: 'x', country: 'k' } as never,
      items: [], subtotal: 100, tax: 16, shippingFee: 0, totalAmount: 116, currency: 'KES', status: 'pending' as const, paymentStatus: 'pending' as const, paymentMethod: 'mpesa_daraja' as const,
    };
    // The cards are made first, so the two orders still start together as this test means them to.
    const cards = [await testCustomerId(db), await testCustomerId(db)];
    const rows = await Promise.all([branchA, branchB].map(async (b, n) => {
      seq += 1;
      const created = await repo.create({ ...base, tradeCustomerId: cards[n], id: `cr_${run}_${seq}`, orderNumber: `CR-${run}-${seq}` } as never, b.id).catch((e: unknown) => e);
      return created;
    }));
    const [a, b] = await Promise.all(rows.map(async (r) => (r instanceof Error ? null : (await db.select().from(schema.orders).where(eq(schema.orders.id, (r as { id: string }).id)))[0] ?? null)));
    expect(rows.filter((r) => r instanceof Error).map((r) => (r).message)).toEqual([]);
    expect(required(a).paymentMethodId).toBe(methodA);
    expect(required(a).paymentPhone).toBeNull();
    expect(required(b).paymentMethodId).toBe(methodB);
  });
});
