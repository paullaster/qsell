import { eq } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { vendorAdvancePayments, vendorPaymentVouchers, vendorSettings, type VendorAdvancePaymentRow } from '@/server/db/drizzle/schema';
import { FinanceError } from '@/server/domains/finance/errors';

type Reader = Pick<DrizzleDb, 'select'>;

/**
 * The asset account a paid supplier advance is held in until it is used: the supplier's prepayments account for goods, the company's prepaid
 * expenses account for a service, and its capital advances account for a capital asset. The last two are set in the advance settings, and
 * an advance of that kind cannot be paid until they are.
 */
export async function advanceAssetAccount(db: Reader, companyId: string, purpose: VendorAdvancePaymentRow['purpose'], groupPrepaymentsAccountId: string | null): Promise<string> {
  if (purpose === 'goods') {
    if (groupPrepaymentsAccountId === null) throw new FinanceError('POSTING_GROUP', 'The supplier’s posting group has no prepayments account for advances.');
    return groupPrepaymentsAccountId;
  }
  const [row] = await db.select({ prepaid: vendorSettings.prepaidExpenseAccountId, capital: vendorSettings.capitalAdvanceAccountId }).from(vendorSettings).where(eq(vendorSettings.companyId, companyId));
  const chosen = purpose === 'service' ? row?.prepaid : row?.capital;
  if (chosen === null || chosen === undefined) throw new FinanceError('NOT_SET_UP', purpose === 'service' ? 'Choose the prepaid expenses account under Settings, Finance, Advance Payment, before an advance for a service is paid.' : 'Choose the capital advances account under Settings, Finance, Advance Payment, before an advance for a capital asset is paid.');
  return chosen;
}

/** The advance a paid voucher's ledger entry belongs to, when it belongs to one. */
export async function advanceOfLedgerEntry(db: Reader, ledgerEntryId: string): Promise<VendorAdvancePaymentRow | undefined> {
  const [row] = await db.select({ a: vendorAdvancePayments }).from(vendorPaymentVouchers).innerJoin(vendorAdvancePayments, eq(vendorAdvancePayments.voucherId, vendorPaymentVouchers.id)).where(eq(vendorPaymentVouchers.ledgerEntryId, ledgerEntryId));
  return row?.a;
}
