import { describe, expect, it } from 'vitest';
import {
  describeDestination,
  formDefaults,
  numberOf,
  allStatuses, checkBanks, checkBusiness, checkContacts, checkDirectors, checkProfile, emptyBusiness, emptyFinancial, emptyProfile,
  mayEditProfile, mayEditProfileNow, mayEditSection, missingIn, profileComplete, sectionStatus, type ProfileState,
} from './vendor-profile';

const goodProfile = { ...emptyProfile(), country: 'Kenya', description: 'We supply solar panels and inverters to businesses.', physicalStreet: '1 Mombasa Road', physicalCity: 'Nairobi', phone: '+254 700 000 000' };
const goodBusiness = { ...emptyBusiness(), registrationNo: 'CPR/2012/12345', registrationDate: '2012-03-04', taxId: 'P051234567X' };
const contact = { name: 'Wanjiru Kamau', role: 'management', email: 'w@acme.test', phone: '0700000000', isPrimary: true };

const state = (over: Partial<ProfileState> = {}): ProfileState => ({
  profile: goodProfile,
  business: goodBusiness,
  financial: { ...emptyFinancial(), offeredPaymentTermDays: '30' },
  contacts: [contact],
  directors: [{ name: 'Wanjiru Kamau', idType: 'national_id', sharePercent: '100' }],
  references: [],
  banks: 1,
  requiredDocuments: [{ code: 'TAX', name: 'tax compliance certificate', held: true, needsExpiry: true, hasExpiry: true }],
  taxPattern: null,
  ...over,
});

describe('profile section rules', () => {
  it('a complete profile has no problems; an empty one lists what is needed', () => {
    expect(checkProfile(goodProfile)).toEqual({});
    expect(Object.keys(checkProfile(emptyProfile())).sort()).toEqual(['country', 'description', 'phone', 'physicalCity', 'physicalStreet']);
  });

  it('checks the year, website and description length', () => {
    expect(checkProfile({ ...goodProfile, yearEstablished: '12' }).yearEstablished).toBeDefined();
    expect(checkProfile({ ...goodProfile, yearEstablished: '3000' }).yearEstablished).toBeDefined();
    expect(checkProfile({ ...goodProfile, website: 'acme.test' }).website).toBeDefined();
    expect(checkProfile({ ...goodProfile, website: 'https://acme.test' })).toEqual({});
    expect(checkProfile({ ...goodProfile, description: 'x'.repeat(2001) }).description).toMatch(/too long/);
  });

  it('refuses a registration date in the future or not a date, and holds the tax id to the pack pattern', () => {
    expect(checkBusiness({ ...goodBusiness, registrationDate: '2999-01-01' }).registrationDate).toBeDefined();
    expect(checkBusiness({ ...goodBusiness, registrationDate: '2012-02-31' }).registrationDate).toBeDefined();
    expect(checkBusiness(goodBusiness, /^[A-Z]\d{9}[A-Z]$/)).toEqual({});
    expect(checkBusiness({ ...goodBusiness, taxId: 'P05123' }, /^[A-Z]\d{9}[A-Z]$/).taxId).toBeDefined();
  });

  it('wants exactly one main contact and a valid email and phone for each', () => {
    expect(checkContacts([contact])).toEqual({});
    expect(checkContacts([])).toHaveProperty('contacts');
    expect(checkContacts([contact, { ...contact, name: 'Other' }]).contacts).toMatch(/exactly one/);
    expect(checkContacts([{ ...contact, isPrimary: false }]).contacts).toMatch(/exactly one/);
    expect(Object.keys(checkContacts([{ ...contact, email: 'x', phone: 'y', role: 'boss' }])).sort()).toEqual(['contacts.0.email', 'contacts.0.phone', 'contacts.0.role']);
  });

  it('wants a director, and shares that do not exceed 100%', () => {
    const d = { name: 'A B', idType: 'national_id', idNumber: '12345678', sharePercent: '60' };
    expect(checkDirectors([d])).toEqual({});
    expect(checkDirectors([])).toHaveProperty('directors');
    expect(checkDirectors([d, { ...d, name: 'C D', sharePercent: '60' }]).directors).toMatch(/more than 100/);
  });

  it('checks bank account details', () => {
    const b = { bankName: 'KCB', branch: 'Moi Avenue', accountName: 'Acme Ltd', accountNumber: '1234567890', swift: '' };
    expect(checkBanks([b])).toEqual({});
    expect(Object.keys(checkBanks([{ ...b, accountNumber: '12', swift: 'ABC' }])).sort()).toEqual(['banks.0.accountNumber', 'banks.0.swift']);
    expect(checkBanks([{ ...b, bankCode: '63' }])).toEqual({});
    expect(Object.keys(checkBanks([{ ...b, bankCode: 'x' }]))).toEqual(['banks.0.bankCode']);
  });
});

