import type { FinanceContext } from '@/server/domains/finance/errors';
import { businessDate } from '@/server/kernel/numbering/business-date';

/** The parts of the container a test needs to pay a top-up the way Finance does: through its payment voucher. */
interface TopUpKit {
  pettyCash: { topUpVoucherId(companyId: string, topUpId: string): Promise<string | null> };
  vendorPayments: {
    approve(ctx: FinanceContext, id: string): Promise<unknown>;
    pay(ctx: FinanceContext, id: string, input: { reference: string; paidOn: string }): Promise<{ number: string; registerId: string }>;
  };
}

/** Approves the payment voucher of a top-up (one person) and pays it (another), as Finance would. For tests and fixtures. */
export async function payTopUp(c: TopUpKit, companyId: string, approver: FinanceContext, payer: FinanceContext, topUpId: string, reference: string): Promise<{ registerId: string; voucherId: string }> {
  const voucherId = await c.pettyCash.topUpVoucherId(companyId, topUpId);
  if (voucherId === null) throw new Error('The top-up has no payment voucher.');
  await c.vendorPayments.approve(approver, voucherId);
  const done = await c.vendorPayments.pay(payer, voucherId, { reference, paidOn: businessDate() });
  return { registerId: done.registerId, voucherId };
}
