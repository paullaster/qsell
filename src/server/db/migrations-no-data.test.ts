// Rule 33: a migration changes the shape of the database, never inserts default rows.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Migrations before 0335 that insert rows. A known gap: the list only shrinks.
const KNOWN_GAPS = new Set([
  '0018_media_assets.sql',
  '0036_pricing_under_sales.sql',
  '0039_reporting_indexes_and_permissions.sql',
  '0041_finance_f1_receivables.sql',
  '0046_approvals_request_permission.sql',
  '0048_payment_providers_and_methods.sql',
  '0054_finance_inventory_postings.sql',
  '0055_finance_issue_postings.sql',
  '0064_units_of_measure.sql',
  '0065_decimal_quantities.sql',
  '0066_unit_permissions.sql',
  '0069_inventory_value_running_totals.sql',
  '0106_order_stage_timeline.sql',
  '0109_stock_locations_ledger.sql',
  '0112_stock_permissions.sql',
  '0113_stock_integrity_runs.sql',
  '0115_delivery_zones.sql',
  '0117_charge_policies.sql',
  '0206_quantity_columns_to_trillion.sql',
  '0244_item_card_permissions.sql',
  '0245_item_barcodes.sql',
  '0246_item_replenishment.sql',
  '0271_places.sql',
  '0293_payment_voucher_permissions.sql',
  '0298_advance_payments.sql',
  '0329_one_base_currency.sql',
]);

const dir = join(process.cwd(), 'drizzle');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql'));

describe('migrations create no default data (rule 33)', () => {
  it('no migration after 0334 inserts rows', () => {
    const offenders = files.filter(
      (f) =>
        Number.parseInt(f.slice(0, 4), 10) > 334 &&
        /insert\s+into/i.test(readFileSync(join(dir, f), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it('the list of known gaps names only migrations that still insert', () => {
    const stale = [...KNOWN_GAPS].filter(
      (f) => !/insert\s+into/i.test(readFileSync(join(dir, f), 'utf8')),
    );
    expect(stale).toEqual([]);
  });
});