describe('completeness', () => {
  it('a vendor with everything is complete', () => {
    expect(profileComplete(state())).toBe(true);
  });

  it('a section with nothing in it is "not started", a half-filled one is "draft"', () => {
    const empty = state({ profile: emptyProfile(), business: emptyBusiness(), financial: emptyFinancial(), contacts: [], directors: [], banks: 0, requiredDocuments: [{ code: 'TAX', name: 'tax compliance certificate', held: false, needsExpiry: true, hasExpiry: false }] });
    expect(Object.values(allStatuses(empty))).toEqual(['not_started', 'not_started', 'not_started', 'not_started', 'not_started']);
    expect(sectionStatus('profile', { ...empty, profile: { ...emptyProfile(), description: 'only this' } })).toBe('draft');
  });

  it('the financial section needs a bank account; the attachments need each required document with its expiry date', () => {
    expect(missingIn('financial', state({ banks: 0 }))).toContain('Add at least one bank account.');
    const noExpiry = state({ requiredDocuments: [{ code: 'TAX', name: 'tax compliance certificate', held: true, needsExpiry: true, hasExpiry: false }] });
    expect(missingIn('attachments', noExpiry)).toEqual(['Enter the expiry date of your tax compliance certificate.']);
    expect(missingIn('attachments', state({ requiredDocuments: [{ code: 'TAX', name: 'tax compliance certificate', held: false, needsExpiry: true, hasExpiry: false }] }))).toEqual(['Upload your tax compliance certificate.']);
  });
});

describe('who may change what', () => {
  const now = new Date('2026-10-23T00:00:00Z');
  it('a vendor may change its profile until it submits, and again when asked to revise', () => {
    for (const s of ['registered', 'profile_in_progress', 'revision_requested']) expect(mayEditProfile(s, null, now)).toBe(true);
    for (const s of ['profile_submitted', 'under_review', 'active', 'suspended', 'archived']) expect(mayEditProfile(s, null, now)).toBe(false);
  });

  it('a refused vendor may apply again only after the waiting period', () => {
    expect(mayEditProfile('rejected', new Date('2026-10-01T00:00:00Z'), now)).toBe(false);
    expect(mayEditProfile('rejected', new Date('2026-09-01T00:00:00Z'), now)).toBe(true);
  });

  it('portal roles are limited to their sections', () => {
    expect(mayEditSection('owner', 'business')).toBe(true);
    expect(mayEditSection('finance', 'financial')).toBe(true);
    expect(mayEditSection('finance', 'business')).toBe(false);
    expect(mayEditSection('sales', 'contacts')).toBe(true);
    expect(mayEditSection('sales', 'financial')).toBe(false);
    expect(mayEditSection('readonly', 'attachments')).toBe(false);
  });

  it('lets an approved owner update their public profile but locks verified legal and payment details with a reason', () => {
    expect(mayEditProfileNow('active', now, now, 'owner', 'profile')).toBe('yes');
    expect(mayEditProfileNow('active', now, now, 'owner', 'contacts')).toBe('yes');
    expect(mayEditProfileNow('active', now, now, 'owner', 'attachments')).toBe('yes');
    expect(mayEditProfileNow('active', now, now, 'owner', 'business')).toMatch(/verified and locked/);
    expect(mayEditProfileNow('active', now, now, 'owner', 'financial')).toMatch(/verified and locked/);
    expect(mayEditProfileNow('active', now, now, 'finance', 'profile')).toMatch(/role on this account/);
  });
});

