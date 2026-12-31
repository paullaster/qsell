import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { has, required } from '@/lib/values';
import { emptyVendorCreation } from '@/lib/vendor-forms';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';
import type * as Guard from '@/server/domains/access-control/guard';
import type * as AdminActions from './admin-actions';
import type * as Listing from './actions';

const url = process.env.TEST_DATABASE_URL;

/** Only the session is replaced: which permissions the signed-in person holds is set by each test. */
const held = new Set<string>();
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({
  ...(await original<typeof Guard>()),
  requirePermission: async (key: string) => {
    const { AccessDeniedError: Denied } = await import('@/server/domains/access-control/engine');
    if (!held.has(key)) throw new Denied(key, { allowed: false, reason: 'no_permission' } as never);
    return 'standing-tester';
  },
  canPermission: (key: string) => Promise.resolve(held.has(key)),
}));

describe.skipIf(!has(url))('vendor standing actions (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let ctx: FinanceContext;
  let actions: typeof AdminActions;
  let listing: typeof Listing;
  const run = randomUUID().slice(0, 6).toUpperCase();
  let seq = 0;

  const vendor = async (activate: boolean) => {
    seq += 1;
    return await c.vendors.createByStaff(ctx, { ...emptyVendorCreation(), legalName: `Standing ${run} ${String(seq)}`, email: `st${String(seq)}.${run}@example.test` }, activate);
  };
  const exists = async (id: string) => (await db.select({ id: schema.vendors.id }).from(schema.vendors).where(eq(schema.vendors.id, id))).length === 1;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const company = await c.companySettings.ensureSeeded();
    ctx = { companyId: company.id, actor: { type: 'user', id: 'standing-tester' }, origin: { surface: 'test', action: 'run' } };
    actions = await import('./admin-actions');
    listing = await import('./actions');
  });

  it('refuses a step the person has no permission for, and changes nothing', async () => {
    const v = await vendor(false);
    held.clear();
    held.add('vendors:suspend');
    expect(await actions.deleteVendorAction(v.id)).toMatchObject({ ok: false, forbidden: true });
    expect(await actions.vendorStandingBulkAction({ action: 'delete', ids: [v.id] })).toMatchObject({ ok: false, forbidden: true });
    expect(await actions.vendorStandingBulkAction({ action: 'archive', ids: [v.id], reason: { code: 'VENDOR_OTHER', text: 'x' } })).toMatchObject({ ok: false, forbidden: true });
    expect(await exists(v.id)).toBe(true);
  });

  it('refuses an unknown step, a bad id, an empty choice and too many at once', async () => {
    held.clear();
    for (const k of ['vendors:suspend', 'vendors:block', 'vendors:archive', 'vendors:delete']) held.add(k);
    expect(await actions.vendorStandingBulkAction({ action: 'drop_table', ids: [] })).toMatchObject({ ok: false });
    expect(await actions.vendorStandingBulkAction({ action: 'delete', ids: [] })).toMatchObject({ ok: false });
    expect(await actions.vendorStandingBulkAction({ action: 'delete', ids: ['not-an-id'] })).toMatchObject({ ok: false });
    expect(await actions.vendorStandingBulkAction({ action: 'delete', ids: Array.from({ length: 501 }, () => randomUUID()) })).toMatchObject({ ok: false });
    expect(await actions.vendorStandingBulkAction({ action: 'block', ids: [randomUUID()], reason: { code: 'VENDOR_OTHER', text: 'x' } })).toMatchObject({ ok: false });
    expect(await actions.deleteVendorAction('not-an-id')).toMatchObject({ ok: false });
  });

  it('deletes the vendors that qualify and reports each one that does not, in one answer', async () => {
    held.clear();
    held.add('vendors:delete');
    const bare = await vendor(false);
    const approved = await vendor(true);
    const res = await actions.vendorStandingBulkAction({ action: 'delete', ids: [bare.id, approved.id] });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.results.find((r) => r.id === bare.id)).toMatchObject({ ok: true });
    expect(res.data.results.find((r) => r.id === approved.id)).toMatchObject({ ok: false, error: expect.stringContaining('Archive it instead') as string });
    expect(await exists(bare.id)).toBe(false);
    expect(await exists(approved.id)).toBe(true);
  });

  it('blocks, lifts the block and archives several at once, each with its reason on the history', async () => {
    held.clear();
    for (const k of ['vendors:block', 'vendors:archive']) held.add(k);
    const a = await vendor(true);
    const b = await vendor(false);
    const reason = { code: 'VENDOR_DISPUTE', text: 'Open dispute' };
    const blocked = await actions.vendorStandingBulkAction({ action: 'block', block: 'payment', ids: [a.id, b.id], reason });
    expect(blocked.ok && blocked.data.results.every((r) => r.ok)).toBe(true);
    expect((await db.select().from(schema.vendors).where(eq(schema.vendors.id, b.id)))[0]?.block).toBe('payment');
    const lifted = await actions.vendorStandingBulkAction({ action: 'unblock', ids: [a.id] });
    expect(lifted.ok && lifted.data.results[0]?.ok).toBe(true);
    const archived = await actions.vendorStandingBulkAction({ action: 'archive', ids: [b.id], reason });
    expect(archived.ok && archived.data.results[0]?.ok).toBe(true);
    const events = await db.select().from(schema.vendorEvents).where(eq(schema.vendorEvents.vendorId, b.id));
    expect(events.map((e) => e.event)).toEqual(expect.arrayContaining(['blocked', 'archived']));
    expect(events.find((e) => e.event === 'archived')).toMatchObject({ reasonCode: 'VENDOR_DISPUTE', actorId: 'standing-tester' });
  });

  it('the list tells each person what they may do with it, and the blocked view and totals follow the search', async () => {
    const tag = `Lst${run}`;
    seq += 1;
    const one = await c.vendors.createByStaff(ctx, { ...emptyVendorCreation(), legalName: `${tag} one`, email: `lst1.${run}@example.test` }, true);
    await c.vendorLifecycle.setBlock(ctx, one.id, 'all', { code: 'VENDOR_OTHER', text: 'x' });
    held.clear();
    held.add('vendors:read');
    held.add('vendors:block');
    const page = await listing.listVendorsAction({ q: tag, view: 'blocked' });
    expect(page.ok && page.data.rows.map((r) => r.id)).toEqual([one.id]);
    expect(page.ok && page.data.can).toMatchObject({ block: true, suspend: false, archive: false, delete: false, export: false });
    const totals = await listing.vendorTotalsAction({ q: tag });
    expect(totals).toMatchObject({ ok: true, data: { total: 1, blocked: 1 } });
    held.clear();
    expect(await listing.vendorTotalsAction({ q: tag })).toMatchObject({ ok: false, forbidden: true });
    expect(required(page.ok ? page.data.rows[0] : undefined).block).toBe('all');
  });
});
