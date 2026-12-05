import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ensureSeeded, requirePermission, canPermission, header, cost, movements, locations } = vi.hoisted(() => ({
  ensureSeeded: vi.fn(),
  requirePermission: vi.fn(),
  canPermission: vi.fn(),
  header: vi.fn(),
  cost: vi.fn(),
  movements: vi.fn(),
  locations: vi.fn(),
}));
class Denied extends Error {}

vi.mock('@/server/di/container', () => ({ getContainer: () => ({ companySettings: { ensureSeeded } }) }));
vi.mock('@/server/domains/access-control/guard', () => ({ requirePermission, canPermission }));
vi.mock('@/server/domains/access-control/engine', () => ({ AccessDeniedError: Denied }));
vi.mock('@/server/domains/finance/action-runner', () => ({ injectedDelay: () => Promise.resolve() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/db/drizzle/client', () => ({ drizzleDb: {} }));
vi.mock('./facts', () => ({ ItemFacts: class { header = header; cost = cost; movements = movements; locations = locations; } }));

const actions = await import('./actions');

beforeEach(() => {
  ensureSeeded.mockReset().mockResolvedValue({ id: 'company-1' });
  requirePermission.mockReset().mockResolvedValue('user-1');
  canPermission.mockReset().mockResolvedValue(true);
  header.mockReset().mockResolvedValue({ id: 'prod_1', name: 'Tea' });
  cost.mockReset().mockResolvedValue({ average: 10 });
  movements.mockReset().mockResolvedValue({ rows: [], nextCursor: null });
  locations.mockReset().mockResolvedValue([]);
});

describe('the item card actions', () => {
  it('ask for the permission of each box, and for no other', async () => {
    await actions.itemHeaderAction('prod_1');
    await actions.itemLocationsAction('prod_1');
    await actions.itemCostAction('prod_1');
    await actions.itemMovementsAction('prod_1');
    expect(requirePermission.mock.calls.map((c: unknown[]) => c[0])).toEqual(['products:read', 'inventory:read', 'product_costs:read', 'inventory:read']);
  });

  it('never read cost for a person who may not see it', async () => {
    requirePermission.mockImplementation((key: string) => (key === 'product_costs:read' ? Promise.reject(new Denied()) : Promise.resolve('user-1')));
    const refused = await actions.itemCostAction('prod_1');
    expect(refused).toMatchObject({ ok: false, forbidden: true });
    expect(cost).not.toHaveBeenCalled();
    expect(await actions.itemHeaderAction('prod_1')).toMatchObject({ ok: true });
  });

  it('read for the person\'s own company, whatever is asked', async () => {
    await actions.itemHeaderAction('prod_1');
    expect(header).toHaveBeenCalledWith('company-1', 'prod_1');
  });

  it('say an item that is not there is not there, with a code the page can tell', async () => {
    header.mockResolvedValue(null);
    expect(await actions.itemHeaderAction('prod_nobody')).toMatchObject({ ok: false, code: 'NOT_FOUND', error: 'That item could not be found.' });
  });

  it('refuse an id that is not the shape of an item id, before reading anything', async () => {
    for (const bad of ['', 'a b', "x'; DROP TABLE products;--", 'a'.repeat(101), 42, null, undefined, {}]) {
      expect(await actions.itemHeaderAction(bad), JSON.stringify(bad)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    }
    expect(header).not.toHaveBeenCalled();
  });

  it('take a cursor only when it is a whole number above nothing', async () => {
    await actions.itemMovementsAction('prod_1', 120);
    await actions.itemMovementsAction('prod_1', '120');
    await actions.itemMovementsAction('prod_1', -4);
    await actions.itemMovementsAction('prod_1', 1.5);
    expect(movements.mock.calls.map((c: unknown[]) => c[2])).toEqual([120, null, null, null]);
  });

  it('tell the page which boxes a person may have, without asking for them', async () => {
    canPermission.mockImplementation((key: string) => Promise.resolve(key === 'products:update'));
    expect(await actions.itemCardAccessAction()).toEqual({ cost: false, bins: false, edit: true, discounts: false });
  });
});
