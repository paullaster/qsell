import { describe, expect, it } from 'vitest';
import { currentConsent, inQuietHours, mayMessage, readConsent, readContact, readContactFilter, readCrmSettings } from './crm';

const CUSTOMER = '0b6d6a0e-3a4f-4c75-8f0e-2f6a1c1d9a11';
const base = { customerId: CUSTOMER, name: 'Wanjiru Kamau', phone: '0712 345 678' };

describe('readContact', () => {
  it('keeps the phone in international form and the email in lower case', () => {
    const r = readContact({ ...base, email: 'Wanjiru@Shop.CO.KE', preferredChannel: 'whatsapp' });
    expect(r).toMatchObject({ ok: true, value: { phone: '+254712345678', email: 'wanjiru@shop.co.ke', preferredChannel: 'whatsapp' } });
  });
  it('refuses a missing customer, a missing name and a person who cannot be reached', () => {
    expect(readContact({ ...base, customerId: 'x' }).ok).toBe(false);
    expect(readContact({ ...base, name: '  ' }).ok).toBe(false);
    expect(readContact({ customerId: CUSTOMER, name: 'A' }).ok).toBe(false);
  });
  it('refuses a number or an address that cannot be real', () => {
    expect(readContact({ ...base, phone: '12345' }).ok).toBe(false);
    expect(readContact({ ...base, email: 'not an email' }).ok).toBe(false);
  });
  it('needs the detail the preferred channel uses', () => {
    expect(readContact({ customerId: CUSTOMER, name: 'A', email: 'a@b.co', preferredChannel: 'whatsapp' }).ok).toBe(false);
    expect(readContact({ ...base, preferredChannel: 'email' }).ok).toBe(false);
    expect(readContact({ ...base, preferredChannel: 'carrier-pigeon' }).ok).toBe(false);
  });
});

describe('readConsent', () => {
  const ok = { customerId: CUSTOMER, channel: 'whatsapp', status: 'granted', source: 'in_person', evidence: 'Said yes at the counter' };
  it('takes a complete answer', () => expect(readConsent(ok).ok).toBe(true));
  it('refuses an agreement with nothing written down, but takes a withdrawal without', () => {
    expect(readConsent({ ...ok, evidence: ' ' }).ok).toBe(false);
    expect(readConsent({ ...ok, status: 'withdrawn', evidence: '' }).ok).toBe(true);
  });
  it('refuses an unknown channel, source or a bad contact id', () => {
    expect(readConsent({ ...ok, channel: 'fax' }).ok).toBe(false);
    expect(readConsent({ ...ok, source: 'guess' }).ok).toBe(false);
    expect(readConsent({ ...ok, contactId: 'nope' }).ok).toBe(false);
  });
});

describe('consent history', () => {
  const h = [
    { channel: 'sms', status: 'granted', recordedAt: '2026-12-01T10:00:00Z' },
    { channel: 'sms', status: 'withdrawn', recordedAt: '2026-12-05T10:00:00Z' },
    { channel: 'email', status: 'granted', recordedAt: '2026-12-02T10:00:00Z' },
  ];
  it('is decided by the latest answer on each channel, whatever order the rows come in', () => {
    const latest = currentConsent([...h].reverse());
    expect(mayMessage(latest, 'sms')).toBe(false);
    expect(mayMessage(latest, 'email')).toBe(true);
  });
  it('never allows a channel nobody was asked about', () => expect(mayMessage(currentConsent(h), 'whatsapp')).toBe(false));
});

describe('quiet hours', () => {
  it('holds back messages inside a window that crosses midnight', () => {
    expect(inQuietHours('22:30', '21:00', '07:00')).toBe(true);
    expect(inQuietHours('03:00', '21:00', '07:00')).toBe(true);
    expect(inQuietHours('07:00', '21:00', '07:00')).toBe(false);
    expect(inQuietHours('12:00', '21:00', '07:00')).toBe(false);
  });
  it('works inside one day and is off when not set', () => {
    expect(inQuietHours('13:00', '12:00', '14:00')).toBe(true);
    expect(inQuietHours('14:00', '12:00', '14:00')).toBe(false);
    expect(inQuietHours('03:00', null, null)).toBe(false);
  });
});

describe('readCrmSettings', () => {
  it('takes a scope with or without quiet hours', () => {
    expect(readCrmSettings({ recordScope: 'team', quietFrom: '', quietTo: '' })).toMatchObject({ ok: true, value: { recordScope: 'team', quietFrom: null, quietTo: null } });
    expect(readCrmSettings({ recordScope: 'own', quietFrom: '21:00', quietTo: '07:00' }).ok).toBe(true);
  });
  it('refuses half a window, the same time twice, a bad time and an unknown scope', () => {
    expect(readCrmSettings({ recordScope: 'own', quietFrom: '21:00', quietTo: '' }).ok).toBe(false);
    expect(readCrmSettings({ recordScope: 'own', quietFrom: '21:00', quietTo: '21:00' }).ok).toBe(false);
    expect(readCrmSettings({ recordScope: 'own', quietFrom: '25:00', quietTo: '07:00' }).ok).toBe(false);
    expect(readCrmSettings({ recordScope: 'everyone' }).ok).toBe(false);
  });
});

describe('readContactFilter', () => {
  it('starts on contacts in use, newest first, and ignores what it cannot read', () => {
    expect(readContactFilter({ customerId: 'x', channel: 'fax', sort: 'sideways' })).toEqual({ query: '', customerId: '', status: 'active', channel: '', sort: 'newest' });
  });
});
