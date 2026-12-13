import { orderLineParts } from '@/lib/shop-units';
import { lineDisplay, lineFromRow } from '@/lib/unit-rules';
import { getContainer } from '@/server/di/container';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { resolvePublicBaseUrl } from '@/server/domains/auth/account-service';
import { isOrderEmailKind, orderEmail, staffOrderEmail } from '@/lib/order-emails';
import { addressing } from '@/server/domains/email-routing/email-routes';
import { shownPaymentReference } from '@/lib/paymentReference';
import { formatCartAmount, resolveBaseCurrency } from '@/lib/cartMoney';
import { listCurrenciesAction } from '@/server/domains/currencies/actions';
import { orElse } from '@/lib/values';

const PAYMENT_WORDS: Record<string, string> = { mpesa_daraja: 'M-Pesa', kcb_buni: 'KCB Buni', pesapal_v3: 'Card or bank', card_direct: 'Card', jenga_hq: 'Bank', on_account: 'On account', pay_on_delivery: 'Pay on delivery' };

function payLaterOf(method: string): 'account' | 'door' | null {
  if (method === 'on_account') return 'account';
  return method === 'pay_on_delivery' ? 'door' : null;
}

/**
 * Writes about a web shop order: to the shopper (placed, payment received) or, as `staff`, the alert to the company's own people.
 * Who is written to, copied and answered by is the company's setting for that point (Settings, Email routing). The job that calls this is retried
 * by the worker, so a mail server that is down only delays it. Sends at most the one mail for each order and kind (the job key).
 * Returns what happened, for the log.
 */
export async function sendOrderEmail(orderId: string, kind: string, audience: 'customer' | 'staff' = 'customer'): Promise<'sent' | 'no_address' | 'off' | 'gone'> {
  if (!isOrderEmailKind(kind)) return 'gone';
  const c = getContainer();
  const order = await c.orders.getById(orderId);
  // Staff-placed orders are the business's own paperwork; this mail is the shop's.
  if (order?.salesModule !== 'ecommerce') return 'gone';
  const settings = await c.companySettings.ensureSeeded();
  const route = await c.emailRoutes.resolve(settings.id, `shop_order_${kind}_${audience}`, { customerEmail: order.customerEmail });
  if (!route.send) return route.reason === 'This email is switched off.' ? 'off' : 'no_address';
  const base = resolvePublicBaseUrl(settings.publicBaseUrl);
  const token = await c.trackingLinks.tokenFor(settings.id, order.id);
  const trackUrl = token === null ? `${base}/` : `${base}/track/${token}`;
  let currency: ReturnType<typeof resolveBaseCurrency> = null;
  try {
    currency = resolveBaseCurrency(await listCurrenciesAction());
  } catch {
    currency = null;
  }
  const money = (amount: number): string => formatCartAmount(amount, currency);
  const facts = {
    tradingName: orElse(settings.tradingName, 'our shop'),
    customerName: order.customerName,
    orderNumber: order.orderNumber,
    lines: order.items.filter((i) => i.isGift !== true).map((i) => ({ name: i.productName, quantity: orderLineParts(i).quantity, unit: orderLineParts(i).unit, unitPrice: money(lineDisplay(lineFromRow(i)).unitPrice), amount: money(i.totalPrice) })),
    subtotal: money(order.subtotal),
    tax: money(order.tax),
    shipping: order.shippingFee > 0 ? money(order.shippingFee) : null,
    total: money(order.totalAmount),
    paymentWords: PAYMENT_WORDS[order.paymentMethod] ?? 'Online payment',
    reference: orElse(shownPaymentReference(order), '') === '' ? null : shownPaymentReference(order),
    payLater: payLaterOf(order.paymentMethod),
    trackUrl,
  };
  const parts = audience === 'staff' ? staffOrderEmail(kind, { ...facts, customerEmail: order.customerEmail, customerPhone: order.customerPhone }) : orderEmail(kind, facts);
  // The team goes to the orders screen; the shopper follows their own order.
  const actionUrl = audience === 'staff' ? `${base}/admin/orders` : trackUrl;
  const message = await composeEmail({ key: parts.key, vars: parts.vars, details: parts.details, ...(parts.table === undefined ? {} : { table: parts.table }), actionUrl });
  await c.email.send({ ...addressing(route), ...message, sender: { name: orElse(settings.tradingName, 'our shop'), address: settings.email } });
  return 'sent';
}
