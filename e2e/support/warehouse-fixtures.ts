/**
 * Set-up for the warehouse end-to-end tests that a person could not do from the screens, printed as one line of JSON. Run with the
 * end-to-end environment:
 *   tsx e2e/support/warehouse-fixtures.ts layout <tag> [<quantity>]   a place with bins A-1 to A-3 and a receiving bin R-1, working from job lists,
 *                                                                     with a product received into the receiving bin
 *   tsx e2e/support/warehouse-fixtures.ts putaway <place code>         the put-away list for what waits in the place's receiving bin
 *   tsx e2e/support/warehouse-fixtures.ts pick <place code> <product id> <quantity>   a pick list for a made-up order
 *   tsx e2e/support/warehouse-fixtures.ts batches <tag>                an item followed by batch with two batches of five on a shelf, one expiring soon and one late
 *   tsx e2e/support/warehouse-fixtures.ts orderBatches <order number>  the batches the lines of a sales order ask for
 *   tsx e2e/support/warehouse-fixtures.ts pallet <tag>                 a place with bins A-1 to A-4, a product on a shelf and a pallet in A-1 holding it
 *   tsx e2e/support/warehouse-fixtures.ts palletBin <pallet code>      the bin a pallet is in now and what is on it
 *   tsx e2e/support/warehouse-fixtures.ts forget                       remove the products these fixtures made
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { e2eEnvironment } from './env';

async function container() {
  const { getContainer } = await import('@/server/di/container');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const c = getContainer();
  const companyId = (await c.companySettings.ensureSeeded()).id;
  return { c, db, companyId };
}

async function placeId(code: string): Promise<string> {
  const { db, companyId } = await container();
  const [found] = await db.execute<{ id: string }>(sql`SELECT id FROM stock_locations WHERE company_id = ${companyId}::uuid AND lower(code) = lower(${code}) LIMIT 1`);
  if (found === undefined) throw new Error(`e2e fixture: no place ${code}`);
  return found.id;
}

async function layout(tag: string, quantity: string): Promise<Record<string, string>> {
  const { c, db, companyId } = await container();
  const { products } = await import('@/server/db/drizzle/schema');
  const code = `WH${tag}`.toUpperCase().slice(0, 20);
  const place = await c.stockLocations.create(companyId, { code, name: `Warehouse ${tag}`, kind: 'warehouse' });
  await c.stockBins.saveSetup(companyId, place.id, { levels: ['Zone', 'Shelf'], separator: '-', unavailableHandling: 'column', picking: 'system' }, 'e2e');
  const types = await c.stockBins.ensureTypes(companyId);
  const storage = types.find((t) => t.isSystem && t.role === 'storage');
  const receiving = types.find((t) => t.isSystem && t.role === 'receiving');
  await c.stockBins.createLayout(companyId, place.id, { patterns: ['A', '1 to 3'], binTypeId: storage?.id }, 'e2e');
  await c.stockBins.createLayout(companyId, place.id, { patterns: ['R', '1'], binTypeId: receiving?.id }, 'e2e');
  await c.stockBinModes.goLive(companyId, place.id, 'e2e');
  await c.stockBinModes.setDirected(companyId, place.id, true, 'End-to-end test', 'e2e');
  const [template] = await db.execute<{ item_type_id: string }>(sql`SELECT item_type_id FROM products WHERE name = 'Rice 5kg' AND deleted_at IS NULL LIMIT 1`);
  if (template === undefined) throw new Error('e2e fixture: the seed has no product to copy');
  const name = `Shelf ${tag}`;
  const id = `prod_wh_${tag}`;
  await db.insert(products).values({ id, sku: `WH-${tag}`.toUpperCase(), stockCode: `WHS-${tag}`.toUpperCase(), name, slug: `shelf-${tag}`.toLowerCase(), itemTypeId: template.item_type_id, price: '250', costPrice: '100', taxRate: '0', isTaxInclusive: true, stockQuantity: 0, categoryName: 'E2E Pantry' });
  await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId: id, locationId: place.id, type: 'opening', quantity: Number(quantity), unitCost: 100, documentType: 'e2e', documentId: randomUUID(), actor: { type: 'job' } }));
  return { code, locationId: place.id, name, id };
}

async function putaway(code: string): Promise<Record<string, string>> {
  const { c, companyId } = await container();
  const made = await c.stockTasks.createPutAwayList(companyId, await placeId(code), 'e2e');
  return { number: made?.number ?? '', id: made?.id ?? '', tasks: String(made?.tasks ?? 0) };
}

async function pick(code: string, productId: string, quantity: string): Promise<Record<string, string>> {
  const { c, companyId } = await container();
  const made = await c.stockTasks.createPickList(companyId, await placeId(code), 'e2e', { type: 'order', id: `ord_e2e_${randomUUID()}` }, [{ productId, quantity: Number(quantity) }]);
  return { number: made.number, id: made.id, tasks: String(made.tasks) };
}

async function batches(tag: string): Promise<Record<string, string>> {
  const { c, db, companyId } = await container();
  const { products } = await import('@/server/db/drizzle/schema');
  const code = `WB${tag}`.toUpperCase().slice(0, 20);
  const place = await c.stockLocations.create(companyId, { code, name: `Batches ${tag}`, kind: 'warehouse' });
  await c.stockBins.saveSetup(companyId, place.id, { levels: ['Zone', 'Shelf'], separator: '-', unavailableHandling: 'column', picking: 'system' }, 'e2e');
  const types = await c.stockBins.ensureTypes(companyId);
  await c.stockBins.createLayout(companyId, place.id, { patterns: ['A', '1 to 3'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }, 'e2e');
  await c.stockBins.createLayout(companyId, place.id, { patterns: ['R', '1'], binTypeId: types.find((t) => t.isSystem && t.role === 'receiving')?.id }, 'e2e');
  await c.stockBinModes.goLive(companyId, place.id, 'e2e');
  const [template] = await db.execute<{ item_type_id: string }>(sql`SELECT item_type_id FROM products WHERE name = 'Rice 5kg' AND deleted_at IS NULL LIMIT 1`);
  if (template === undefined) throw new Error('e2e fixture: the seed has no product to copy');
  const name = `Juice ${tag}`;
  const id = `prod_wh_${tag}`;
  await db.insert(products).values({ id, sku: `WB-${tag}`.toUpperCase(), stockCode: `WBS-${tag}`.toUpperCase(), name, slug: `juice-${tag}`.toLowerCase(), itemTypeId: template.item_type_id, price: '120', costPrice: '60', taxRate: '0', isTaxInclusive: true, stockQuantity: 10, tracking: 'lot_expiry', categoryName: 'E2E Pantry' });
  const day = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const early = `EARLY${tag}`.toUpperCase();
  const late = `LATE${tag}`.toUpperCase();
  for (const [lot, expiresOn] of [[early, day(20)], [late, day(200)]] as const) {
    const line = randomUUID();
    await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId: id, locationId: place.id, type: 'opening', quantity: 5, unitCost: 60, documentType: 'e2e', documentId: line, documentLineId: line, actor: { type: 'job' }, lot: { code: lot, expiresOn } }));
  }
  // The old counter and journal say 10 as well, as they would for stock that was received: the check of the whole company finds the old and new side agreeing.
  const { inventoryMovements } = await import('@/server/db/drizzle/schema');
  await db.insert(inventoryMovements).values({ id: `mv_${randomUUID()}`, productId: id, productName: name, changeAmount: 10, previousStock: 0, newStock: 10, changeType: 'restock', referenceId: `wb-${tag}` });
  const [from] = await db.execute<{ id: string }>(sql`SELECT id FROM stock_bins WHERE location_id = ${place.id}::uuid AND full_code = 'R-1'`);
  const [to] = await db.execute<{ id: string }>(sql`SELECT id FROM stock_bins WHERE location_id = ${place.id}::uuid AND full_code = 'A-1'`);
  const lots = [...(await db.execute<{ id: string; code: string }>(sql`SELECT id, code FROM stock_lots WHERE product_id = ${id}`))];
  for (const lot of lots) await c.stockBinStock.move(companyId, place.id, { productId: id, fromBinId: from?.id, toBinId: to?.id, quantity: 5, lotId: lot.id }, 'e2e');
  return { code, name, id, early, late, slug: `juice-${tag}`.toLowerCase(), earlyOn: day(20), lateOn: day(200) };
}

async function batchesOfProduct(productId: string): Promise<Record<string, string>> {
  const { db } = await container();
  const rows = [...(await db.execute<{ code: string | null }>(sql`SELECT l.code FROM order_items oi LEFT JOIN stock_lots l ON l.id = oi.lot_id WHERE oi.product_id = ${productId} ORDER BY oi.id`))];
  return { codes: rows.map((r) => r.code ?? '-').join(',') };
}

async function batchesOfOrder(number: string): Promise<Record<string, string>> {
  const { db } = await container();
  const rows = [...(await db.execute<{ code: string | null }>(sql`SELECT l.code FROM order_items oi JOIN orders o ON o.id = oi.order_id LEFT JOIN stock_lots l ON l.id = oi.lot_id WHERE o.order_number = ${number} ORDER BY oi.line_no`))];
  return { codes: rows.map((r) => r.code ?? '-').join(',') };
}

async function pallet(tag: string): Promise<Record<string, string>> {
  const { c, db, companyId } = await container();
  const { products } = await import('@/server/db/drizzle/schema');
  const code = `WP${tag}`.toUpperCase().slice(0, 20);
  const place = await c.stockLocations.create(companyId, { code, name: `Pallets ${tag}`, kind: 'warehouse' });
  await c.stockBins.saveSetup(companyId, place.id, { levels: ['Zone', 'Shelf'], separator: '-', unavailableHandling: 'column', picking: 'system' }, 'e2e');
  const types = await c.stockBins.ensureTypes(companyId);
  await c.stockBins.createLayout(companyId, place.id, { patterns: ['A', '1 to 4'], binTypeId: types.find((t) => t.isSystem && t.role === 'storage')?.id }, 'e2e');
  await c.stockBins.createLayout(companyId, place.id, { patterns: ['R', '1'], binTypeId: types.find((t) => t.isSystem && t.role === 'receiving')?.id }, 'e2e');
  await c.stockBinModes.goLive(companyId, place.id, 'e2e');
  const [template] = await db.execute<{ item_type_id: string }>(sql`SELECT item_type_id FROM products WHERE name = 'Rice 5kg' AND deleted_at IS NULL LIMIT 1`);
  if (template === undefined) throw new Error('e2e fixture: the seed has no product to copy');
  const name = `Crate ${tag}`;
  const id = `prod_wh_${tag}`;
  await db.insert(products).values({ id, sku: `WP-${tag}`.toUpperCase(), stockCode: `WPS-${tag}`.toUpperCase(), name, slug: `crate-${tag}`.toLowerCase(), itemTypeId: template.item_type_id, price: '90', costPrice: '50', taxRate: '0', isTaxInclusive: true, stockQuantity: 0, categoryName: 'E2E Pantry' });
  const line = randomUUID();
  await db.transaction((tx) => c.stockLedger.post(tx, { companyId, productId: id, locationId: place.id, type: 'opening', quantity: 24, unitCost: 50, documentType: 'e2e', documentId: line, documentLineId: line, actor: { type: 'job' } }));
  const [from] = await db.execute<{ id: string }>(sql`SELECT id FROM stock_bins WHERE location_id = ${place.id}::uuid AND full_code = 'R-1'`);
  const [a1] = await db.execute<{ id: string }>(sql`SELECT id FROM stock_bins WHERE location_id = ${place.id}::uuid AND full_code = 'A-1'`);
  await c.stockBinStock.move(companyId, place.id, { productId: id, fromBinId: from?.id, toBinId: a1?.id, quantity: 24 }, 'e2e');
  const made = await c.stockHandlingUnits.create(companyId, 'e2e', { locationId: place.id, kind: 'pallet', binId: a1?.id ?? '', note: `E2E ${tag}` });
  await c.stockHandlingUnits.pack(companyId, made.id, { productId: id, quantity: 20 });
  return { code, name, id, unit: made.code, unitId: made.id, placeId: place.id };
}

async function palletBin(unitCode: string): Promise<Record<string, string>> {
  const { c, companyId } = await container();
  const view = await c.stockHandlingUnits.byCode(companyId, unitCode);
  return { bin: view.binCode ?? '', lines: view.lines.map((l) => `${l.productName}:${String(l.quantity)}`).join(',') };
}

async function forget(): Promise<Record<string, string>> {
  const { db } = await container();
  const gone = [...(await db.execute<{ id: string }>(sql`SELECT id FROM products WHERE id LIKE 'prod_wh_%'`))];
  let removed = 0;
  for (const g of gone) {
    try {
      await db.execute(sql`DELETE FROM products WHERE id = ${g.id}`);
      removed += 1;
    } catch {
      // A product with stock history is kept by the ledger.
    }
  }
  return { removed: String(removed) };
}

async function main(): Promise<void> {
  const [command, a, b, d] = process.argv.slice(2);
  let result: Record<string, string>;
  if (command === 'layout' && a !== undefined) result = await layout(a, b ?? '12');
  else if (command === 'putaway' && a !== undefined) result = await putaway(a);
  else if (command === 'pick' && a !== undefined && b !== undefined && d !== undefined) result = await pick(a, b, d);
  else if (command === 'batches' && a !== undefined) result = await batches(a);
  else if (command === 'orderBatches' && a !== undefined) result = await batchesOfOrder(a);
  else if (command === 'pallet' && a !== undefined) result = await pallet(a);
  else if (command === 'palletBin' && a !== undefined) result = await palletBin(a);
  else if (command === 'productBatches' && a !== undefined) result = await batchesOfProduct(a);
  else if (command === 'forget') result = await forget();
  else throw new Error('usage: warehouse-fixtures layout <tag> [<quantity>] | putaway <place code> | pick <place code> <product id> <quantity> | batches <tag> | orderBatches <order number> | pallet <tag> | palletBin <pallet code> | forget');
  process.stdout.write(`FIXTURE ${JSON.stringify(result)}\n`);
}

/** Runs one of the tools above from a test and returns its answer. */
export function warehouseTool(...args: string[]): Record<string, string> {
  const output = execFileSync('pnpm', ['exec', 'tsx', 'e2e/support/warehouse-fixtures.ts', ...args], { env: { ...process.env, ...e2eEnvironment() }, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const line = output.split('\n').find((l) => l.startsWith('FIXTURE '));
  if (line === undefined) throw new Error(`the warehouse tool printed nothing usable: ${output.slice(-500)}`);
  return JSON.parse(line.slice('FIXTURE '.length)) as Record<string, string>;
}

export const warehouseLayout = (tag: string, quantity = 12): { code: string; name: string; id: string } => {
  const made = warehouseTool('layout', tag, String(quantity));
  return { code: made.code ?? '', name: made.name ?? '', id: made.id ?? '' };
};
export const putAwayList = (code: string): { number: string; id: string } => {
  const made = warehouseTool('putaway', code);
  return { number: made.number ?? '', id: made.id ?? '' };
};
export const pickList = (code: string, productId: string, quantity: number): { number: string; id: string } => {
  const made = warehouseTool('pick', code, productId, String(quantity));
  return { number: made.number ?? '', id: made.id ?? '' };
};
export const batchItem = (tag: string): { code: string; name: string; id: string; early: string; late: string; slug: string; earlyOn: string; lateOn: string } => {
  const made = warehouseTool('batches', tag);
  return { code: made.code ?? '', name: made.name ?? '', id: made.id ?? '', early: made.early ?? '', late: made.late ?? '', slug: made.slug ?? '', earlyOn: made.earlyOn ?? '', lateOn: made.lateOn ?? '' };
};
export const productBatches = (productId: string): string[] => (warehouseTool('productBatches', productId).codes ?? '').split(',');
export const orderBatches = (number: string): string[] => (warehouseTool('orderBatches', number).codes ?? '').split(',');
export const palletFixture = (tag: string): { code: string; name: string; id: string; unit: string } => {
  const made = warehouseTool('pallet', tag);
  return { code: made.code ?? '', name: made.name ?? '', id: made.id ?? '', unit: made.unit ?? '' };
};
export const palletState = (unitCode: string): { bin: string; lines: string } => {
  const made = warehouseTool('palletBin', unitCode);
  return { bin: made.bin ?? '', lines: made.lines ?? '' };
};
export const forgetWarehouse = (): void => void warehouseTool('forget');

if (process.argv[1]?.endsWith('warehouse-fixtures.ts') === true) {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    },
  );
}
