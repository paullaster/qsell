import { booksStart } from '@/server/testing/books-start';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';

import { has, nth, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { FinanceServices } from '@/server/domains/finance';
import type { PaymentEngine } from '../engine/payment-engine';
import type { BranchRow } from '@/server/db/drizzle/schema';

/**
 * KCB Buni's Instant Payment Notification against a real database: what is written down, what is refused, and that a payment is
 * counted once.   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('KCB Buni instant payment notification (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let fin: FinanceServices;
  let engine: PaymentEngine;
  let companyId: string;
  let branch: BranchRow;
  let glMobile: string;
  let bankId: string;
  const kcb = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kcbPublic = kcb.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const run = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;
  const ctx = () => ({ companyId, actor: { type: 'user' as const, id: 'tester' }, origin: { surface: 'test', action: 'run' } });

  async function provider(opts: { till?: string; settings?: Record<string, unknown>; key?: string | null } = {}) {
    await db.update(schema.paymentMethods).set({ enabled: false }).where(and(eq(schema.paymentMethods.companyId, companyId), eq(schema.paymentMethods.branchId, branch.id)));
    const { id } = await fin.paymentProviders.create(ctx(), { providerCode: 'kcb_buni', displayName: `kcb ${run} ${++seq}` });
    await fin.paymentProviders.setCredentials(ctx(), id, { consumerKey: 'ck', consumerSecret: 'cs', orgShortCode: '777777', ...(opts.key === null ? {} : { ipnPublicKey: opts.key ?? kcbPublic }) });
    await db.update(schema.paymentProviderConfigs).set({ isEnabled: true, lastTestOk: true, settings: opts.settings ?? {}, environment: 'production' }).where(eq(schema.paymentProviderConfigs.id, id));
    const till = opts.till ?? '150150';
    const m = await fin.paymentMethods.create(ctx(), { code: `KB${run}${++seq}`, name: `KCB till ${seq}`, kind: 'mobile_money', balancingBankAccountId: bankId, providerId: id, glAccountId: glMobile, branchId: branch.id, channelKind: 'till', channelNumber: till, requiresReference: false });
    return { providerId: id, methodId: m.id, till, secret: await engine.contexts.callbackSecret(id) };
  }

  const body = (o: Record<string, unknown> = {}) => ({
    transactionReference: `FT${run}${String(++seq).padStart(5, '0')}`,
    requestId: randomUUID(),
    channelCode: '202',
    timestamp: '20260113123045',
    transactionAmount: '250.00',
    currency: 'KES',
    customerReference: 'ACCT',
    customerName: 'Jane Doe',
    customerMobileNumber: '254711000111',
    balance: '987654.00',
    narration: 'Payment for goods',
    creditAccountIdentifier: 'JD001',
    organizationShortCode: '777777',
    tillNumber: '150150',
    ...o,
  });
  /** The nested notice KCB sends for Vooma and Lipa Na KCB tills (the sample in its portal). It names no till. */
  const tillBody = (o: Record<string, unknown> = {}) => ({
    header: { messageID: `M${++seq}`, originatorConversationID: 'TEJ6CQQPBQ', channelCode: '202', timeStamp: '20250519133100' },
    requestPayload: {
      primaryData: { businessKey: '1234567', businessKeyType: 'notifyBiller' },
      additionalData: {
        notificationData: {
          businessKey: '1234567',
          businessKeyType: 'BillReferenceNumber',
          debitMSISDN: '254711000000',
          transactionAmt: '1000',
          transactionDate: 'Mon May 19 13:30:54 EAT 2025',
          transactionID: `FT${run}${String(++seq).padStart(5, '0')}`,
          firstName: 'PETER BOR',
          middleName: '',
          lastName: '',
          currency: 'KES',
          narration: 'School Fees',
          transactionType: 'MPESA',
          balance: '0',
          ...o,
        },
      },
    },
  });
  const tillRef = (t: ReturnType<typeof tillBody>) => t.requestPayload.additionalData.notificationData.transactionID;
  const signedWith = (text: string, key = kcb.privateKey) => sign('sha256', Buffer.from(text), key).toString('base64');
  const send = (p: { providerId: string; secret: string }, payload: Record<string, unknown> | string, o: { secret?: string; signature?: string | null; ip?: string | null; https?: boolean; sign?: boolean } = {}) => {
    const rawText = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const defaultSignature = o.sign === false ? null : signedWith(rawText);
    const signature = o.signature === undefined ? defaultSignature : o.signature;
    return engine.kcbIpn.ingest({ providerId: p.providerId, secret: o.secret ?? p.secret, rawText, headers: { 'content-type': 'application/json', ...(signature === null ? {} : { signature }) }, sourceIp: o.ip === undefined ? '41.90.1.1' : o.ip, https: o.https ?? true });
  };
  const txOf = async (providerId: string, ref: string) => (await db.select().from(schema.providerTransactions).where(and(eq(schema.providerTransactions.providerId, providerId), eq(schema.providerTransactions.platformReference, ref))))[0];
  const eventsOf = (providerId: string) => db.select().from(schema.providerEvents).where(and(eq(schema.providerEvents.providerId, providerId), eq(schema.providerEvents.kind, 'kcb_ipn')));
  const customer = async (number: string) => (await db.insert(schema.customers).values({ companyId, number, name: `Payer ${number}`, phone: '0711000111', accountType: 'cash', creditLimit: '0' }).returning())[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    const { createPaymentEngine } = await import('../engine/index');
    const { PaymentRegistry } = await import('../registry');
    const { FinanceC2bConsumer } = await import('@/server/domains/finance/receivables/c2b-consumer');
    const c = getContainer();
    fin = c.finance;
    // Nothing here may reach the internet.
    vi.stubGlobal('fetch', () => Promise.reject(new Error('no network in this test')));
    engine = createPaymentEngine({
      db,
      registry: new PaymentRegistry(),
      payments: c.payments,
      consumer: new FinanceC2bConsumer(db, fin.receipts),
      jobs: { verifyAttempt: () => Promise.resolve(), verifyTransaction: () => Promise.resolve(), processEvent: () => Promise.resolve(), sendOperation: () => Promise.resolve() },
    });
    const [company] = await db.insert(schema.companySettings).values({ legalName: 'KI', tradingName: 'KI', email: 'a@b.c', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P', publicBaseUrl: 'https://shop.example' }).returning();
    companyId = company.id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await fin.setup.applyTemplate(ctx(), 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
    const accts = await fin.setup.listAccounts(companyId);
    glMobile = required(accts.find((a) => a.no === '1125')).id;
    bankId = (await fin.bankAccounts.create(ctx(), { code: `KIB${run}`, name: 'KCB till account', kind: 'mobile_money', currency: 'KES' })).id;
    branch = nth(await db.insert(schema.branches).values({ companyId, code: `KIBR${run}`, name: 'KCB branch', isDefault: false }).returning(), 0);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('a signed payment to our till is written down as a claim; nothing is counted until it is verified', async () => {
    const p = await provider();
    const payload = body({ customerReference: 'NOBODY' });
    const r = await send(p, payload);
    expect(r).toMatchObject({ httpStatus: 200, body: { statusCode: '0', statusMessage: 'Notification received successfully' } });
    expect(r.body.transactionID).toMatch(/^[0-9a-f-]{36}$/);
    const tx = await txOf(p.providerId, payload.transactionReference);
    expect(tx).toMatchObject({ kind: 'kcb_ipn', state: 'claimed', failureCode: 'AWAITING_VERIFICATION', verifiedBy: null, verifiedAt: null, amount: '250.0000', currency: 'KES', shortcode: '150150', accountReference: 'NOBODY', methodId: p.methodId, payerName: 'Jane Doe' });
    expect(tx.payerMasked).toBe('2547•••••111');
    expect(tx.payerHash).toMatch(/^[0-9a-f]{32}$/);
    expect(tx.occurredAt?.toISOString()).toBe('2026-01-13T09:30:45.000Z');
    expect(JSON.stringify(tx.evidence)).toContain('kcb_signature');
    expect((await db.select().from(schema.customerReceipts).where(eq(schema.customerReceipts.externalReference, payload.transactionReference))).length).toBe(0);
  });

  it('a signed till notice, which names no till, is kept as a claim against the provider\'s one till and answered with KCB\'s own message id', async () => {
    const p = await provider();
    const t = tillBody();
    const r = await send(p, t);
    expect(r.httpStatus).toBe(200);
    expect(r.body).toEqual({ transactionID: t.header.messageID, statusCode: '0', statusMessage: 'Notification received successfully' });
    const tx = await txOf(p.providerId, tillRef(t));
    expect(tx).toMatchObject({ kind: 'kcb_ipn', state: 'claimed', verifiedBy: null, amount: '1000.0000', shortcode: p.till, methodId: p.methodId, payerName: 'PETER BOR', accountReference: '1234567' });
    expect(tx.occurredAt?.toISOString()).toBe('2025-05-19T10:30:54.000Z');
    const again = await send(p, t);
    expect(again.httpStatus).toBe(200);
    expect((await db.select().from(schema.providerTransactions).where(and(eq(schema.providerTransactions.providerId, p.providerId), eq(schema.providerTransactions.platformReference, tillRef(t))))).length).toBe(1);
  });

  it('a till notice is not counted when the provider has more than one till, because nothing says which was paid', async () => {
    const p = await provider();
    await fin.paymentMethods.create(ctx(), { code: `KC${run}${++seq}`, name: `KCB second till ${seq}`, kind: 'mobile_money', balancingBankAccountId: bankId, providerId: p.providerId, glAccountId: glMobile, branchId: branch.id, channelKind: 'till', channelNumber: '260260', requiresReference: false });
    const t = tillBody();
    const r = await send(p, t);
    expect(r.httpStatus).toBe(200);
    expect(await txOf(p.providerId, tillRef(t))).toBeUndefined();
    const [event] = (await eventsOf(p.providerId)).filter((e) => e.platformReference === tillRef(t));
    expect(event).toMatchObject({ state: 'mismatch', failureCode: 'TILL_NOT_IDENTIFIED' });
  });

  it('an unsigned or altered till notice is refused with the nested reply and counts nothing', async () => {
    const p = await provider();
    const t = tillBody();
    const unsigned = await send(p, t, { sign: false });
    expect(unsigned).toMatchObject({ httpStatus: 401, body: { transactionID: t.header.messageID, statusCode: '1', statusMessage: 'Not accepted' } });
    const raw = JSON.stringify(t);
    const altered = await send(p, raw.replace('"1000"', '"9000"'), { signature: signedWith(raw) });
    expect(altered.httpStatus).toBe(401);
    expect(await txOf(p.providerId, tillRef(t))).toBeUndefined();
  });

  it('the notification is written down first, with the phone masked, the balance dropped and the signature kept', async () => {
    const p = await provider();
    const payload = body();
    const rawText = JSON.stringify(payload);
    await send(p, rawText);
    const [event] = await eventsOf(p.providerId);
    expect(event).toMatchObject({ kind: 'kcb_ipn', state: 'awaiting_verification', sourceIp: '41.90.1.1' });
    const stored = JSON.stringify(event.rawBody);
    expect(stored).not.toContain('254711000111');
    expect(stored).not.toContain('987654');
    expect(stored).toContain('FT');
    expect(event.headers).toHaveProperty('signature', signedWith(rawText));
    expect(event.bodyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(event.claim)).not.toContain('254711000111');
  });

  it('even when the provider is set to place payments by customer number, a notice alone is never counted', async () => {
    const p = await provider({ settings: { ipn: { autoAllocate: 'by_customer_number' } } });
    const number = `K${run}${++seq}`;
    await customer(number);
    const payload = body({ customerReference: number });
    expect((await send(p, payload)).httpStatus).toBe(200);
    const tx = await txOf(p.providerId, payload.transactionReference);
    expect(tx).toMatchObject({ state: 'claimed', consumedType: null, consumedId: null, verifiedBy: null });
    expect(await db.select().from(schema.customerReceipts).where(eq(schema.customerReceipts.externalReference, payload.transactionReference))).toHaveLength(0);
  });

  it('a notice that names a customer\'s number waits for verification like any other', async () => {
    const p = await provider();
    const number = `D${run}${++seq}`;
    await customer(number);
    const payload = body({ customerReference: number });
    await send(p, payload);
    expect((await txOf(p.providerId, payload.transactionReference)).state).toBe('claimed');
  });

  describe('how a payment is verified is the company\'s choice', () => {
    const allowed = { security: { allowedCidrs: ['41.90.1.0/24'] } };

    it('with the choice on, a valid signature from an allowed sender is counted at once', async () => {
      const p = await provider({ settings: { ...allowed, ipn: { autoAllocate: 'by_customer_number', verification: 'signature_and_ip' } } });
      const number = `V${run}${++seq}`;
      await customer(number);
      const payload = body({ customerReference: number });
      expect((await send(p, payload)).httpStatus).toBe(200);
      const tx = await txOf(p.providerId, payload.transactionReference);
      expect(tx.state).not.toBe('claimed');
      expect(tx.verifiedBy).toBe('kcb_signature');
      expect(await db.select().from(schema.customerReceipts).where(eq(schema.customerReceipts.externalReference, payload.transactionReference))).toHaveLength(1);
    });

    it('with the choice on, a sender outside the list is refused and nothing is counted', async () => {
      const p = await provider({ settings: { ...allowed, ipn: { verification: 'signature_and_ip' } } });
      const payload = body();
      expect((await send(p, payload, { ip: '8.8.8.8' })).httpStatus).toBe(403);
      expect(await txOf(p.providerId, payload.transactionReference)).toBeUndefined();
    });

    it('with the choice on but no senders listed, the notice stays a claim', async () => {
      const p = await provider({ settings: { ipn: { verification: 'signature_and_ip' } } });
      const payload = body();
      expect((await send(p, payload)).httpStatus).toBe(200);
      expect(await txOf(p.providerId, payload.transactionReference)).toMatchObject({ state: 'claimed', verifiedBy: null });
    });

    it('with the default choice, a valid signature from an allowed sender is still only a claim', async () => {
      const p = await provider({ settings: allowed });
      const payload = body();
      await send(p, payload);
      expect(await txOf(p.providerId, payload.transactionReference)).toMatchObject({ state: 'claimed', verifiedBy: null });
    });

    it('a claim kept before the choice was switched on is finished when KCB announces it again', async () => {
      const p = await provider({ settings: { ...allowed, ipn: { autoAllocate: 'by_customer_number' } } });
      const number = `W${run}${++seq}`;
      await customer(number);
      const payload = body({ customerReference: number });
      await send(p, payload);
      expect((await txOf(p.providerId, payload.transactionReference)).state).toBe('claimed');
      await fin.paymentProviders.setKcbVerification(ctx(), p.providerId, 'signature_and_ip');
      await send(p, payload);
      expect((await txOf(p.providerId, payload.transactionReference)).verifiedBy).toBe('kcb_signature');
    });

    it('the choice cannot be switched on without KCB\'s key or without a list of senders, and an ordinary settings save never changes it', async () => {
      const noKey = await provider({ key: null, settings: allowed });
      await expect(fin.paymentProviders.setKcbVerification(ctx(), noKey.providerId, 'signature_and_ip')).rejects.toMatchObject({ code: 'NO_PUBLIC_KEY' });
      const noList = await provider();
      await expect(fin.paymentProviders.setKcbVerification(ctx(), noList.providerId, 'signature_and_ip')).rejects.toMatchObject({ code: 'NO_SENDERS' });
      await expect(fin.paymentProviders.setKcbVerification(ctx(), noList.providerId, 'anything')).rejects.toMatchObject({ code: 'INVALID' });
      const p = await provider({ settings: allowed });
      await fin.paymentProviders.setKcbVerification(ctx(), p.providerId, 'signature_and_ip');
      await fin.paymentProviders.updateSettings(ctx(), p.providerId, { ipn: { verification: 'confirmed_only', autoAllocate: 'off' } });
      const [row] = await db.select().from(schema.paymentProviderConfigs).where(eq(schema.paymentProviderConfigs.id, p.providerId));
      expect(row?.settings).toMatchObject({ ipn: { verification: 'signature_and_ip' } });
      await fin.paymentProviders.setKcbVerification(ctx(), p.providerId, 'confirmed_only');
      const [back] = await db.select().from(schema.paymentProviderConfigs).where(eq(schema.paymentProviderConfigs.id, p.providerId));
      expect(back?.settings).toMatchObject({ ipn: { verification: 'confirmed_only' } });
    });
  });

  describe('a notification that is announced again', () => {
    it('is counted once, whether KCB resends the same request or a new one for the same transaction', async () => {
      const p = await provider({ settings: { ipn: { autoAllocate: 'by_customer_number' } } });
      const number = `R${run}${++seq}`;
      await customer(number);
      const payload = body({ customerReference: number });
      const first = await send(p, payload);
      const again = await send(p, payload);
      const newRequest = await send(p, { ...payload, requestId: randomUUID() });
      expect([first.httpStatus, again.httpStatus, newRequest.httpStatus]).toEqual([200, 200, 200]);
      expect(await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.platformReference, payload.transactionReference))).toHaveLength(1);
      expect(await db.select().from(schema.customerReceipts).where(eq(schema.customerReceipts.externalReference, payload.transactionReference))).toHaveLength(0);
      const events = await eventsOf(p.providerId);
      expect(events.filter((e) => e.state === 'ignored' && e.failureCode === 'DUPLICATE')).toHaveLength(2);
      expect(events.filter((e) => e.duplicateOf !== null).length).toBeGreaterThanOrEqual(1);
    });

    it('with ten arriving at the same moment, is still counted once', async () => {
      const p = await provider({ settings: { ipn: { autoAllocate: 'by_customer_number' } } });
      const number = `P${run}${++seq}`;
      await customer(number);
      const payload = body({ customerReference: number });
      const replies = await Promise.all(Array.from({ length: 10 }, () => send(p, payload)));
      expect(replies.every((r) => r.httpStatus === 200 || r.httpStatus === 503)).toBe(true);
      expect(await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.platformReference, payload.transactionReference))).toHaveLength(1);
      expect(await db.select().from(schema.customerReceipts).where(eq(schema.customerReceipts.externalReference, payload.transactionReference))).toHaveLength(0);
      // A resend after a busy moment still leaves one claim and nothing counted.
      expect((await send(p, payload)).httpStatus).toBe(200);
      expect(await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.platformReference, payload.transactionReference))).toHaveLength(1);
      expect(await db.select().from(schema.customerReceipts).where(eq(schema.customerReceipts.externalReference, payload.transactionReference))).toHaveLength(0);
    });

    it('with a different amount under the same reference is not counted and is kept for a person', async () => {
      const p = await provider();
      const payload = body();
      await send(p, payload);
      const altered = { ...payload, requestId: randomUUID(), transactionAmount: '9000.00' };
      expect((await send(p, altered)).httpStatus).toBe(200);
      expect((await txOf(p.providerId, payload.transactionReference)).amount).toBe('250.0000');
      expect((await eventsOf(p.providerId)).some((e) => e.failureCode === 'REFERENCE_REUSED' && e.state === 'mismatch')).toBe(true);
    });
  });

  describe('what is refused is written down and never counted', () => {
    const expectRefused = async (p: { providerId: string }, payload: Record<string, unknown>, code: string) => {
      const refs = await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.platformReference, String(payload.transactionReference)));
      expect(refs).toHaveLength(0);
      expect((await eventsOf(p.providerId)).some((e) => e.state === 'rejected' && e.failureCode === code)).toBe(true);
    };

    it('a body with no signature', async () => {
      const p = await provider();
      const payload = body();
      const r = await send(p, payload, { sign: false });
      expect(r).toMatchObject({ httpStatus: 401, body: { statusCode: '1', statusMessage: 'Not accepted' } });
      await expectRefused(p, payload, 'NO_SIGNATURE');
    });

    it('a body signed by someone else', async () => {
      const p = await provider();
      const payload = body();
      const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const r = await send(p, payload, { signature: signedWith(JSON.stringify(payload), other.privateKey) });
      expect(r.httpStatus).toBe(401);
      await expectRefused(p, payload, 'BAD_SIGNATURE');
    });

    it('a signed body whose amount was changed afterwards', async () => {
      const p = await provider();
      const payload = body();
      const original = JSON.stringify(payload);
      const r = await send(p, original.replace('250.00', '25000.00'), { signature: signedWith(original) });
      expect(r.httpStatus).toBe(401);
      await expectRefused(p, payload, 'BAD_SIGNATURE');
    });

    it('everything, when KCB\'s public key has not been saved', async () => {
      const p = await provider({ key: null });
      const payload = body();
      expect((await send(p, payload)).httpStatus).toBe(401);
      await expectRefused(p, payload, 'SIGNATURE_NO_KEY');
    });

    it('the wrong secret in the address, without saying why', async () => {
      const p = await provider();
      const payload = body();
      const r = await send(p, payload, { secret: 'x'.repeat(43) });
      expect(r).toMatchObject({ httpStatus: 404, body: { statusCode: '1' } });
      expect(JSON.stringify(r)).not.toMatch(/secret|signature|key/i);
      await expectRefused(p, payload, 'BAD_SECRET');
    });

    it('an unknown provider, and a provider of another kind', async () => {
      const p = await provider();
      expect((await engine.kcbIpn.ingest({ providerId: randomUUID(), secret: 'x', rawText: '{}', headers: {}, sourceIp: null, https: true })).httpStatus).toBe(404);
      const [other] = await db.select().from(schema.paymentProviderConfigs).where(eq(schema.paymentProviderConfigs.providerCode, 'manual')).limit(1);
      if (other) expect((await engine.kcbIpn.ingest({ providerId: other.id, secret: p.secret, rawText: '{}', headers: {}, sourceIp: null, https: true })).httpStatus).toBe(404);
    });

    it('plain http in production', async () => {
      const p = await provider();
      const payload = body();
      expect((await send(p, payload, { https: false })).httpStatus).toBe(403);
      await expectRefused(p, payload, 'NOT_HTTPS');
    });

    it('a sender outside the allowed addresses, and one with no address when addresses are set', async () => {
      const p = await provider({ settings: { security: { allowedCidrs: ['41.90.1.0/24'] } } });
      const outside = body();
      expect((await send(p, outside, { ip: '8.8.8.8' })).httpStatus).toBe(403);
      await expectRefused(p, outside, 'IP_NOT_ALLOWED');
      const unknown = body();
      expect((await send(p, unknown, { ip: null })).httpStatus).toBe(403);
      const inside = body();
      expect((await send(p, inside, { ip: '41.90.1.77' })).httpStatus).toBe(200);
      expect(await txOf(p.providerId, inside.transactionReference)).toBeTruthy();
    });

    it('a body larger than the limit, however it is signed', async () => {
      const p = await provider({ settings: { security: { maxBodyBytes: 2048 } } });
      const payload = body({ narration: 'x'.repeat(5000) });
      expect((await send(p, payload)).httpStatus).toBe(403);
      await expectRefused(p, payload, 'TOO_LARGE');
    });

    it('text that is not JSON, signed or not, is kept as it came and never throws', async () => {
      const p = await provider();
      expect((await send(p, 'not json at all', { sign: false })).httpStatus).toBe(401);
      const signedGarbage = await send(p, '<xml/>');
      expect(signedGarbage).toMatchObject({ httpStatus: 200, body: { statusCode: '0' } });
      const events = await eventsOf(p.providerId);
      expect(events.some((e) => e.state === 'mismatch' && e.failureCode === 'UNREADABLE')).toBe(true);
    });
  });

  describe('what is signed but cannot be counted is kept for a person', () => {
    const kept = async (p: { providerId: string }, code: string) => expect((await eventsOf(p.providerId)).some((e) => e.state === 'mismatch' && e.failureCode === code)).toBe(true);

    it('a payment to a till that is not ours', async () => {
      const p = await provider();
      const payload = body({ tillNumber: '999999', organizationShortCode: '888888' });
      expect((await send(p, payload)).httpStatus).toBe(200);
      expect(await txOf(p.providerId, payload.transactionReference)).toBeUndefined();
      await kept(p, 'UNKNOWN_SHORTCODE');
    });

    it('a payment to the organisation shortcode when the till is not one of ours', async () => {
      const p = await provider();
      const payload = body({ tillNumber: '', organizationShortCode: '777777' });
      expect((await send(p, payload)).httpStatus).toBe(200);
      expect(await txOf(p.providerId, payload.transactionReference)).toMatchObject({ shortcode: '777777', state: 'claimed', methodId: null });
    });

    it('a payment in another currency', async () => {
      const p = await provider();
      const payload = body({ currency: 'USD' });
      await send(p, payload);
      expect(await txOf(p.providerId, payload.transactionReference)).toBeUndefined();
      await kept(p, 'CURRENCY_NOT_SUPPORTED');
    });

    it.each([
      ['a zero amount', { transactionAmount: '0.00' }],
      ['a negative amount', { transactionAmount: '-10.00' }],
      ['an amount with three decimals', { transactionAmount: '10.005' }],
      ['an amount in words', { transactionAmount: 'ten' }],
      ['no transaction reference', { transactionReference: '' }],
    ])('%s', async (_name, o) => {
      const p = await provider();
      const payload = body(o);
      expect((await send(p, payload)).httpStatus).toBe(200);
      expect(await db.select().from(schema.providerTransactions).where(eq(schema.providerTransactions.providerId, p.providerId))).toHaveLength(0);
      expect((await eventsOf(p.providerId)).some((e) => e.state === 'mismatch')).toBe(true);
    });
  });

  it('two providers never count each other\'s payments, even with the same reference', async () => {
    const a = await provider({ till: '150150' });
    const b = await provider({ till: '150150' });
    const payload = body();
    await send(a, payload);
    expect((await send(b, payload, { secret: a.secret })).httpStatus).toBe(404);
    expect(await txOf(b.providerId, payload.transactionReference)).toBeUndefined();
    await send(b, payload);
    expect(await txOf(b.providerId, payload.transactionReference)).toBeTruthy();
  });

  describe('the address KCB is given, and the route behind it', () => {
    it('is made once for this company\'s KCB provider, carries a secret and none of the words a platform refuses', async () => {
      const p = await provider();
      const url1 = await engine.kcbIpn.address(companyId, p.providerId);
      expect(url1).toBe(`https://shop.example/api/hooks/pay/ipn/${p.providerId}/${p.secret}`);
      expect(await engine.kcbIpn.address(companyId, p.providerId)).toBe(url1);
      expect(p.secret).not.toMatch(/(mpesa|safaricom|exe|exec|cmd|sql|query)/i);
    });

    it('is refused for another company or another kind of provider', async () => {
      const p = await provider();
      await expect(engine.kcbIpn.address(randomUUID(), p.providerId)).rejects.toThrow(/not a KCB Buni provider/);
    });

    it('answers over HTTP in the shape KCB\'s document asks for', async () => {
      const p = await provider();
      const { POST } = await import('../../../../../app/api/hooks/pay/ipn/[providerId]/[secret]/route');
      const payload = body();
      const rawText = JSON.stringify(payload);
      const call = (providerId: string, secret: string, signature: string | null, text = rawText) =>
        POST(new Request(`https://shop.example/api/hooks/pay/ipn/${providerId}/${secret}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https', ...(signature === null ? {} : { signature }) }, body: text }), { params: Promise.resolve({ providerId, secret }) });
      const ok = await call(p.providerId, p.secret, signedWith(rawText));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({ statusCode: '0', statusMessage: 'Notification received successfully', transactionID: expect.stringMatching(/^[0-9a-f-]{36}$/) as string });
      expect((await call(p.providerId, p.secret, null)).status).toBe(401);
      expect((await call(p.providerId, 'wrong', signedWith(rawText))).status).toBe(404);
      const bad = await call('not-a-uuid', p.secret, signedWith(rawText));
      expect(bad.status).toBe(404);
      expect(await bad.json()).toMatchObject({ statusCode: '1' });
    });
  });

  describe('setting it up', () => {
    it('refuses a key that cannot be read or is too weak, and keeps the one already saved', async () => {
      const p = await provider();
      await expect(fin.paymentProviders.setCredentials(ctx(), p.providerId, { ipnPublicKey: 'not a key' })).rejects.toThrow(/cannot be read/);
      const weak = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
      await expect(fin.paymentProviders.setCredentials(ctx(), p.providerId, { ipnPublicKey: weak })).rejects.toThrow(/2048/);
      const payload = body();
      expect((await send(p, payload)).httpStatus).toBe(200);
    });

    it('shows whether the key is saved without ever showing the key, and keeps the settings it is given', async () => {
      const p = await provider({ key: null });
      const view = async () => required((await fin.paymentProviders.list(companyId, null)).find((x) => x.id === p.providerId));
      expect((await view()).kcb).toMatchObject({ hasPublicKey: false, settings: { signatureAlgorithm: 'RSA-SHA256', autoAllocate: 'off' } });
      await fin.paymentProviders.setCredentials(ctx(), p.providerId, { ipnPublicKey: kcbPublic });
      await fin.paymentProviders.updateSettings(ctx(), p.providerId, { ipn: { signatureAlgorithm: 'RSA-SHA512', autoAllocate: 'by_customer_number', evil: 'x' }, security: { allowedCidrs: ['41.90.1.0/24'] } });
      const v = await view();
      expect(v.kcb).toMatchObject({ hasPublicKey: true, settings: { signatureAlgorithm: 'RSA-SHA512', autoAllocate: 'by_customer_number' }, allowedCidrs: ['41.90.1.0/24'] });
      expect(JSON.stringify(v)).not.toContain('BEGIN PUBLIC KEY');
      await expect(fin.paymentProviders.updateSettings(ctx(), p.providerId, { security: { allowedCidrs: ['not an address'] } })).rejects.toThrow(/not an address or range/);
    });

    it('keeps the auth base address, same as the API address by default, and refuses one that is not https', async () => {
      const p = await provider({ key: null });
      const view = async () => required((await fin.paymentProviders.list(companyId, null)).find((x) => x.id === p.providerId));
      expect((await view()).kcb?.auth).toEqual({ sameAsApi: true, baseUrl: '' });
      await expect(fin.paymentProviders.updateSettings(ctx(), p.providerId, { auth: { sameAsApi: false, baseUrl: '' } })).rejects.toMatchObject({ code: 'AUTH_URL_INVALID' });
      await expect(fin.paymentProviders.updateSettings(ctx(), p.providerId, { auth: { sameAsApi: false, baseUrl: 'http://accounts.example.test' } })).rejects.toMatchObject({ code: 'AUTH_URL_INVALID' });
      await fin.paymentProviders.updateSettings(ctx(), p.providerId, { auth: { sameAsApi: false, baseUrl: 'https://accounts.example.test/' } });
      expect((await view()).kcb?.auth).toEqual({ sameAsApi: false, baseUrl: 'https://accounts.example.test' });
      await fin.paymentProviders.updateSettings(ctx(), p.providerId, { auth: { sameAsApi: true } });
      expect((await view()).kcb?.auth).toMatchObject({ sameAsApi: true });
    });

    it('uses the algorithm the provider is set to', async () => {
      const p = await provider({ settings: { ipn: { signatureAlgorithm: 'RSA-SHA512' } } });
      const payload = body();
      const rawText = JSON.stringify(payload);
      expect((await send(p, rawText, { signature: signedWith(rawText) })).httpStatus).toBe(401);
      const sha512 = sign('sha512', Buffer.from(rawText), kcb.privateKey).toString('base64');
      expect((await send(p, rawText, { signature: sha512 })).httpStatus).toBe(200);
    });
  });
});
