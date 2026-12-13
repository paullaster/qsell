import { describe, expect, it } from 'vitest';
import { originalOf } from './email-templates/render';
import { orderEmail, staffOrderEmail, usableEmail, type OrderEmailFacts } from './order-emails';

const orderEmailContent = (...args: Parameters<typeof orderEmail>) => originalOf(orderEmail(...args));
const staffOrderEmailContent = (...args: Parameters<typeof staffOrderEmail>) => originalOf(staffOrderEmail(...args));

const facts: OrderEmailFacts = { tradingName: 'Acme', customerName: 'Amina Wanjiru', orderNumber: 'SO-26-000001', lines: [{ name: 'Tea', quantity: '2', unit: 'PCS', unitPrice: 'KES 100.00', amount: 'KES 200.00' }], subtotal: 'KES 200.00', tax: 'KES 0.00', shipping: 'KES 150.00', total: 'KES 350.00', paymentWords: 'M-Pesa', reference: 'QWE123', payLater: null, trackUrl: 'https://x.test/track/t' };

describe('order emails', () => {
  it('says the order is held and confirmed on payment when it is to be paid now', () => {
    const c = orderEmailContent('placed', facts);
    expect(c.subject).toBe('We have your order SO-26-000001');
    expect(c.greeting).toBe('Hello Amina,');
    expect(c.body).toContain('confirmed when your payment is received');
    expect(orderEmail('placed', facts).table?.rows).toEqual([['Tea', '2', 'PCS', 'KES 100.00', 'KES 200.00']]);
    expect(orderEmail('placed', facts).table?.columns.map((x) => x.label)).toEqual(['Item', 'Qty', 'Unit', 'Unit price', 'Amount']);
    expect(c.details.at(-1)).toEqual(['Total', 'KES 350.00']);
  });
  it('says what is due for an order on account or to be paid at the door', () => {
    expect(orderEmailContent('placed', { ...facts, payLater: 'door' }).body).toContain('You pay when it arrives');
    expect(orderEmailContent('placed', { ...facts, payLater: 'account' }).body).toContain('added to your account');
  });
  it('confirms the payment with its reference', () => {
    const c = orderEmailContent('paid', facts);
    expect(c.subject).toBe('Payment received for order SO-26-000001');
    expect(c.details).toContainEqual(['Payment reference', 'QWE123']);
  });
  it('leaves out delivery and the reference when there are none, and greets without a name', () => {
    const c = orderEmailContent('paid', { ...facts, shipping: null, reference: null, customerName: '' });
    expect(c.greeting).toBe('Hello,');
    expect(c.details.some(([k]) => k === 'Delivery' || k === 'Payment reference')).toBe(false);
  });
  it('writes only to an address that can be right', () => {
    expect(usableEmail(' A@B.co ')).toBe('a@b.co');
    expect(usableEmail('')).toBeNull();
    expect(usableEmail('nope')).toBeNull();
  });
});

describe('the alert to staff about a web shop order', () => {
  const staffFacts = { ...facts, customerEmail: 'amina@customer.test', customerPhone: '0711222333' };
  it('says who placed it, how to reach them, what and how much, and whether it waits for payment', () => {
    const c = staffOrderEmailContent('placed', staffFacts);
    expect(c.subject).toBe('New web shop order SO-26-000001 from Amina Wanjiru');
    expect(c.body).toContain('Waiting for payment');
    expect(c.details).toContainEqual(['Phone', '0711222333']);
    expect(orderEmail('placed', facts).table?.rows).toEqual([['Tea', '2', 'PCS', 'KES 100.00', 'KES 200.00']]);
    expect(orderEmail('placed', facts).table?.columns.map((x) => x.label)).toEqual(['Item', 'Qty', 'Unit', 'Unit price', 'Amount']);
    expect(staffOrderEmailContent('placed', { ...staffFacts, payLater: 'door' }).body).toContain('paid at the door');
    expect(staffOrderEmailContent('placed', { ...staffFacts, payLater: 'account' }).body).toContain('customer\'s account');
  });
  it('says an order was paid with its reference, and leaves out contact details that are not there', () => {
    const c = staffOrderEmailContent('paid', { ...staffFacts, customerEmail: null, customerPhone: '', customerName: '' });
    expect(c.subject).toBe('Order SO-26-000001 is paid (KES 350.00)');
    expect(c.details).toContainEqual(['Payment reference', 'QWE123']);
    expect(c.details.some(([k]) => k === 'Email' || k === 'Phone')).toBe(false);
    expect(c.body).toContain('A shopper paid');
  });
});
