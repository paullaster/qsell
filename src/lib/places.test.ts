import { describe, expect, it } from 'vitest';
import { checkCity, checkCountry, checkRegion, checkTown, emptyCountry } from './places';

describe('places', () => {
  const kenya = { code: 'KE', alpha3: 'KEN', name: 'Kenya', nationality: 'Kenyan', phoneCode: '254', currencyCode: 'KES' };
  it('accepts a complete country and one with no dialling code or currency', () => {
    expect(checkCountry(kenya)).toEqual({});
    expect(checkCountry({ ...kenya, phoneCode: '', currencyCode: '' })).toEqual({});
  });
  it('names each thing wrong with a country', () => {
    expect(Object.keys(checkCountry(emptyCountry())).sort()).toEqual(['alpha3', 'code', 'name', 'nationality']);
    expect(checkCountry({ ...kenya, phoneCode: '+254' }).phoneCode).toBeDefined();
    expect(checkCountry({ ...kenya, currencyCode: 'KE' }).currencyCode).toBeDefined();
    expect(checkCountry({ ...kenya, name: 'x'.repeat(81) }).name).toBeDefined();
  });
  it('needs a region to have a country and a name, a city a country, a town a city', () => {
    expect(checkRegion({ countryCode: '', code: '', name: 'Nairobi' }).countryCode).toBeDefined();
    expect(checkRegion({ countryCode: 'KE', code: '47', name: 'Nairobi' })).toEqual({});
    expect(checkCity({ countryCode: 'KE', regionId: '', name: '' }).name).toBeDefined();
    expect(checkCity({ countryCode: 'KE', regionId: '', name: 'Nakuru' })).toEqual({});
    expect(checkTown({ cityId: '', name: 'Lanet', postalCode: '' }).cityId).toBeDefined();
    expect(checkTown({ cityId: 'c', name: 'Lanet', postalCode: '20100' })).toEqual({});
  });
});
