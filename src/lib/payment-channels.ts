/**
 * Where a payment method may be used. A method can be offered at the till, in the web shop, on a van, at the customer's door or when
 * staff record a receipt, and each place only offers the methods marked for it. Pure: no clock, no database.
 */
export const PAYMENT_CHANNELS = ['cash_sale', 'web_shop', 'van_sales', 'delivery_door', 'back_office'] as const;
export type PaymentChannel = (typeof PAYMENT_CHANNELS)[number];

export const PAYMENT_CHANNEL_LABELS: Record<PaymentChannel, string> = {
  cash_sale: 'Cash sales at the till',
  web_shop: 'Web shop checkout',
  van_sales: 'Van sales',
  delivery_door: 'Payment at the door on delivery',
  back_office: 'Receipts recorded by staff',
};

export const isPaymentChannel = (value: string): value is PaymentChannel => (PAYMENT_CHANNELS as readonly string[]).includes(value);

/** The channels in the order the screens list them, without repeats or anything unknown. */
export function cleanChannels(values: readonly string[]): PaymentChannel[] {
  return PAYMENT_CHANNELS.filter((c) => values.includes(c));
}

export const usableIn = (method: { channels: readonly string[] }, channel: PaymentChannel): boolean => method.channels.includes(channel);
