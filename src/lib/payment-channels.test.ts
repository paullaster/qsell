import { describe, expect, it } from 'vitest';
import { cleanChannels, isPaymentChannel, usableIn, PAYMENT_CHANNELS } from './payment-channels';

describe('payment channels', () => {
  it('keeps the known channels in screen order and drops the rest', () => {
    expect(cleanChannels(['web_shop', 'nonsense', 'cash_sale', 'web_shop'])).toEqual(['cash_sale', 'web_shop']);
  });
  it('knows a channel when it sees one', () => {
    expect(PAYMENT_CHANNELS.every(isPaymentChannel)).toBe(true);
    expect(isPaymentChannel('till')).toBe(false);
  });
  it('says whether a method is marked for a channel', () => {
    expect(usableIn({ channels: ['cash_sale'] }, 'cash_sale')).toBe(true);
    expect(usableIn({ channels: ['cash_sale'] }, 'web_shop')).toBe(false);
  });
});
