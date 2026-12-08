import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ensureSeeded, requirePermission, canPermission, header, cost, movements, locations, add, remove, find, generate, setNumbers, addVendor, needs, documents, setGroup, setUnitPrice, prices } = vi.hoisted(() => ({
  ensureSeeded: vi.fn(),
  requirePermission: vi.fn(),
  canPermission: vi.fn(),
  header: vi.fn(),
  cost: vi.fn(),
  movements: vi.fn(),
  locations: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  find: vi.fn(),
  generate: vi.fn(),
  setNumbers: vi.fn(),
  addVendor: vi.fn(),
  needs: vi.fn(),
  documents: vi.fn(),
  setGroup: vi.fn(),
  setUnitPrice: vi.fn(),
  prices: vi.fn(),
}));
class Denied extends Error {}

vi.mock('@/server/di/container', () => ({ getContainer: () => ({ companySettings: { ensureSeeded }, decisionLog: {}, finance: { postingSetup: {} } }) }));
vi.mock('@/server/domains/access-control/guard', () => ({ requirePermission, canPermission }));
vi.mock('@/server/domains/access-control/engine', () => ({ AccessDeniedError: Denied }));
vi.mock('@/server/domains/finance/action-runner', () => ({ injectedDelay: () => Promise.resolve() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/server/db/drizzle/client', () => ({ drizzleDb: {} }));
vi.mock('./barcodes', () => ({ ItemBarcodeService: class { add = add; remove = remove; find = find; generate = generate; list = vi.fn(); setPrimary = vi.fn(); units = vi.fn(); } }));
vi.mock('./replenishment', () => ({ ItemReplenishmentService: class { setNumbers = setNumbers; addVendor = addVendor; needsReordering = needs; view = vi.fn(); updateVendor = vi.fn(); removeVendor = vi.fn(); makePreferred = vi.fn(); } }));
vi.mock('./posting-group', () => ({ ItemPostingGroupService: class { set = setGroup; view = vi.fn(); } }));
vi.mock('./unit-prices', () => ({ ItemUnitPriceService: class { set = setUnitPrice; view = vi.fn(); } }));
vi.mock('./facts', () => ({ ItemFacts: class { header = header; cost = cost; movements = movements; locations = locations; documents = documents; prices = prices; } }));

const actions = await import('./actions');

beforeEach(() => {
  ensureSeeded.mockReset().mockResolvedValue({ id: 'company-1' });
  requirePermission.mockReset().mockResolvedValue('user-1');
  canPermission.mockReset().mockResolvedValue(true);
  header.mockReset().mockResolvedValue({ id: 'prod_1', name: 'Tea' });
  cost.mockReset().mockResolvedValue({ average: 10 });
  movements.mockReset().mockResolvedValue({ rows: [], nextCursor: null });
  locations.mockReset().mockResolvedValue([]);
  add.mockReset().mockResolvedValue([]);
  remove.mockReset().mockResolvedValue([]);
  find.mockReset().mockResolvedValue(null);
  generate.mockReset().mockResolvedValue([]);
  setNumbers.mockReset().mockResolvedValue({});
  addVendor.mockReset().mockResolvedValue([]);
  needs.mockReset().mockResolvedValue({ lines: [], nextCursor: null });
  documents.mockReset().mockResolvedValue({ rows: [], nextCursor: null });
  setGroup.mockReset().mockResolvedValue({ group: null });
  setUnitPrice.mockReset().mockResolvedValue({ units: [] });
  prices.mockReset().mockResolvedValue({ selling: 100, places: [] });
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

  it('send cost with the prices only to a person who may see cost', async () => {
    canPermission.mockImplementation((key: string) => Promise.resolve(key !== 'product_costs:read'));
    await actions.itemPricesAction('prod_1');
    expect(prices).toHaveBeenLastCalledWith('company-1', 'prod_1', false);
    canPermission.mockResolvedValue(true);
    await actions.itemPricesAction('prod_1');
    expect(prices).toHaveBeenLastCalledWith('company-1', 'prod_1', true);
    expect(requirePermission.mock.calls.at(-1)?.[0]).toBe('products:read');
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
    expect(await actions.itemCardAccessAction()).toEqual({ cost: false, bins: false, edit: true, discounts: false, barcodes: false, replenishment: false, posting: false, unitPrices: false });
  });

  it('ask for the barcode permission to change barcodes, and the product permission only to look one up', async () => {
    await actions.addItemBarcodeAction('prod_1', { code: '123' });
    await actions.removeItemBarcodeAction('4b2c1c06-3f5e-4d3c-9d3b-0a7b3f2f9e11');
    await actions.findItemByCodeAction('123');
    expect(requirePermission.mock.calls.map((c: unknown[]) => c[0])).toEqual(['item_barcodes:manage', 'item_barcodes:manage', 'products:read']);
  });

  it('change nothing for a person who may not manage barcodes', async () => {
    requirePermission.mockRejectedValue(new Denied());
    expect(await actions.addItemBarcodeAction('prod_1', { code: '123' })).toMatchObject({ ok: false, forbidden: true });
    expect(await actions.removeItemBarcodeAction('4b2c1c06-3f5e-4d3c-9d3b-0a7b3f2f9e11')).toMatchObject({ ok: false, forbidden: true });
    expect(add).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('refuse a barcode id that is not an id before touching anything', async () => {
    expect(await actions.removeItemBarcodeAction('not-an-id')).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await actions.makeItemBarcodeMainAction(42)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(remove).not.toHaveBeenCalled();
  });

  it('answer a scan of a code nobody has with nothing, not with a refusal, and never look up what is not text', async () => {
    expect(await actions.findItemByCodeAction('999')).toEqual({ ok: true, data: null });
    expect(await actions.findItemByCodeAction({ code: '999' })).toEqual({ ok: true, data: null });
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('ask for the replenishment permission to change numbers and vendors, and for stock reading to see the reorder list', async () => {
    await actions.saveItemNumbersAction('prod_1', null, { reorderPoint: '5' });
    await actions.addItemVendorAction('prod_1', { vendorId: 'x' });
    await actions.needsReorderingAction();
    expect(requirePermission.mock.calls.map((c: unknown[]) => c[0])).toEqual(['item_replenishment:manage', 'item_replenishment:manage', 'inventory:read']);
  });

  it('change nothing for a person who may not manage replenishment', async () => {
    requirePermission.mockRejectedValue(new Denied());
    expect(await actions.saveItemNumbersAction('prod_1', null, { reorderPoint: '5' })).toMatchObject({ ok: false, forbidden: true });
    expect(await actions.addItemVendorAction('prod_1', {})).toMatchObject({ ok: false, forbidden: true });
    expect(setNumbers).not.toHaveBeenCalled();
    expect(addVendor).not.toHaveBeenCalled();
  });

  it('refuse a place or a vendor line that is not an id, before touching anything', async () => {
    expect(await actions.saveItemNumbersAction('prod_1', 'not-an-id', {})).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await actions.saveItemNumbersAction('prod_1', 42, {})).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await actions.removeItemVendorAction('nope')).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(setNumbers).not.toHaveBeenCalled();
  });

  it('treat a blank place as the item itself, and pass the company and person from the server', async () => {
    await actions.saveItemNumbersAction('prod_1', '', { reorderPoint: '5' });
    expect(setNumbers).toHaveBeenCalledWith('company-1', 'prod_1', null, { reorderPoint: '5' }, 'user-1');
  });

  it('carry on the reorder list only from a cursor that is text', async () => {
    await actions.needsReorderingAction({ evil: true });
    await actions.needsReorderingAction('prod_9');
    expect(needs.mock.calls.map((c: unknown[]) => c[1])).toEqual([null, 'prod_9']);
  });

  it('read the documents of an item with the product permission, for the right company, from a cursor that is text', async () => {
    await actions.itemDocumentsAction('prod_1');
    await actions.itemDocumentsAction('prod_1', { evil: true });
    await actions.itemDocumentsAction('prod_1', '2026-12-05T10:11:12.123456Z|quote:1');
    expect(requirePermission.mock.calls.map((c: unknown[]) => c[0])).toEqual(['products:read', 'products:read', 'products:read']);
    expect(documents.mock.calls.map((c: unknown[]) => [c[0], c[2]])).toEqual([['company-1', null], ['company-1', null], ['company-1', '2026-12-05T10:11:12.123456Z|quote:1']]);
    expect(await actions.itemDocumentsAction('bad id')).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('ask for the finance posting permission, not the product one, to give an item a posting group', async () => {
    await actions.setItemPostingGroupAction('prod_1', '4b2c1c06-3f5e-4d3c-9d3b-0a7b3f2f9e11');
    await actions.itemPostingAction('prod_1');
    expect(requirePermission.mock.calls.map((c: unknown[]) => c[0])).toEqual(['posting_setup:edit', 'products:read']);
    expect(setGroup).toHaveBeenCalledWith('company-1', 'prod_1', '4b2c1c06-3f5e-4d3c-9d3b-0a7b3f2f9e11', 'user-1');
  });

  it('change no group for a person who may not edit posting setup', async () => {
    requirePermission.mockRejectedValue(new Denied());
    expect(await actions.setItemPostingGroupAction('prod_1', null)).toMatchObject({ ok: false, forbidden: true });
    expect(setGroup).not.toHaveBeenCalled();
  });

  it('ask for the barcode permission to make a code, and make none for a person without it', async () => {
    await actions.generateItemBarcodeAction('prod_1', { makePrimary: true });
    expect(requirePermission.mock.calls.map((c: unknown[]) => c[0])).toEqual(['item_barcodes:manage']);
    expect(generate).toHaveBeenCalledWith('company-1', 'prod_1', { makePrimary: true }, 'user-1');
    requirePermission.mockRejectedValue(new Denied());
    expect(await actions.generateItemBarcodeAction('prod_1', {})).toMatchObject({ ok: false, forbidden: true });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('ask for the permission to set a standard price, not just to change products, to price a unit', async () => {
    await actions.setItemUnitPriceAction('prod_1', '4b2c1c06-3f5e-4d3c-9d3b-0a7b3f2f9e11', '1300');
    await actions.itemUnitPricesAction('prod_1');
    expect(requirePermission.mock.calls.map((c: unknown[]) => c[0])).toEqual(['products:set_standard_price', 'products:read']);
    expect(setUnitPrice).toHaveBeenCalledWith('company-1', 'prod_1', '4b2c1c06-3f5e-4d3c-9d3b-0a7b3f2f9e11', '1300', 'user-1');
  });

  it('price no unit for a person who may not set a standard price', async () => {
    requirePermission.mockRejectedValue(new Denied());
    expect(await actions.setItemUnitPriceAction('prod_1', 'x', '1')).toMatchObject({ ok: false, forbidden: true });
    expect(setUnitPrice).not.toHaveBeenCalled();
  });
});
