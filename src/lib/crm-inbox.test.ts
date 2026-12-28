import { describe, expect, it } from 'vitest';
import { isStopMessage, nameInAddress, normalizeAddress, readInbound, readInboxFilter, readReply, snippet } from './crm-inbox';

describe('addresses', () => {
  it('puts a phone in international form and an email in lower case, and refuses what cannot be one', () => {
    expect(normalizeAddress('sms', '0712 345 678')).toBe('+254712345678');
    expect(normalizeAddress('whatsapp', 'whatsapp:+254712345678')).toBe('+254712345678');
    expect(normalizeAddress('email', 'Wanjiru Kamau <W@Shop.CO.KE>')).toBe('w@shop.co.ke');
    expect(normalizeAddress('sms', '12345')).toBeNull();
    expect(normalizeAddress('email', 'not an address')).toBeNull();
    expect(normalizeAddress('telegram', '  ')).toBeNull();
  });
  it('finds a name written before an email address', () => {
    expect(nameInAddress('Wanjiru Kamau <w@shop.co.ke>')).toBe('Wanjiru Kamau');
    expect(nameInAddress('"Kamau, W" <w@shop.co.ke>')).toBe('Kamau, W');
    expect(nameInAddress('w@shop.co.ke')).toBeNull();
  });
});

describe('stop words', () => {
  it('takes the usual words and only when they are the whole message', () => {
    expect(isStopMessage('STOP')).toBe(true);
    expect(isStopMessage(' Unsubscribe. ')).toBe(true);
    expect(isStopMessage('please stop calling me about the order')).toBe(false);
    expect(isStopMessage('stopover')).toBe(false);
  });
});

describe('readInbound', () => {
  it('reads the fields an SMS provider posts', () => {
    expect(readInbound('sms', { from: '+254712345678', to: '20880', text: 'Is my order ready?', id: 'ATX_1', date: '2026-12-28 10:00:00' })).toMatchObject({ ok: true, value: { address: '+254712345678', body: 'Is my order ready?', providerMessageId: 'ATX_1' } });
  });
  it('reads a mail post, with its subject and the sender name', () => {
    expect(readInbound('email', { from: 'Njeri <njeri@shop.co.ke>', subject: 'Torn bags', 'body-plain': 'Three bags were torn.', 'Message-Id': '<abc@mail>' })).toMatchObject({ ok: true, value: { address: 'njeri@shop.co.ke', displayName: 'Njeri', subject: 'Torn bags', body: 'Three bags were torn.' } });
  });
  it('refuses a sender that is no address and a message with no words, and ignores a time in the future', () => {
    expect(readInbound('sms', { from: 'x', text: 'hi' }).ok).toBe(false);
    expect(readInbound('sms', { from: '0712345678', text: '   ' }).ok).toBe(false);
    expect(readInbound('sms', { from: '0712345678', text: 'hi', date: '2999-01-01' })).toMatchObject({ ok: true, value: { occurredAt: null } });
  });
});

describe('reply and filter', () => {
  it('needs a conversation and words', () => {
    expect(readReply({ id: '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11', body: 'Thank you' }).ok).toBe(true);
    expect(readReply({ id: 'x', body: 'Thank you' }).ok).toBe(false);
    expect(readReply({ id: '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11', body: ' ' }).ok).toBe(false);
  });
  it('starts on open conversations and ignores what it cannot read', () => {
    expect(readInboxFilter({ status: 'x', channel: 'pigeon', who: 'z', sort: 'q' })).toEqual({ query: '', status: 'open', channel: '', who: '', unread: false, sort: 'recent' });
  });
  it('shortens a message to one line', () => {
    expect(snippet('Line one\n\nline two')).toBe('Line one line two');
    expect(snippet('x'.repeat(200), 20)).toHaveLength(20);
  });
});
