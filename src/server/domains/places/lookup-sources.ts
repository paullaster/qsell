import { eq, type SQL } from 'drizzle-orm';
import { cities, countries, regions, towns } from '@/server/db/drizzle/schema';
import { LookupFilterError, tableSource, type LookupSource } from '@/server/domains/lookups/runner';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const join = (parts: unknown[]): string | null => {
  const out = parts.filter((p): p is string => typeof p === 'string' && p !== '').join(' · ');
  return out === '' ? null : out;
};

/** Reads the one filter a list may be narrowed by, refusing anything that is not what it says it is. */
function only(filters: Record<string, string>, names: Record<string, 'code' | 'uuid'>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(filters)) {
    const kind = names[name];
    if (kind === undefined) throw new LookupFilterError('Unsupported filter.');
    if (kind === 'code' ? !/^[A-Za-z]{2}$/.test(value) : !UUID.test(value)) throw new LookupFilterError('Unsupported filter.');
    out[name] = kind === 'code' ? value.toUpperCase() : value;
  }
  return out;
}

/** Each kind of place has a list of its own; countries and nationalities are two views of the same rows. */
export const PLACE_LOOKUP_SOURCES: LookupSource[] = [
  tableSource({
    key: 'countries',
    permission: 'places:read',
    table: countries,
    id: countries.code,
    label: countries.name,
    searchColumns: [countries.name, countries.code, countries.alpha3, countries.nationality],
    select: { nationality: countries.nationality, currency: countries.currencyCode, phone: countries.phoneCode },
    scope: ({ filters }) => {
      only(filters, {});
      return [eq(countries.isActive, true)];
    },
    toOption: (row) => ({
      id: text(row.id),
      label: text(row.label),
      description: join([row.nationality, row.currency]),
      badge: null,
      meta: { currency: text(row.currency), nationality: text(row.nationality), phone: text(row.phone) },
    }),
  }),
  tableSource({
    key: 'nationalities',
    permission: 'places:read',
    table: countries,
    id: countries.code,
    label: countries.nationality,
    searchColumns: [countries.nationality, countries.name],
    select: { country: countries.name },
    scope: ({ filters }) => {
      only(filters, {});
      return [eq(countries.isActive, true)];
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.country) === '' ? null : text(row.country), badge: null }),
  }),
  tableSource({
    key: 'regions',
    permission: 'places:read',
    table: regions,
    id: regions.id,
    label: regions.name,
    searchColumns: [regions.name, regions.code],
    select: { code: regions.code },
    scope: ({ filters }) => {
      const f = only(filters, { country: 'code' });
      const where: SQL[] = [eq(regions.isActive, true)];
      if (f.country !== undefined) where.push(eq(regions.countryCode, f.country));
      return where;
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.code) === '' ? null : text(row.code), badge: null }),
  }),
  tableSource({
    key: 'cities',
    permission: 'places:read',
    table: cities,
    id: cities.id,
    label: cities.name,
    searchColumns: [cities.name],
    select: { country: cities.countryCode },
    scope: ({ filters }) => {
      const f = only(filters, { country: 'code', region: 'uuid' });
      const where: SQL[] = [eq(cities.isActive, true)];
      if (f.country !== undefined) where.push(eq(cities.countryCode, f.country));
      if (f.region !== undefined) where.push(eq(cities.regionId, f.region));
      return where;
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.country), badge: null }),
  }),
  tableSource({
    key: 'towns',
    permission: 'places:read',
    table: towns,
    id: towns.id,
    label: towns.name,
    searchColumns: [towns.name, towns.postalCode],
    select: { postal: towns.postalCode },
    scope: ({ filters }) => {
      const f = only(filters, { city: 'uuid' });
      const where: SQL[] = [eq(towns.isActive, true)];
      if (f.city !== undefined) where.push(eq(towns.cityId, f.city));
      return where;
    },
    toOption: (row) => ({ id: text(row.id), label: text(row.label), description: text(row.postal) === '' ? null : text(row.postal), badge: null }),
  }),
];
