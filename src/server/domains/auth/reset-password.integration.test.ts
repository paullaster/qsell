import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { has } from '@/lib/values';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('resetting a password tells the screen whose account it was (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    c = (await import('@/server/di/container')).getContainer();
  });

  const user = async () => {
    const [u] = await db.insert(schema.users).values({ email: `rp-${randomUUID().slice(0, 8)}@reset.test`, passwordHash: 'x', name: 'Reset Person', role: 'customer' }).returning();
    if (u === undefined) throw new Error('no user');
    return u;
  };

  it('gives back the person whose password was changed, and uses the link only once', async () => {
    const u = await user();
    const token = await c.authTokens.issue(u.id, 'password_reset', 60_000);
    const first = await c.accounts.resetPasswordFor(token, 'a-new-passphrase-1');
    expect(first).toEqual({ outcome: 'ok', userId: u.id });
    const again = await c.accounts.resetPasswordFor(token, 'another-passphrase-2');
    expect(again).toEqual({ outcome: 'invalid', userId: null });
  });

  it('refuses a link that is not one of ours, and keeps the old way of asking working', async () => {
    expect(await c.accounts.resetPasswordFor('not-a-token', 'a-new-passphrase-1')).toEqual({ outcome: 'invalid', userId: null });
    const u = await user();
    const token = await c.authTokens.issue(u.id, 'password_reset', 60_000);
    expect(await c.accounts.resetPassword(token, 'a-new-passphrase-1')).toBe('ok');
  });
});
