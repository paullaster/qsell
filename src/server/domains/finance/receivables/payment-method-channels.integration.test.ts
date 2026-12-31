import { booksStart } from '@/server/testing/books-start';
import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';
import { PAYMENT_CHANNELS } from '@/lib/payment-channels';

/**
 * Where a payment method may be used, against a real database: every place when nothing is said, at least one place, only known places,
 * the web shop and the till offering only the methods marked for them, and staff recording a receipt only through methods marked for that.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('payment method channels (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let companyId: string;
  let branchId: string;
  let providerId: string;
  let bankId: string;
  let glId: string;
  const actor = { type: 'user' as const, id: 'channel-test' };
  const ctx = () => ({ companyId, actor, origin: { surface: 'test', action: 'channels' } });
  const make = async (channels?: string[]) => {
    const run = randomUUID().slice(0, 6).toUpperCase();
    return await c.finance.paymentMethods.create(ctx(), { code: `CH${run}`, name: `Channel ${run}`, kind: 'bank_transfer', balancingBankAccountId: bankId, providerId, glAccountId: glId, ...(channels === undefined ? {} : { channels }) });
  };

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = (await import('@/server/di/container')).getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.finance.setup.applyTemplate(ctx(), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) }).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes('already has a chart')) throw error;
    });
    const { branch } = await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Channels Co');
    branchId = ((await c.branches.getDefault(companyId)) ?? branch).id;
    const [provider] = await db.insert(schema.paymentProviderConfigs).values({ companyId, providerCode: 'mpesa_daraja', displayName: `Channels ${randomUUID().slice(0, 6)}`, isEnabled: true, apiBaseUrl: 'https://daraja.invalid', environment: 'sandbox' } as never).returning({ id: schema.paymentProviderConfigs.id });
    providerId = provider?.id ?? '';
    const run = randomUUID().slice(0, 6).toUpperCase();
    const [bank] = await db.insert(schema.bankAccounts).values({ companyId, code: `CHB${run}`, name: `Channels bank ${run}`, kind: 'bank', currency: 'KES', createdBy: 'test' } as never).returning();
    const [gl] = await db.insert(schema.glAccounts).values({ companyId, no: `17${run}`, name: `Channels ${run}`, type: 'posting', category: 'assets', normalBalance: 'debit' } as never).returning();
    bankId = bank?.id ?? '';
    glId = gl?.id ?? '';
  });

  it('is usable everywhere when no place is chosen, and keeps the places that are chosen', async () => {
    const everywhere = await make();
    expect(everywhere.channels).toEqual([...PAYMENT_CHANNELS]);
    const some = await make(['web_shop', 'cash_sale', 'web_shop']);
    expect(some.channels).toEqual(['cash_sale', 'web_shop']);
    const changed = await c.finance.paymentMethods.update(ctx(), some.id, { channels: ['back_office'] });
    expect(changed.channels).toEqual(['back_office']);
    const [stored] = await db.select({ channels: schema.paymentMethods.channels }).from(schema.paymentMethods).where(eq(schema.paymentMethods.id, some.id));
    expect(stored?.channels).toEqual(['back_office']);
  });

  it('refuses no place at all and a place that does not exist', async () => {
    await expect(make([])).rejects.toMatchObject({ code: 'CHANNELS_REQUIRED' });
    await expect(make(['moon_base'])).rejects.toMatchObject({ code: 'INVALID' });
    const kept = await make(['cash_sale']);
    await expect(c.finance.paymentMethods.update(ctx(), kept.id, { channels: [] })).rejects.toMatchObject({ code: 'CHANNELS_REQUIRED' });
  });

  it('offers the web shop only the methods marked for it, and the till only those marked for the till', async () => {
    const shopOnly = await make(['web_shop']);
    const tillOnly = await make(['cash_sale']);
    const shop = (await c.paymentConfigs.checkoutCandidates(companyId, branchId)).map((m) => m.methodId);
    expect(shop).toContain(shopOnly.id);
    expect(shop).not.toContain(tillOnly.id);
    const till = (await c.paymentConfigs.checkoutCandidates(companyId, branchId, 'cash_sale')).map((m) => m.methodId);
    expect(till).toContain(tillOnly.id);
    expect(till).not.toContain(shopOnly.id);
  });

  it('lets staff record a receipt only through a method marked for staff, while the till and the van are not held to it', async () => {
    const walkIn = await c.cashSales.walkIn(companyId);
    const tillOnly = await make(['cash_sale']);
    const staff = await make(['back_office']);
    const input = (paymentMethodId: string, source?: 'pos') => ({ customerId: walkIn, paymentMethodId, amount: '50.00', externalReference: `REF${randomUUID().slice(0, 8)}`, payerName: 'Walk-in', branchId, ...(source === undefined ? {} : { source }), narration: 'channel test', idempotencyKey: `ch-${randomUUID()}` });
    await expect(c.finance.receipts.create(ctx(), input(tillOnly.id))).rejects.toMatchObject({ code: 'METHOD_NOT_FOR_STAFF' });
    await expect(c.finance.receipts.create(ctx(), input(staff.id))).resolves.toBeTruthy();
    await expect(c.finance.receipts.create(ctx(), input(tillOnly.id, 'pos'))).resolves.toBeTruthy();
  });
});
