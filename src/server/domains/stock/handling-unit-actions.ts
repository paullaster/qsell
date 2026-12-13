'use server';

import { getContainer } from '@/server/di/container';
import { idOf, objectOf, runStock } from './action-support';
import { StockError } from './errors';

const PATHS = ['/admin/inventory/bins'];

const numberOrNull = (v: unknown): number | null => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : null);

/** The pallets, cases and cages of a place, newest code first, narrowed by what is typed (a code or a bin). */
export async function handlingUnitsPageAction(input: unknown) {
  return await runStock('stock:bins_view', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockHandlingUnits.page(ctx.companyId, {
      ...(typeof i.locationId === 'string' && i.locationId !== '' ? { locationId: idOf(i.locationId, 'location') } : {}),
      query: typeof i.query === 'string' ? i.query : '',
      state: typeof i.state === 'string' ? i.state : 'active',
      ...(typeof i.after === 'string' ? { after: i.after } : {}),
    });
  });
}

export async function handlingUnitAction(unitId: unknown) {
  return await runStock('stock:bins_view', async (ctx) => await getContainer().stockHandlingUnits.get(ctx.companyId, idOf(unitId, 'pallet')));
}

/** The pallet a scan or a typed code names, with what is on it and where it is. */
export async function handlingUnitByCodeAction(scanned: unknown) {
  return await runStock('stock:bins_view', async (ctx) => await getContainer().stockHandlingUnits.byCode(ctx.companyId, typeof scanned === 'string' ? scanned : ''));
}

export async function looseStockAction(unitId: unknown) {
  return await runStock('stock:bins_view', async (ctx) => ({ rows: await getContainer().stockHandlingUnits.looseStock(ctx.companyId, idOf(unitId, 'pallet')) }));
}

export async function createHandlingUnitAction(input: unknown) {
  return await runStock('stock:bins_move', async (ctx) => {
    const i = objectOf(input);
    return await getContainer().stockHandlingUnits.create(ctx.companyId, ctx.userId, { locationId: idOf(i.locationId, 'location'), kind: i.kind, binId: idOf(i.binId, 'bin'), note: typeof i.note === 'string' ? i.note : '' });
  }, PATHS);
}

export async function packHandlingUnitAction(unitId: unknown, input: unknown) {
  return await runStock('stock:bins_move', async (ctx) => {
    const i = objectOf(input);
    const q = numberOrNull(i.quantity);
    if (typeof i.productId !== 'string' || i.productId === '' || i.productId.length > 100) throw new StockError('Choose the product.', 'BAD_INPUT');
    await getContainer().stockHandlingUnits.pack(ctx.companyId, idOf(unitId, 'pallet'), { productId: i.productId, lotId: typeof i.lotId === 'string' && i.lotId !== '' ? idOf(i.lotId, 'batch') : null, quantity: q ?? Number.NaN });
    return { done: true };
  }, PATHS);
}

export async function unpackHandlingUnitAction(unitId: unknown, lineId: unknown, quantity: unknown) {
  return await runStock('stock:bins_move', async (ctx) => {
    await getContainer().stockHandlingUnits.unpack(ctx.companyId, idOf(unitId, 'pallet'), idOf(lineId, 'line'), numberOrNull(quantity));
    return { done: true };
  }, PATHS);
}

export async function moveHandlingUnitAction(unitId: unknown, toBinId: unknown, version: unknown) {
  return await runStock('stock:bins_move', async (ctx) => await getContainer().stockHandlingUnits.move(ctx.companyId, ctx.userId, idOf(unitId, 'pallet'), idOf(toBinId, 'bin'), typeof version === 'number' ? version : undefined), PATHS);
}

/** Moves a pallet to the bin a scan or a typed code names (what the phone does). */
export async function moveHandlingUnitToCodeAction(unitId: unknown, scannedBin: unknown) {
  return await runStock('stock:bins_move', async (ctx) => {
    const svc = getContainer().stockHandlingUnits;
    const unit = await svc.get(ctx.companyId, idOf(unitId, 'pallet'));
    const to = await svc.binByCode(ctx.companyId, unit.locationId, typeof scannedBin === 'string' ? scannedBin : '');
    return await svc.move(ctx.companyId, ctx.userId, unit.id, to);
  }, PATHS);
}

export async function dissolveHandlingUnitAction(unitId: unknown) {
  return await runStock('stock:bins_move', async (ctx) => {
    await getContainer().stockHandlingUnits.dissolve(ctx.companyId, idOf(unitId, 'pallet'));
    return { done: true };
  }, PATHS);
}
