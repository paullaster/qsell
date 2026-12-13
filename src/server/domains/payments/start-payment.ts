import { getContainer } from '@/server/di/container';
import type { StageSource } from '@/lib/order-stages';
import { amountDue } from '@/server/domains/orders/amount-due';
import { paymentUsesPhone } from '@/lib/payment-phone';
import { toKenyanMsisdn } from '@/lib/phone';
import { has, orElse } from '@/lib/values';
import type { PaymentChannel } from '@/lib/payment-channels';
import type { PaymentProviderCode } from './types';

export interface StartedPayment {
  attemptId: string;
  status: string;
  redirectUrl?: string | null;
  customerMessage?: string;
  errorMessage?: string | null;
}

/**
 * Starts a payment for an order. This is server code, not an action a browser can call: `payerPhone` is the number the
 * prompt is sent to, and it is only ever passed by code that has already checked it (the checkout). If none is passed the
 * number the order already holds is used, so a public action can never point a prompt at a number of the caller's choosing.
 *
 * The number used is written on the payment attempt, and on the order when the method works through a phone.
 */
export async function startOrderPayment(input: { orderId: string; providerCode: PaymentProviderCode; payerPhone?: string | null; source?: StageSource; /** Ask for this much, not the whole of what is due (a part of a sale paid by M-Pesa at the till). */ amount?: number; /** The branch whose payment set-up is used; the default branch when left out. */ branchId?: string; channel?: PaymentChannel }): Promise<StartedPayment> {
  const { companySettings, organizations, payments, orders, branches } = getContainer();
  const company = await companySettings.ensureSeeded();
  const branch = has(input.branchId) ? await branches.getById(input.branchId) : (await organizations.ensureDefaultOrgAndBranch(company.id, orElse(company.tradingName, company.legalName))).branch;
  if (branch?.companyId !== company.id) throw new Error('Branch not found');
  const order = await orders.getById(input.orderId);
  if (!order) throw new Error('Order not found');
  const due = amountDue(order);
  if (due <= 0) throw new Error('Nothing is left to pay on this order.');
  if (input.amount !== undefined && !(input.amount > 0 && Math.round(input.amount * 100) <= Math.round(due * 100))) throw new Error('That is more than what is left to pay on this order.');

  const usesPhone = paymentUsesPhone(input.providerCode);
  const chosen = has(input.payerPhone) ? input.payerPhone : null;
  const phone = usesPhone ? (toKenyanMsisdn(chosen ?? order.paymentPhone ?? order.customerPhone) ?? orElse(order.customerPhone, '')) : (chosen ?? order.customerPhone);

  const { attempt, result } = await payments.initiatePayment({
    branch,
    providerCode: input.providerCode,
    orderId: order.id,
    orderNumber: order.orderNumber,
    amount: input.amount ?? due,
    currency: order.currency,
    customerName: order.customerName,
    customerEmail: order.customerEmail,
    customerPhone: phone,
    recordPhone: usesPhone || chosen !== null ? toKenyanMsisdn(phone) : null,
    ...(input.source === undefined ? {} : { stageSource: input.source }),
    ...(input.channel === undefined ? {} : { channel: input.channel }),
    description: `Order ${order.orderNumber}`,
  });
  return {
    attemptId: attempt.id,
    status: attempt.status,
    redirectUrl: attempt.redirectUrl,
    customerMessage: result.customerMessage,
    errorMessage: attempt.errorMessage,
  };
}
