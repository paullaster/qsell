import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inArray } from 'drizzle-orm';
import { has } from '@/lib/values';
import type * as mod_server_di_container from '@/server/di/container';
import type * as mod_server_db_drizzle_client from '@/server/db/drizzle/client';
import type * as mod_server_db_drizzle_schema from '@/server/db/drizzle/schema';
import type * as BinActions from './bin-actions';
import type * as LookupSources from './lookup-sources';

const { requirePermission } = vi.hoisted(() => ({ requirePermission: vi.fn() }));
vi.mock('@/server/domains/access-control/guard', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requirePermission,
}));
vi.mock('@/server/domains/finance/action-runner', () => ({
  injectedDelay: () => Promise.resolve(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

/**
 * Which product belongs in which bin, against a real database, with the permission check stood in for.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (has(url)) process.env.DATABASE_URL = url;

describe.skipIf(!has(url))('bin assignments (database)', () => {
  let db: typeof mod_server_db_drizzle_client.drizzleDb;
  let schema: typeof mod_server_db_drizzle_schema;
  let c: ReturnType<typeof mod_server_di_container.getContainer>;
  let actions: typeof BinActions;
  let sources: typeof LookupSources;
  let companyId: string;
  let itemType: string;
  const madeProducts: string[] = [];
  const code = () => `PF${randomUUID().slice(0, 8)}`.toUpperCase();

  const fail = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    return r.ok ? 'OK' : (r.error ?? '');
  };
  const product = async (name = 'Flour 2kg') => {
    const id = `prod_pf_${randomUUID()}`;
    madeProducts.push(id);
    await db
      .insert(schema.products)
      .values({
        id,
        sku: `PF-${randomUUID().slice(0, 8)}`.toUpperCase(),
        stockCode: `PFS-${randomUUID().slice(0, 8)}`.toUpperCase(),
        name,
        slug: `pf-${randomUUID()}`,
        itemTypeId: itemType,
        price: '1',
        stockQuantity: 0,
      });
    return id;
  };
  const types = async () => {
    const r = await actions.binTypesAction();
    if (!r.ok) throw new Error(r.error);
    const of = (role: string) => r.data.types.find((t) => t.isSystem && t.role === role)?.id ?? '';
    return { storage: of('storage'), pickFace: of('pick_face'), receiving: of('receiving') };
  };
  /** A location with levels Zone and Shelf, and bins A-1, A-2 of the given type. */
  const place = async (typeRole: 'storage' | 'pickFace' | 'receiving' = 'pickFace') => {
    const l = await c.stockLocations.create(companyId, {
      code: code(),
      name: 'Assignment test place',
      kind: 'warehouse',
    });
    const setup = await actions.saveBinSetupAction(l.id, { levels: ['Zone', 'Shelf'] });
    if (!setup.ok) throw new Error(setup.error);
    const made = await actions.createBinLayoutAction(l.id, {
      patterns: ['A', '1 to 2'],
      binTypeId: (await types())[typeRole],
    });
    if (!made.ok) throw new Error(made.error);
    const bins = await actions.binsPageAction(l.id, { query: 'A-' });
    if (!bins.ok) throw new Error(bins.error);
    return { location: l.id, one: bins.data.rows[0]?.id ?? '', two: bins.data.rows[1]?.id ?? '' };
  };
  const page = async (location: string, input: Record<string, unknown> = {}) => {
    const r = await actions.assignmentsPageAction(location, input);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };
  const face = { role: 'pick_face', minQuantity: 6, maxQuantity: 24 };
  const assign = (
    location: string,
    productId: string,
    binId: string,
    over: Record<string, unknown> = {},
  ) => actions.createAssignmentAction(location, { productId, binId, ...face, ...over });

  beforeAll(async () => {
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    actions = await import('./bin-actions');
    sources = await import('./lookup-sources');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Assignment Test Co');
    await c.stockLocations.ensureDefault(companyId);
    itemType = `it_pf_${randomUUID().slice(0, 6)}`;
    await db
      .insert(schema.itemTypes)
      .values({ id: itemType, code: Math.floor(Math.random() * 1e9), name: itemType });
  });
  afterAll(async () => {
    if (madeProducts.length > 0)
      await db.delete(schema.products).where(inArray(schema.products.id, madeProducts));
  });
  beforeEach(() => {
    requirePermission.mockReset().mockResolvedValue('user-1');
  });

  it('asks for viewing on the list and managing on every change', async () => {
    const { location, one } = await place();
    const p = await product();
    requirePermission.mockClear();
    await page(location);
    const made = await assign(location, p, one);
    if (!made.ok) throw new Error(made.error);
    requirePermission.mockClear();
    await actions.updateAssignmentAction(made.data.id, 1, face);
    await actions.removeAssignmentAction(made.data.id);
    expect(requirePermission.mock.calls.map((x: unknown[]) => x[0])).toEqual([
      'stock:bins_manage',
      'stock:bins_manage',
    ]);
  });

  it('assigns a pick face with its refill levels, and lists it with the product and the bin', async () => {
    const { location, one } = await place();
    const p = await product('Sugar 1kg');
    expect((await assign(location, p, one)).ok).toBe(true);
    const row = (await page(location)).rows[0];
    expect(row).toMatchObject({
      productName: 'Sugar 1kg',
      binCode: 'A-1',
      role: 'pick_face',
      minQuantity: 6,
      maxQuantity: 24,
      fixed: true,
      binActive: true,
      version: 1,
    });
  });

  it('refuses a second product on the same pick face, and says so', async () => {
    const { location, one } = await place();
    await assign(location, await product(), one);
    expect(await fail(assign(location, await product(), one))).toMatch(
      /already the pick face of another product/i,
    );
  });

  it('refuses the same product in the same bin twice, and a second default bin', async () => {
    const { location, one, two } = await place();
    const p = await product();
    await assign(location, p, one);
    expect(
      await fail(
        assign(location, p, one, {
          role: 'preferred',
          minQuantity: undefined,
          maxQuantity: undefined,
        }),
      ),
    ).toMatch(/already assigned to that bin/i);
    const plain = { role: 'default', minQuantity: undefined, maxQuantity: undefined };
    expect((await assign(location, p, one, plain)).ok).toBe(false);
    expect((await assign(location, p, two, plain)).ok).toBe(true);
    const q = await product();
    await assign(location, q, one, plain);
    expect(await fail(assign(location, q, two, plain))).toMatch(/already has a default bin/i);
  });

  it('refuses a pick face in a bin of a type orders are not picked from, but allows a default bin there', async () => {
    const { location, one } = await place('receiving');
    const p = await product();
    expect(await fail(assign(location, p, one))).toMatch(/orders are not picked from that type/i);
    expect(
      (
        await assign(location, p, one, {
          role: 'default',
          minQuantity: undefined,
          maxQuantity: undefined,
        })
      ).ok,
    ).toBe(true);
  });

  it('refuses the unassigned bin, a retired bin, a bin of another location and a product that is not there', async () => {
    const { location, one } = await place();
    const other = await place();
    const p = await product();
    const system = await actions.binsPageAction(location, {});
    const unassigned = system.ok ? system.data.rows.find((r) => r.isSystem)?.id : undefined;
    expect(await fail(assign(location, p, unassigned ?? ''))).toMatch(/could not be found/i);
    expect(await fail(assign(location, p, other.one))).toMatch(
      /could not be found in this location/i,
    );
    expect(await fail(assign(location, `prod_${randomUUID()}`, one))).toMatch(
      /product could not be found/i,
    );
    await actions.retireBinAction(one, 'Closed');
    expect(await fail(assign(location, p, one))).toMatch(/is retired/i);
  });

  it('refuses levels on a default bin, a pick face without levels, and a minimum above the maximum', async () => {
    const { location, one } = await place();
    const p = await product();
    expect(await fail(assign(location, p, one, { role: 'default' }))).toMatch(
      /has no minimum or maximum/i,
    );
    expect(await fail(assign(location, p, one, { minQuantity: undefined }))).toMatch(
      /needs a minimum/i,
    );
    expect(await fail(assign(location, p, one, { minQuantity: 30 }))).toMatch(
      /cannot be more than the maximum/i,
    );
  });

  it('changes the levels, moves the version on, and refuses a change made on an old version', async () => {
    const { location, one } = await place();
    const made = await assign(location, await product(), one);
    if (!made.ok) throw new Error(made.error);
    expect(
      (
        await actions.updateAssignmentAction(made.data.id, 1, {
          role: 'pick_face',
          minQuantity: 10,
          maxQuantity: 40,
          fixed: false,
        })
      ).ok,
    ).toBe(true);
    expect((await page(location)).rows[0]).toMatchObject({
      minQuantity: 10,
      maxQuantity: 40,
      fixed: false,
      version: 2,
    });
    expect(await fail(actions.updateAssignmentAction(made.data.id, 1, face))).toMatch(
      /someone else changed/i,
    );
  });

  it('turns a pick face into a default bin by changing its role', async () => {
    const { location, one } = await place();
    const made = await assign(location, await product(), one);
    if (!made.ok) throw new Error(made.error);
    expect((await actions.updateAssignmentAction(made.data.id, 1, { role: 'default' })).ok).toBe(
      true,
    );
    expect((await page(location)).rows[0]).toMatchObject({
      role: 'default',
      minQuantity: null,
      maxQuantity: null,
      fixed: false,
    });
  });

  it('removes a line and frees the pick face for another product', async () => {
    const { location, one } = await place();
    const made = await assign(location, await product(), one);
    if (!made.ok) throw new Error(made.error);
    expect((await actions.removeAssignmentAction(made.data.id)).ok).toBe(true);
    expect((await page(location)).rows).toHaveLength(0);
    expect((await assign(location, await product(), one)).ok).toBe(true);
    expect(await fail(actions.removeAssignmentAction(randomUUID()))).toMatch(/could not be found/i);
  });

  it('finds lines by product name, sku or bin code, and by role, and keeps locations apart', async () => {
    const one = await place();
    const two = await place();
    const flour = await product('Pembe flour');
    const salt = await product('Fine salt');
    await assign(one.location, flour, one.one);
    await assign(one.location, salt, one.two, {
      role: 'default',
      minQuantity: undefined,
      maxQuantity: undefined,
    });
    await assign(two.location, flour, two.one);
    expect((await page(one.location)).rows.map((r) => r.productName)).toEqual([
      'Fine salt',
      'Pembe flour',
    ]);
    expect((await page(one.location, { query: 'flour' })).rows.map((r) => r.binCode)).toEqual([
      'A-1',
    ]);
    expect((await page(one.location, { query: 'A-2' })).rows.map((r) => r.productName)).toEqual([
      'Fine salt',
    ]);
    expect((await page(one.location, { role: 'default' })).rows.map((r) => r.productName)).toEqual([
      'Fine salt',
    ]);
    expect((await page(two.location)).rows).toHaveLength(1);
  });

  describe('the bin list for choosing a bin', () => {
    const search = async (filters: Record<string, string>, query = '') =>
      (await sources.STOCK_LOOKUP_SOURCES.find((s) => s.key === 'stock-bins')?.search({
        companyId,
        query,
        limit: 50,
        after: null,
        filters,
      })) ?? { options: [], nextCursor: null };

    it('lists the bins of one location, and with the pick-face filter only those orders are picked from', async () => {
      const { location } = await place('receiving');
      expect((await search({ location })).options.map((o) => o.label)).toEqual(['A-1', 'A-2']);
      expect((await search({ location, for: 'pick_face' })).options).toEqual([]);
      const faces = await place('pickFace');
      expect(
        (await search({ location: faces.location, for: 'pick_face' }, 'A-2')).options.map(
          (o) => o.label,
        ),
      ).toEqual(['A-2']);
    });

    it('needs the location and refuses other filters', async () => {
      await expect(search({})).rejects.toThrow();
      await expect(search({ location: randomUUID(), colour: 'red' })).rejects.toThrow();
      await expect(search({ location: randomUUID(), for: 'dispatch' })).rejects.toThrow();
    });
  });
});
