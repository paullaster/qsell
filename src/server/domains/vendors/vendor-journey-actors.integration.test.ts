import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { emptyVendorCreation } from '@/lib/vendor-forms';
import type { AppContainer } from '@/server/di/container';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { DrizzleDb } from '@/server/db/drizzle/client';

/**
 * A vendor's history says who did each step. A step a tool or the system took names itself by a word, a person by an id: the history opens
 * for both, and names the person (database).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(url === undefined || url === '')('who did each step in a vendor\'s history (database)', () => {
  let c: AppContainer;
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let companyId: string;

  const made = async (actor: { type: 'user' | 'system'; id: string }, name: string) =>
    await c.vendors.createByStaff({ companyId, actor, origin: { surface: 'test', action: 'run' } }, { ...emptyVendorCreation(), legalName: name, email: `${randomUUID().slice(0, 8)}@actors.test`, country: 'Kenya' }, false);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
  });

  it('opens the history of a vendor a tool made, whose actor is a word and not a person\'s id', async () => {
    const vendor = await made({ type: 'user', id: 'e2e-fixture' }, `Tool vendor ${randomUUID().slice(0, 6)}`);
    const journey = await c.vendorReviewRequests.journey(companyId, vendor.id);
    expect(journey.length).toBeGreaterThan(0);
    expect(JSON.stringify(journey)).not.toContain('e2e-fixture');
  });

  it('names the person when the step was taken by one', async () => {
    const [person] = await db.insert(schema.users).values({ email: `p-${randomUUID().slice(0, 8)}@actors.test`, passwordHash: 'x', name: 'Wanjiru Staff', role: 'manager' }).returning();
    const vendor = await made({ type: 'user', id: person?.id ?? '' }, `Person vendor ${randomUUID().slice(0, 6)}`);
    const journey = await c.vendorReviewRequests.journey(companyId, vendor.id);
    expect(JSON.stringify(journey)).toContain('Wanjiru Staff');
  });
});
