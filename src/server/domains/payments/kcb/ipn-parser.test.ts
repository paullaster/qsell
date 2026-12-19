import { describe, expect, it } from 'vitest';
import { kcbAmountCents, parseKcbIpn, parseKcbTime } from './ipn-parser';

const sample = {
  transactionReference: 'FT00026252',
  requestId: 'c7d702cb-6b5f-4fa6-8b57-436d0f789017',
  channelCode: '202',
  timestamp: '20211111103005',
  transactionAmount: '100.00',
  currency: 'KES',
  customerReference: 'INV-0001',
  customerName: 'John Doe',
  customerMobileNumber: '25471111111',
  balance: '100000.00',
  narration: 'Payment for goods',
  creditAccountIdentifier: 'JD001',
  organizationShortCode: '777777',
  tillNumber: '150150',
};

describe('KCB Buni notification: reading the body', () => {
  it('reads the sample in KCB\'s document', () => {
    const r = parseKcbIpn(sample);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ipn).toMatchObject({ transactionReference: 'FT00026252', amountCents: 10000, currency: 'KES', customerReference: 'INV-0001', tillNumber: '150150', organizationShortCode: '777777' });
    expect(r.ipn.occurredAt?.toISOString()).toBe('2021-11-11T07:30:05.000Z');
  });

  it('does not carry the account balance', () => {
    const r = parseKcbIpn(sample);
    expect(JSON.stringify(r)).not.toContain('100000');
  });

  it.each([
    ['nothing', null],
    ['an array', [sample]],
    ['a text', 'FT1'],
    ['an empty object', {}],
  ])('refuses %s', (_name, body) => {
    expect(parseKcbIpn(body).ok).toBe(false);
  });

  it.each([
    ['no transaction reference', { ...sample, transactionReference: '' }],
    ['a reference with odd characters', { ...sample, transactionReference: 'FT1; DROP TABLE x' }],
    ['a reference that is too long', { ...sample, transactionReference: 'A'.repeat(65) }],
    ['no request id', { ...sample, requestId: undefined }],
    ['no currency', { ...sample, currency: '' }],
    ['a currency that is not three letters', { ...sample, currency: 'KESS1' }],
  ])('refuses %s', (_name, body) => {
    expect(parseKcbIpn(body)).toMatchObject({ ok: false, code: 'UNREADABLE' });
  });

  it('refuses a notification that names no till and no shortcode', () => {
    expect(parseKcbIpn({ ...sample, tillNumber: '', organizationShortCode: undefined })).toMatchObject({ ok: false, code: 'NO_SHORTCODE' });
  });

  it('accepts a till payment with no customer reference, name or phone', () => {
    const r = parseKcbIpn({ ...sample, customerReference: '', customerName: '', customerMobileNumber: '' });
    expect(r.ok && r.ipn.customerReference).toBe(null);
    expect(r.ok && r.ipn.customerMobile).toBe(null);
  });

  it('strips control characters from free text and cuts it to length', () => {
    const r = parseKcbIpn({ ...sample, narration: `a\u0000b\n${'x'.repeat(500)}` });
    expect(r.ok && r.ipn.narration).toBeTruthy();
    expect(r.ok && r.ipn.narration?.length).toBeLessThanOrEqual(200);
    expect(r.ok && r.ipn.narration?.includes('\n')).toBe(false);
    expect(r.ok && r.ipn.narration?.includes(String.fromCharCode(0))).toBe(false);
  });
});

describe('KCB Buni notification: the amount', () => {
  it.each([
    ['100.00', 10000],
    ['100', 10000],
    ['0.50', 50],
    ['1234567.89', 123456789],
    [100.5, 10050],
    [' 15.1 ', 1510],
  ])('%s is %s cents', (value, cents) => {
    expect(kcbAmountCents(value)).toBe(cents);
  });

  it.each(['0', '0.00', '-5.00', '+5', '1,000.00', '1e3', '10.999', '', 'abc', '5.', '.5', '9'.repeat(20), null, undefined, {}, Number.NaN, 1e21])('refuses %s', (value) => {
    expect(kcbAmountCents(value)).toBe(null);
  });
});