describe('M-Pesa destinations', () => {
  const base = { bankName: '', branch: '', accountName: 'Wanjiru Kamau', swift: '' };
  it('accepts a phone, a paybill with its account and a till, in their own shapes', () => {
    expect(checkBanks([{ ...base, kind: 'mpesa_phone', accountNumber: '0712 345 678' }])).toEqual({});
    expect(checkBanks([{ ...base, kind: 'mpesa_paybill', accountNumber: '400200', reference: 'ACC-77' }])).toEqual({});
    expect(checkBanks([{ ...base, kind: 'mpesa_till', accountNumber: '123456' }])).toEqual({});
  });
  it('refuses a wrong number, a paybill with no account to quote, and an unknown kind', () => {
    expect(checkBanks([{ ...base, kind: 'mpesa_phone', accountNumber: '12345' }])['banks.0.accountNumber']).toMatch(/phone/);
    expect(checkBanks([{ ...base, kind: 'mpesa_paybill', accountNumber: '400200', reference: '' }])['banks.0.reference']).toBeDefined();
    expect(checkBanks([{ ...base, kind: 'mpesa_till', accountNumber: 'abc' }])['banks.0.accountNumber']).toMatch(/till/);
    expect(checkBanks([{ ...base, kind: 'cash' as never, accountNumber: '123456' }])['banks.0.kind']).toBeDefined();
  });
  it('keeps a phone with the country code, and says where the money goes without its number', () => {
    expect(numberOf({ kind: 'mpesa_phone', accountNumber: '0712 345 678' })).toBe('254712345678');
    expect(numberOf({ kind: 'mpesa_phone', accountNumber: '+254712345678' })).toBe('254712345678');
    expect(numberOf({ kind: 'bank', accountNumber: '01 23-ab' })).toBe('0123AB');
    expect(describeDestination('mpesa_paybill', 'M-Pesa', 'Paybill', '0200')).toBe('M-Pesa paybill ending 0200');
    expect(describeDestination('bank', 'KCB', 'Moi Avenue', '6789')).toBe('KCB, Moi Avenue account ending 6789');
  });
});

describe('formDefaults', () => {
  const v = { email: 'buyer-added@acme.test', phone: '0711222333', paymentTermDays: 45 };
  it('shows what staff entered where the vendor has written nothing yet', () => {
    const r = formDefaults(v, { name: 'Wanjiru Kamau' }, { financial: { offeredPaymentTermDays: '' }, contacts: [] });
    expect(r.offeredPaymentTermDays).toBe('45');
    expect(r.contacts).toEqual([{ name: 'Wanjiru Kamau', role: 'management', email: 'buyer-added@acme.test', phone: '0711222333', isPrimary: true }]);
  });
  it('never overwrites what the vendor gave', () => {
    const mine = [{ name: 'Otieno', role: 'sales', email: 'o@acme.test', phone: '0700', isPrimary: true }];
    const r = formDefaults(v, { name: 'Wanjiru Kamau' }, { financial: { offeredPaymentTermDays: '14' }, contacts: mine });
    expect(r.offeredPaymentTermDays).toBe('14');
    expect(r.contacts).toEqual(mine);
  });
  it('leaves the phone out when staff gave none', () => {
    expect(formDefaults({ ...v, phone: null }, { name: 'A' }, { financial: { offeredPaymentTermDays: '' }, contacts: [] }).contacts[0]?.phone).toBe('');
  });
});
