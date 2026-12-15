import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('a reviewer checks many documents at once (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let companyId: string;
  const ctx = () => ({
    companyId,
    actor: { type: 'user' as const, id: 'staff-1' },
    origin: { surface: 't', action: 'a' },
  });

  const vendorWithDocuments = async (count: number) => {
    const made = await c.vendors.createByStaff(
      ctx(),
      {
        legalName: `Many Docs ${randomUUID().slice(0, 5)}`,
        tradingName: '',
        vendorType: 'company',
        taxId: `MD${randomUUID().slice(0, 8).toUpperCase()}`,
        email: 'md@docs.test',
        phone: '',
        country: '',
        paymentTermDays: '30',
        currency: '',
        approvedExpenseVendor: false,
        notes: '',
      },
      false,
    );
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const [type] = await db
        .insert(schema.vendorDocumentTypes)
        .values({
          companyId,
          code: `T${randomUUID().slice(0, 8).toUpperCase()}`,
          name: `Certificate ${String(i)}`,
        } as never)
        .returning();
      const [file] = await db
        .insert(schema.vendorFiles)
        .values({
          companyId,
          vendorId: made.id,
          fileName: `f${String(i)}.pdf`,
          mime: 'application/pdf',
          sizeBytes: 5,
          sha256: randomUUID(),
          data: Buffer.from('%PDF-'),
        })
        .returning();
      const [doc] = await db
        .insert(schema.vendorDocuments)
        .values({ vendorId: made.id, documentTypeId: required(type).id, fileId: required(file).id })
        .returning();
      ids.push(required(doc).id);
    }
    return { vendorId: made.id, ids };
  };
  const statuses = async (ids: string[]) =>
    await db
      .select({
        id: schema.vendorDocuments.id,
        s: schema.vendorDocuments.status,
        note: schema.vendorDocuments.note,
      })
      .from(schema.vendorDocuments)
      .where(inArray(schema.vendorDocuments.id, ids));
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
        legalName: 'VM',
        tradingName: 'VM',
        email: 'vm@vm.test',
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

  it('marks all of them valid in one step, each with its own history line', async () => {
    const { vendorId, ids } = await vendorWithDocuments(3);
    expect(await c.vendorReview.verifyMany(ctx(), vendorId, ids, 'valid', '')).toEqual({
      done: 3,
      failed: [],
    });
    expect((await statuses(ids)).every((d) => d.s === 'valid')).toBe(true);
    const events = await db
      .select({ e: schema.vendorEvents.event })
      .from(schema.vendorEvents)
      .where(eq(schema.vendorEvents.vendorId, vendorId));
    expect(events.filter((e) => e.e === 'document_verified')).toHaveLength(3);
  });

  it('needs one note to mark many not valid, and keeps it on each', async () => {
    const { vendorId, ids } = await vendorWithDocuments(2);
    expect(await refused(c.vendorReview.verifyMany(ctx(), vendorId, ids, 'invalid', '  '))).toBe(
      'NOTE_REQUIRED',
    );
    expect((await statuses(ids)).every((d) => d.s === 'submitted')).toBe(true);
    await c.vendorReview.verifyMany(ctx(), vendorId, ids, 'invalid', 'The scan is unreadable.');
    expect(
      (await statuses(ids)).every((d) => d.s === 'invalid' && d.note === 'The scan is unreadable.'),
    ).toBe(true);
  });

  it('reports a document of another vendor and goes on with the rest', async () => {
    const mine = await vendorWithDocuments(2);
    const other = await vendorWithDocuments(1);
    const result = await c.vendorReview.verifyMany(
      ctx(),
      mine.vendorId,
      [...mine.ids, ...other.ids],
      'valid',
      '',
    );
    expect(result.done).toBe(2);
    expect(result.failed).toEqual([
      { id: required(other.ids[0]), reason: 'That document does not belong to this vendor.' },
    ]);
    expect((await statuses(other.ids))[0]?.s).toBe('submitted');
  });

  it('refuses none chosen, and more than 500 at once', async () => {
    const { vendorId } = await vendorWithDocuments(1);
    expect(await refused(c.vendorReview.verifyMany(ctx(), vendorId, [], 'valid', ''))).toBe(
      'INVALID',
    );
    expect(
      await refused(
        c.vendorReview.verifyMany(
          ctx(),
          vendorId,
          Array.from({ length: 501 }, () => randomUUID()),
          'valid',
          '',
        ),
      ),
    ).toBe('INVALID');
  });
});
