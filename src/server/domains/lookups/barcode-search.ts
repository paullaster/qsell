import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { MAX_BARCODE_LENGTH, normaliseCode } from '@/lib/barcodes';

/**
 * A list of products also finds an item by an exact barcode: a scanner types the code into the search box, and the item it stands for
 * is found whatever its name. Exact, not "contains", so a short code never matches by accident.
 */
export function scannedBarcode(productId: AnyPgColumn, companyId: string, query: string): SQL | undefined {
  const code = normaliseCode(query);
  if (code.length > MAX_BARCODE_LENGTH || !/^[A-Z0-9._/-]+$/.test(code)) return undefined;
  return sql`EXISTS (SELECT 1 FROM item_barcodes ib WHERE ib.product_id = ${productId} AND ib.company_id = ${companyId}::uuid AND ib.code = ${code})`;
}

/**
 * The same exact-code match for the public shop, which has no signed-in company: the shop's own company, as stock is. A code is printed
 * on the goods, so finding the item by it tells nobody anything they could not read off the shelf.
 */
export function scannedBarcodeInShop(productId: AnyPgColumn, query: string): SQL | undefined {
  const code = normaliseCode(query);
  if (code.length < 6 || code.length > MAX_BARCODE_LENGTH || !/^[A-Z0-9._/-]+$/.test(code)) return undefined;
  return sql`EXISTS (SELECT 1 FROM item_barcodes ib WHERE ib.product_id = ${productId} AND ib.company_id = stock_current_company() AND ib.code = ${code})`;
}
