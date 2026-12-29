'use server';

import { getContainer } from '@/server/di/container';
import { runSetting, SettingsError } from '@/server/domains/settings/action-runner';
import { decodeCursor, encodeCursor } from '@/server/domains/lookups/request';
import { PLACE_KINDS, type PlaceKind } from '@/lib/places';

const PATHS = ['/admin/settings/setup/places'];
const text = (v: unknown, max = 120): string => (typeof v === 'string' ? v.slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const kindOf = (v: unknown): PlaceKind => {
  const k = PLACE_KINDS.find((x) => x === v);
  if (k === undefined) throw new SettingsError('That kind of place does not exist.', 'NOT_FOUND');
  return k;
};

/** A page of one kind of place, filtered by what is above it. */
export async function placesAction(input: unknown) {
  return await runSetting('places:read', async () => {
    const i = obj(input);
    const cursor = typeof i.cursor === 'string' && i.cursor !== '' ? decodeCursor(i.cursor) : null;
    const page = await getContainer().places.list(kindOf(i.kind), { query: text(i.query, 60).trim(), countryCode: text(i.countryCode, 2), regionId: text(i.regionId, 40), cityId: text(i.cityId, 40), after: cursor });
    return { rows: page.rows, nextCursor: page.next === null ? null : encodeCursor(page.next) };
  });
}

/** One place with all its fields, for the form that changes it. */
export async function placeAction(kind: string, id: string) {
  return await runSetting('places:manage', async () => await getContainer().places.get(kindOf(kind), text(id, 40)));
}

/** What a form copies from a country once it is chosen: its nationality, dialling code and the currency the company uses for it (rule 29). */
export async function countryDefaultsAction(code: string) {
  return await runSetting('places:read', async (ctx) => {
    const c = await getContainer().places.country(text(code, 2));
    if (c === null) throw new SettingsError('That country does not exist.', 'NOT_FOUND');
    return { code: c.code, name: c.name, nationality: c.nationality, phoneCode: c.phoneCode, currencyCode: await getContainer().places.currencyFor(ctx.companyId, c.code) };
  });
}

/** The countries the company has given a currency of its own. */
export async function countryCurrenciesAction() {
  return await runSetting('currencies:manage', async (ctx) => await getContainer().places.countryCurrencies(ctx.companyId));
}

/** Gives a country a currency of its own; an empty currency takes it back to the company's. */
export async function saveCountryCurrencyAction(countryCode: unknown, currencyCode: unknown) {
  return await runSetting('currencies:manage', async (ctx) => {
    const currency = text(currencyCode, 3).trim();
    await getContainer().places.setCountryCurrency(ctx.companyId, text(countryCode, 2), currency === '' ? null : currency);
  }, { paths: ['/admin/currencies'] });
}

export async function saveCountryAction(code: string | null, input: unknown, isActive: boolean) {
  return await runSetting('places:manage', async () => {
    const i = obj(input);
    return await getContainer().places.saveCountry(code === null ? null : text(code, 2).toUpperCase(), { code: text(i.code, 2), alpha3: text(i.alpha3, 3), name: text(i.name, 120), nationality: text(i.nationality, 120), phoneCode: text(i.phoneCode, 6), currencyCode: text(i.currencyCode, 3) }, isActive);
  }, { paths: PATHS });
}

export async function saveRegionAction(id: string | null, input: unknown, isActive: boolean) {
  return await runSetting('places:manage', async () => {
    const i = obj(input);
    return await getContainer().places.saveRegion(id === null ? null : text(id, 40), { countryCode: text(i.countryCode, 2), code: text(i.code, 20), name: text(i.name, 120) }, isActive);
  }, { paths: PATHS });
}

export async function saveCityAction(id: string | null, input: unknown, isActive: boolean) {
  return await runSetting('places:manage', async () => {
    const i = obj(input);
    return await getContainer().places.saveCity(id === null ? null : text(id, 40), { countryCode: text(i.countryCode, 2), regionId: text(i.regionId, 40), name: text(i.name, 120) }, isActive);
  }, { paths: PATHS });
}

export async function saveTownAction(id: string | null, input: unknown, isActive: boolean) {
  return await runSetting('places:manage', async () => {
    const i = obj(input);
    return await getContainer().places.saveTown(id === null ? null : text(id, 40), { cityId: text(i.cityId, 40), name: text(i.name, 120), postalCode: text(i.postalCode, 30) }, isActive);
  }, { paths: PATHS });
}

export async function setPlaceActiveAction(kind: string, id: string, isActive: boolean) {
  return await runSetting('places:manage', async () => {
    await getContainer().places.setActive(kindOf(kind), text(id, 40), isActive);
  }, { paths: PATHS });
}