describe('KCB Buni notification: the time', () => {
  it('reads East Africa Time written as digits', () => {
    expect(parseKcbTime('20260113123045')?.toISOString()).toBe('2026-01-13T09:30:45.000Z');
  });
  it('reads a full date and time with a zone', () => {
    expect(parseKcbTime('2026-01-13T12:30:45+03:00')?.toISOString()).toBe('2026-01-13T09:30:45.000Z');
  });
  it('leaves out a time that cannot be read, including the 13-digit one in the sample document', () => {
    expect(parseKcbTime('2021111103005')).toBe(null);
    expect(parseKcbTime('20261340250000')).toBe(null);
    expect(parseKcbTime('')).toBe(null);
    expect(parseKcbTime(undefined)).toBe(null);
  });
});

const till = {
  header: { messageID: '12345', originatorConversationID: 'TEJ6CQQPBQ', channelCode: '202', timeStamp: '20250519133100' },
  requestPayload: {
    primaryData: { businessKey: '1234567', businessKeyType: 'notifyBiller' },
    additionalData: {
      notificationData: {
        businessKey: '1234567',
        businessKeyType: 'BillReferenceNumber',
        debitMSISDN: '254711000000',
        transactionAmt: '1000',
        transactionDate: 'Mon May 19 13:30:54 EAT 2025',
        transactionID: 'FT25139M3RM6',
        firstName: 'PETER',
        middleName: '',
        lastName: 'BOR',
        currency: 'KES',
        narration: 'School Fees',
        transactionType: 'MPESA',
        balance: '0',
      },
    },
  },
};
const withData = (o: Record<string, unknown>) => ({ ...till, requestPayload: { ...till.requestPayload, additionalData: { notificationData: { ...till.requestPayload.additionalData.notificationData, ...o } } } });

describe('KCB Buni notification: the till shape', () => {
  it('reads the sample in KCB\'s portal', () => {
    const r = parseKcbIpn(till);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ipn).toMatchObject({ shape: 'till', messageId: '12345', conversationId: 'TEJ6CQQPBQ', transactionReference: 'FT25139M3RM6', amountCents: 100000, currency: 'KES', customerReference: '1234567', customerName: 'PETER BOR', customerMobile: '254711000000', tillNumber: null, organizationShortCode: null });
    expect(r.ipn.occurredAt?.toISOString()).toBe('2025-05-19T10:30:54.000Z');
  });

  it('falls back to the header time when the date text cannot be read', () => {
    const r = parseKcbIpn(withData({ transactionDate: 'yesterday' }));
    expect(r.ok && r.ipn.occurredAt?.toISOString()).toBe('2025-05-19T10:31:00.000Z');
  });

  it('refuses a missing or unusable amount, reference or currency', () => {
    for (const bad of [{ transactionAmt: '0' }, { transactionAmt: '-5' }, { transactionAmt: '1e3' }, { transactionAmt: '10.999' }, { transactionID: '' }, { transactionID: 'x'.repeat(65) }, { currency: 'KESS' }, { currency: '' }]) {
      expect(parseKcbIpn(withData(bad)).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(parseKcbIpn({ header: {}, requestPayload: {} }).ok).toBe(false);
  });

  it('reads the Java date text only in East Africa Time', () => {
    expect(parseKcbTime('Mon May 19 13:30:54 EAT 2025')?.toISOString()).toBe('2025-05-19T10:30:54.000Z');
    expect(parseKcbTime('Mon May 19 13:30:54 UTC 2025')).toBeNull();
    expect(parseKcbTime('Mon Foo 19 13:30:54 EAT 2025')).toBeNull();
  });
});
