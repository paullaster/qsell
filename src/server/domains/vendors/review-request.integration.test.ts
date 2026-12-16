import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('a rejected vendor asks for a second look (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  const ctx = () => ({
    companyId,
    actor: { type: 'user' as const, id: 'staff-1' },
    origin: { surface: 't', action: 'a' },
  });
  const tag = randomUUID().slice(0, 6);

  const rejectedVendor = async (status: 'rejected' | 'registered' = 'rejected') => {
    const made = await c.vendors.createByStaff(
      ctx(),
      {
        legalName: `Second Look ${randomUUID().slice(0, 5)}`,
        tradingName: '',
        vendorType: 'company',
        taxId: `SL${randomUUID().slice(0, 8).toUpperCase()}`,
        email: `sl-${tag}@look.test`,
        phone: '',
        country: '',
        paymentTermDays: '30',
        currency: '',
        approvedExpenseVendor: false,
        notes: '',
      },
      false,
    );
    const { eq } = await import('drizzle-orm');
    await db.update(schema.vendors).set({ status }).where(eq(schema.vendors.id, made.id));
    const [u] = await db
      .insert(schema.users)
      .values({
        email: `own-${randomUUID().slice(0, 6)}@look.test`,
        passwordHash: 'x',
        name: 'Owner',
        role: 'vendor',
      })
      .returning();
    return {
      vendorId: made.id,
      me: { companyId, vendorId: made.id, userId: required(u).id, portalRole: 'owner' },
    };
  };
  const statusOf = async (id: string) => {
    const { eq } = await import('drizzle-orm');
    return (
      await db
        .select({ s: schema.vendors.status })
        .from(schema.vendors)
        .where(eq(schema.vendors.id, id))
    )[0]?.s;
  };
  const refused = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return (e as { code?: string }).code ?? (e as Error).message;
    }
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    c = (await import('@/server/di/container')).getContainer();
    const [co] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'RR',
        tradingName: 'RR',
        email: 'rr@rr.test',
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

  it('is refused for a message that is too short, for anyone but the owner, and for a vendor that was not rejected', async () => {
    const { vendorId, me } = await rejectedVendor();
    expect(await refused(c.vendorReviewRequests.submit(me, 'too short'))).toBe('INVALID');
    expect(
      await refused(
        c.vendorReviewRequests.submit(
          { ...me, portalRole: 'finance' },
          'We renewed the certificate.',
        ),
      ),
    ).toBe('FORBIDDEN');
    const active = await rejectedVendor('registered');
    expect(
      await refused(c.vendorReviewRequests.submit(active.me, 'We renewed the certificate.')),
    ).toBe('NOT_REJECTED');
    expect(await c.vendorReviewRequests.forVendor(vendorId)).toHaveLength(0);
  });

  it('allows one open request at a time and puts it in the history', async () => {
    const { vendorId, me } = await rejectedVendor();
    await c.vendorReviewRequests.submit(me, '  We renewed the tax certificate last week.  ');
    expect(
      await refused(c.vendorReviewRequests.submit(me, 'Another message from the same vendor.')),
    ).toBe('ALREADY_OPEN');
    const [row] = await c.vendorReviewRequests.forVendor(vendorId);
    expect(row).toMatchObject({
      status: 'open',
      message: 'We renewed the tax certificate last week.',
    });
    expect([...(await c.vendorReviewRequests.openFor(companyId, [vendorId]))]).toEqual([vendorId]);
    const { eq } = await import('drizzle-orm');
    const events = await db
      .select({ e: schema.vendorEvents.event })
      .from(schema.vendorEvents)
      .where(eq(schema.vendorEvents.vendorId, vendorId));
    expect(events.map((e) => e.e)).toContain('review_requested');
  });

  it('opens the application again: the vendor can edit and send, and the request is answered once', async () => {
    const { vendorId, me } = await rejectedVendor();
    await c.vendorReviewRequests.submit(me, 'We renewed the tax certificate last week.');
    const [row] = await c.vendorReviewRequests.forVendor(vendorId);
    const id = required(row).id;
    await c.vendorReviewRequests.decide(ctx(), vendorId, id, 'reopen', '');
    expect(await statusOf(vendorId)).toBe('revision_requested');
    expect((await c.vendorReviewRequests.forVendor(vendorId))[0]).toMatchObject({
      status: 'reopened',
      decisionNote: null,
    });
    expect(await refused(c.vendorReviewRequests.decide(ctx(), vendorId, id, 'uphold', 'No.'))).toBe(
      'NOT_OPEN',
    );
    expect((await c.vendorReviewRequests.openFor(companyId, [vendorId])).size).toBe(0);
  });

  it('keeps the rejection only with a note, and then the vendor may ask again', async () => {
    const { vendorId, me } = await rejectedVendor();
    await c.vendorReviewRequests.submit(me, 'We renewed the tax certificate last week.');
    const id = required((await c.vendorReviewRequests.forVendor(vendorId))[0]).id;
    expect(await refused(c.vendorReviewRequests.decide(ctx(), vendorId, id, 'uphold', '  '))).toBe(
      'NOTE_REQUIRED',
    );
    await c.vendorReviewRequests.decide(
      ctx(),
      vendorId,
      id,
      'uphold',
      'The certificate does not match the registration number.',
    );
    expect(await statusOf(vendorId)).toBe('rejected');
    expect((await c.vendorReviewRequests.forVendor(vendorId))[0]).toMatchObject({
      status: 'upheld',
      decisionNote: 'The certificate does not match the registration number.',
    });
    await c.vendorReviewRequests.submit(
      me,
      'Here is the corrected certificate with the right number.',
    );
    expect(await c.vendorReviewRequests.forVendor(vendorId)).toHaveLength(2);
  });

  it('answers only a request of the vendor named, and only in this company', async () => {
    const a = await rejectedVendor();
    const b = await rejectedVendor();
    await c.vendorReviewRequests.submit(a.me, 'We renewed the tax certificate last week.');
    const id = required((await c.vendorReviewRequests.forVendor(a.vendorId))[0]).id;
    expect(await refused(c.vendorReviewRequests.decide(ctx(), b.vendorId, id, 'reopen', ''))).toBe(
      'NOT_OPEN',
    );
    expect(
      await refused(
        c.vendorReviewRequests.decide(
          { ...ctx(), companyId: randomUUID() },
          a.vendorId,
          id,
          'reopen',
          '',
        ),
      ),
    ).toBe('NOT_FOUND');
  });
  const pdf = (name: string) => ({ originalName: name, data: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') });

  it('keeps the evidence with the request, and refuses a bad file or too many without leaving a request behind', async () => {
    const { vendorId, me } = await rejectedVendor();
    expect(await refused(c.vendorReviewRequests.submit(me, 'We renewed the tax certificate last week.', [{ originalName: 'notes.txt', data: Buffer.from('not a document') }]))).toBe('FILE_REJECTED');
    expect(await refused(c.vendorReviewRequests.submit(me, 'We renewed the tax certificate last week.', Array.from({ length: 6 }, (_, i) => pdf(`f${String(i)}.pdf`))))).toBe('INVALID');
    expect(await c.vendorReviewRequests.forVendor(vendorId)).toHaveLength(0);
    await c.vendorReviewRequests.submit(me, 'We renewed the tax certificate last week.', [pdf('certificate.pdf'), pdf('letter.pdf')]);
    const [row] = await c.vendorReviewRequests.forVendor(vendorId);
    expect(row?.files.map((f) => f.fileName).sort()).toEqual(['certificate.pdf', 'letter.pdf']);
  });

  it('does not keep files when the request itself is refused', async () => {
    const { vendorId, me } = await rejectedVendor('registered');
    expect(await refused(c.vendorReviewRequests.submit(me, 'We renewed the tax certificate last week.', [pdf('certificate.pdf')]))).toBe('NOT_REJECTED');
    const { eq } = await import('drizzle-orm');
    expect(await db.select({ id: schema.vendorFiles.id }).from(schema.vendorFiles).where(eq(schema.vendorFiles.vendorId, vendorId))).toHaveLength(0);
  });
  it('still reads the journey when a step was taken by something that is not a user account', async () => {
    const { vendorId } = await rejectedVendor();
    await db.insert(schema.vendorEvents).values({ vendorId, event: 'profile_submitted', reasonCode: null, reasonText: null, data: { documentId: 'not-an-id' }, actorType: 'user', actorId: 'e2e-fixture', origin: {} as never } as never);
    const items = await c.vendorReviewRequests.journey(companyId, vendorId);
    expect(items.length).toBeGreaterThan(0);
  });
  it('keeps both refusals with their reasons, and what the vendor did between them', async () => {
    const { vendorId, me } = await rejectedVendor();
    await c.vendorReview.ensureRejectionReasons(companyId);
    const event = async (name: string, over: { reasonCode?: string; reasonText?: string; data?: Record<string, unknown> } = {}) => {
      await db.insert(schema.vendorEvents).values({ vendorId, event: name, reasonCode: over.reasonCode ?? null, reasonText: over.reasonText ?? null, data: over.data ?? {}, actorType: 'user', actorId: 'staff-1', origin: {} });
    };
    await event('profile_submitted', { data: { version: 1 } });
    await event('rejected', { reasonCode: 'VENDOR_FAILED_CHECKS', reasonText: 'The tax number does not match.' });
    await c.vendorReviewRequests.submit(me, 'The number was a typing mistake.', [pdf('certificate.pdf')]);
    const id = required((await c.vendorReviewRequests.forVendor(vendorId))[0]).id;
    await c.vendorReviewRequests.decide(ctx(), vendorId, id, 'reopen', 'Fix the tax number.');
    await event('profile_submitted', { data: { version: 2 } });
    await event('rejected', { reasonText: 'Still the wrong number.' });
    const items = await c.vendorReviewRequests.journey(companyId, vendorId);
    const titles = items.map((i) => i.title);
    expect(titles.filter((t) => t === 'Your application was not accepted')).toHaveLength(2);
    expect(titles).toEqual(expect.arrayContaining(['You asked for a second look', 'We opened your application again']));
    const first = items.find((i) => i.title === 'Your application was not accepted');
    expect(first).toMatchObject({ detail: 'The business failed our verification checks', quote: 'The tax number does not match.' });
    expect(items.find((i) => i.title === 'You asked for a second look')).toMatchObject({ quote: 'The number was a typing mistake.', files: [{ fileName: 'certificate.pdf' }] });
    expect(items.at(-1)).toMatchObject({ title: 'Your application was not accepted', detail: 'Still the wrong number.' });
  });
});
