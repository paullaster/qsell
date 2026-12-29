import { eq } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { paymentMethods, vendorPaymentVouchers } from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { FinanceError, type FinanceContext } from '@/server/domains/finance/errors';

/** Sends an approved voucher to the vendor's M-Pesa destination through the platform. The voucher's own approval is the approval for the money. */
export async function payThroughMpesa(ctx: FinanceContext, voucherId: string): Promise<{ operationId: string; status: string }> {
  const c = getContainer();
  const plan = await c.vendorPayments.prepareMpesaPayout(ctx, voucherId);
  const { OperationRefused } = await import('@/server/domains/payments/daraja/operations');
  try {
    const r = await c.paymentEngine.disbursements.request({
      companyId: ctx.companyId,
      providerId: plan.providerId,
      methodId: plan.methodId,
      operation: plan.operation,
      preApproved: true,
      input: plan.input,
      requestedBy: ctx.actor.id ?? 'system',
      subject: { type: 'vendor_payment', id: voucherId },
      idempotencyKey: `vendor-payment:${voucherId}:payout:${String(plan.attempt)}`,
      origin: ctx.origin,
    });
    return { operationId: r.op.id, status: r.status };
  } catch (error) {
    if (error instanceof OperationRefused) throw new FinanceError(error.code, error.message);
    throw error;
  }
}

/**
 * When a voucher is approved, its way of paying says to pay on approval, and the provider can pay by itself (an M-Pesa connection), the payment is sent in the name of the last approver, so nobody presses Pay
 * after approving. A voucher paid any other way (a bank transfer, cash, a cheque) needs the reference only the person who pays has, and stays for them,
 * as does one the three-people rule bars this approver from releasing. A refusal here is not an error: the voucher stays approved, with its Pay step.
 */
export async function autoPayAfterApproval(companyId: string, voucherId: string, approverId: string | null): Promise<void> {
  if (approverId === null) return;
  // Whether a payment goes out on approval is the company's choice for each way of paying.
  const [chosen] = await drizzleDb
    .select({ on: paymentMethods.payWhenApproved })
    .from(vendorPaymentVouchers)
    .innerJoin(paymentMethods, eq(paymentMethods.id, vendorPaymentVouchers.methodId))
    .where(eq(vendorPaymentVouchers.id, voucherId));
  if (chosen?.on !== true) return;
  const ctx: FinanceContext = { companyId, actor: { type: 'user', id: approverId }, origin: { surface: 'approvals', action: 'pay_when_approved' } };
  try {
    await payThroughMpesa(ctx, voucherId);
  } catch (error) {
    if (error instanceof FinanceError) return;
    console.error('[vendor payments] paying an approved voucher failed', error);
  }
}
