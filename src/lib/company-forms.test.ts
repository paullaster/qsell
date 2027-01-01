import { describe, expect, it } from 'vitest';
import {
  appearancePayload,
  moduleLabelsPayload,
  profilePayload,
  type ProfileForm,
} from './company-forms';

const good: ProfileForm = {
  legalName: ' Acme Ltd ',
  tradingName: 'Acme',
  code: ' acme ',
  tagline: '',
  appName: '',
  appShortName: '',
  email: ' Sales@Acme.CO.KE ',
  phone: '+254 700 000 000',
  tel: '',
  website: '',
  streetAddress: '1 Road',
  city: 'Nairobi',
  countyOrState: 'Nairobi',
  postalCode: '00100',
  country: 'Kenya',
  locationLabel: '',
  taxAuthority: 'kra',
  kraPin: 'p051234567z',
  vatNumber: '',
  registrationNumber: '',
  bankName: '',
  bankBranch: '',
  bankAccountName: '',
  bankAccountNumber: '',
};
const errorOf = (over: Partial<ProfileForm>) => {
  const r = profilePayload({ ...good, ...over });
  return r.ok ? '' : r.error;
};

describe('the company code', () => {
  it('is tidied to capitals', () => {
    expect(profilePayload(good)).toMatchObject({ ok: true, payload: { code: 'ACME' } });
    expect(profilePayload({ ...good, code: 'acme group' })).toMatchObject({ ok: true, payload: { code: 'ACME_GROUP' } });
  });
  it('is required, and refuses what a dimension code cannot hold', () => {
    expect(profilePayload({ ...good, code: '  ' })).toEqual({ ok: false, error: 'Company code is required.' });
    expect(profilePayload({ ...good, code: 'A'.repeat(21) })).toMatchObject({ ok: false });
    expect(profilePayload({ ...good, code: 'AC/ME' })).toMatchObject({ ok: false });
  });
});

describe('company profile', () => {
  it('tidies a good form: trimmed names, lower-case email, capital PIN and prefix, empty boxes become nothing', () => {
    const r = profilePayload(good);
    expect(r).toMatchObject({
      ok: true,
      payload: {
        legalName: 'Acme Ltd',
        email: 'sales@acme.co.ke',
        kraPin: 'P051234567Z',
        taxAuthority: 'kra',
        tagline: null,
        appName: null,
        appShortName: null,
        tel: null,
        website: null,
        bankName: null,
      },
    });
  });

  it('keeps the names the installed app goes by, and refuses ones too long to show', () => {
    expect(profilePayload({ ...good, appName: ' Acme Shop ', appShortName: 'Acme' })).toMatchObject({ ok: true, payload: { appName: 'Acme Shop', appShortName: 'Acme' } });
    expect(errorOf({ appShortName: 'Acme Hardware Shop' })).toMatch(/under the icon is up to 12/);
    expect(errorOf({ appName: 'A'.repeat(46) })).toMatch(/app name is up to 45/);
  });

  it('takes the taxpayer number as written when no authority is named, and keeps none', () => {
    const r = profilePayload({ ...good, taxAuthority: '', kraPin: '123456789' });
    expect(r).toMatchObject({ ok: true, payload: { taxAuthority: null, kraPin: '123456789' } });
  });

  it('does not need a KRA PIN, VAT number or registration number to save', () => {
    const r = profilePayload({ ...good, kraPin: '', vatNumber: '', registrationNumber: '' });
    expect(r).toMatchObject({ ok: true, payload: { kraPin: '', vatNumber: null, registrationNumber: null } });
  });

  it('names what is missing', () => {
    expect(errorOf({ legalName: ' ' })).toMatch(/Legal name is required/);
    expect(errorOf({ city: '' })).toMatch(/City is required/);
    expect(errorOf({ country: '' })).toMatch(/Country is required/);
  });

  it('refuses a bad email, phone, PIN or web address', () => {
    expect(errorOf({ email: 'admin@localhost' })).toMatch(/email/i);
    expect(errorOf({ phone: 'call me' })).toMatch(/mobile/i);
    expect(errorOf({ tel: 'abc' })).toMatch(/landline/i);
    expect(errorOf({ kraPin: 'X051234567Z' })).toMatch(/KRA PIN/);
    expect(errorOf({ taxAuthority: 'nowhere' })).toMatch(/Choose the tax authority/);
    expect(errorOf({ website: 'javascript:alert(1)' })).toMatch(/http/);
    expect(errorOf({ website: 'example' })).toMatch(/http/);
  });

  it('keeps a good web address and refuses text that is too long', () => {
    expect(profilePayload({ ...good, website: 'https://acme.example' })).toMatchObject({
      ok: true,
      payload: { website: 'https://acme.example/' },
    });
    expect(errorOf({ legalName: 'x'.repeat(121) })).toMatch(/up to 120/);
  });
});

describe('company appearance', () => {
  it('accepts hex colours and a known density, and writes colours the same way each time', () => {
    expect(
      appearancePayload({ primaryColor: '#ABC', accentColor: '#4F46E5', desktopColumns: 3 }),
    ).toEqual({
      ok: true,
      payload: { primaryColor: '#aabbcc', accentColor: '#4f46e5', desktopColumns: 3 },
    });
  });
  it('refuses anything that is not a colour or a known density', () => {
    expect(
      appearancePayload({
        primaryColor: 'red; background:url(x)',
        accentColor: '#fff',
        desktopColumns: 4,
      }).ok,
    ).toBe(false);
    expect(
      appearancePayload({ primaryColor: '#fff', accentColor: '#fff', desktopColumns: 9 as never })
        .ok,
    ).toBe(false);
  });
});

describe('module names', () => {
  it('keeps only known modules with a name, trimmed', () => {
    expect(
      moduleLabelsPayload({ sales: '  Selling ', orders: ' ', ghost: 'x' }, ['sales', 'orders']),
    ).toEqual({ ok: true, payload: { sales: 'Selling' } });
  });
  it('refuses a name that is too long', () => {
    expect(moduleLabelsPayload({ sales: 'x'.repeat(81) }, ['sales']).ok).toBe(false);
  });
});
