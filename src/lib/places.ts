import { has } from '@/lib/values';

/** The four kinds of place, from the top down. A country is the top; each lower kind belongs to the one above. */
export const PLACE_KINDS = ['country', 'region', 'city', 'town'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const PLACE_WORDS: Record<PlaceKind, { one: string; many: string }> = {
  country: { one: 'country', many: 'Countries' },
  region: { one: 'county, state or province', many: 'Counties, states and provinces' },
  city: { one: 'city', many: 'Cities' },
  town: { one: 'town or area', many: 'Towns and areas' },
};

export interface CountryForm {
  code: string;
  alpha3: string;
  name: string;
  nationality: string;
  phoneCode: string;
  currencyCode: string;
}
export interface RegionForm {
  countryCode: string;
  code: string;
  name: string;
}
export interface CityForm {
  countryCode: string;
  regionId: string;
  name: string;
}
export interface TownForm {
  cityId: string;
  name: string;
  postalCode: string;
}

export const emptyCountry = (): CountryForm => ({ code: '', alpha3: '', name: '', nationality: '', phoneCode: '', currencyCode: '' });

const name = (value: string, noun: string): string | null => {
  const v = value.trim();
  if (v === '') return `Write the name of the ${noun}.`;
  if (v.length > 80) return 'A name can be up to 80 characters.';
  return null;
};

/** What is wrong with a country, by field. Letters are capitals, the code is two letters, the phone code only digits. */
export function checkCountry(f: CountryForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!/^[A-Za-z]{2}$/.test(f.code.trim())) p.code = 'The country code is two letters, such as KE.';
  if (!/^[A-Za-z]{3}$/.test(f.alpha3.trim())) p.alpha3 = 'The long code is three letters, such as KEN.';
  const n = name(f.name, 'country');
  if (n !== null) p.name = n;
  const nat = f.nationality.trim();
  if (nat === '') p.nationality = 'Write what a person of this country is called, such as Kenyan.';
  else if (nat.length > 60) p.nationality = 'This can be up to 60 characters.';
  if (has(f.phoneCode) && !/^[0-9]{1,4}$/.test(f.phoneCode.trim())) p.phoneCode = 'The dialling code is digits only, without the plus, such as 254.';
  if (has(f.currencyCode) && !/^[A-Za-z]{3}$/.test(f.currencyCode.trim())) p.currencyCode = 'A currency is a three-letter code such as KES.';
  return p;
}

export function checkRegion(f: RegionForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!/^[A-Za-z]{2}$/.test(f.countryCode.trim())) p.countryCode = 'Choose the country.';
  const n = name(f.name, 'county, state or province');
  if (n !== null) p.name = n;
  if (has(f.code) && f.code.trim().length > 10) p.code = 'The code can be up to 10 characters.';
  return p;
}

export function checkCity(f: CityForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!/^[A-Za-z]{2}$/.test(f.countryCode.trim())) p.countryCode = 'Choose the country.';
  const n = name(f.name, 'city');
  if (n !== null) p.name = n;
  return p;
}

export function checkTown(f: TownForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (f.cityId.trim() === '') p.cityId = 'Choose the city.';
  const n = name(f.name, 'town or area');
  if (n !== null) p.name = n;
  if (has(f.postalCode) && f.postalCode.trim().length > 12) p.postalCode = 'The postal code can be up to 12 characters.';
  return p;
}
