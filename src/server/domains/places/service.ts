import { and, asc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { baseCurrencyOf } from '@/server/domains/currencies/base';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { cities, companyCountryCurrencies, countries, currencies, regions, towns, vendors } from '@/server/db/drizzle/schema';
import { checkCity, checkCountry, checkRegion, checkTown, type CityForm, type CountryForm, type PlaceKind, type RegionForm, type TownForm } from '@/lib/places';
import { has, trimToNull } from '@/lib/values';
import { isMalformedId, isUniqueViolation, SettingsError } from '@/server/domains/settings/errors';

export interface PlaceRow {
  id: string;
  kind: PlaceKind;
  name: string;
  /** What goes beside the name: for a country its nationality and currency; for the rest the place above. */
  detail: string;
  isActive: boolean;
}
/** Everything the form needs to show one place; the fields that do not apply to its kind are absent. */
export interface PlaceDetail {
  kind: PlaceKind;
  id: string;
  name: string;
  code?: string;
  alpha3?: string;
  nationality?: string;
  phoneCode?: string;
  currencyCode?: string;
  postalCode?: string;
  parentId?: string;
  parentName?: string;
  regionId?: string;
  regionName?: string;
}
export interface PlaceFilters {
  query?: string;
  countryCode?: string;
  regionId?: string;
  cityId?: string;
  after?: { k: string; id: string } | null;
  limit?: number;
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const join = (parts: (string | null | undefined)[]) => parts.filter((p): p is string => has(p)).join(' · ');
const anyOf = (...parts: (SQL | undefined)[]): SQL => or(...parts) ?? sql`false`;
const first = (p: Record<string, string>) => Object.values(p)[0] ?? 'Check the form.';

/**
 * The places an address is made of: countries (each with its nationality, dialling code and usual currency), their counties, states
 * or provinces, the cities in them, and the towns in those. Shared reference data. Nothing is deleted, because records point at it;
 * a place that is no longer used is switched off and drops out of the lists people pick from.
 */
export class PlacesService {
  constructor(private readonly db: DrizzleDb) {}

  async list(kind: PlaceKind, f: PlaceFilters = {}): Promise<{ rows: PlaceRow[]; next: { k: string; id: string } | null }> {
    const limit = Math.min(Math.max(f.limit ?? 25, 1), 50);
    const q = has(f.query) ? like(f.query.trim()) : null;
    let rows: PlaceRow[];
    try {
      rows = await this.query(kind, f, q, limit + 1);
    } catch (error) {
      if (isMalformedId(error)) return { rows: [], next: null };
      throw error;
    }
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { rows: page, next: rows.length > limit && last !== undefined ? { k: last.name.toLowerCase(), id: last.id } : null };
  }

  private async query(kind: PlaceKind, f: PlaceFilters, q: string | null, take: number): Promise<PlaceRow[]> {
    const after = f.after ?? null;
    if (kind === 'country') {
      const where: SQL[] = [];
      if (q !== null) where.push(anyOf(ilike(countries.name, q), ilike(countries.code, q), ilike(countries.nationality, q)));
      if (after !== null) where.push(sql`(lower(${countries.name}), ${countries.code}) > (${after.k}, ${after.id})`);
      const r = await this.db.select().from(countries).where(and(...where)).orderBy(sql`lower(${countries.name})`, asc(countries.code)).limit(take);
      return r.map((c) => ({ id: c.code, kind, name: c.name, detail: join([c.nationality, c.currencyCode, has(c.phoneCode) ? `+${c.phoneCode}` : null]), isActive: c.isActive }));
    }
    if (kind === 'region') {
      const where: SQL[] = [];
      if (has(f.countryCode)) where.push(eq(regions.countryCode, f.countryCode.toUpperCase()));
      if (q !== null) where.push(ilike(regions.name, q));
      if (after !== null) where.push(sql`(lower(${regions.name}), ${regions.id}::text) > (${after.k}, ${after.id})`);
      const r = await this.db.select({ id: regions.id, name: regions.name, code: regions.code, active: regions.isActive, country: countries.name }).from(regions).innerJoin(countries, eq(countries.code, regions.countryCode)).where(and(...where)).orderBy(sql`lower(${regions.name})`, asc(regions.id)).limit(take);
      return r.map((x) => ({ id: x.id, kind, name: x.name, detail: join([x.country, x.code]), isActive: x.active }));
    }
    if (kind === 'city') {
      const where: SQL[] = [];
      if (has(f.countryCode)) where.push(eq(cities.countryCode, f.countryCode.toUpperCase()));
      if (has(f.regionId)) where.push(eq(cities.regionId, f.regionId));
      if (q !== null) where.push(ilike(cities.name, q));
      if (after !== null) where.push(sql`(lower(${cities.name}), ${cities.id}::text) > (${after.k}, ${after.id})`);
      const r = await this.db.select({ id: cities.id, name: cities.name, active: cities.isActive, region: regions.name, country: countries.name }).from(cities).innerJoin(countries, eq(countries.code, cities.countryCode)).leftJoin(regions, eq(regions.id, cities.regionId)).where(and(...where)).orderBy(sql`lower(${cities.name})`, asc(cities.id)).limit(take);
      return r.map((x) => ({ id: x.id, kind, name: x.name, detail: join([x.region, x.country]), isActive: x.active }));
    }
    const where: SQL[] = [];
    if (has(f.cityId)) where.push(eq(towns.cityId, f.cityId));
    if (q !== null) where.push(anyOf(ilike(towns.name, q), ilike(towns.postalCode, q)));
    if (after !== null) where.push(sql`(lower(${towns.name}), ${towns.id}::text) > (${after.k}, ${after.id})`);
    const r = await this.db.select({ id: towns.id, name: towns.name, postal: towns.postalCode, active: towns.isActive, city: cities.name, country: countries.name }).from(towns).innerJoin(cities, eq(cities.id, towns.cityId)).innerJoin(countries, eq(countries.code, cities.countryCode)).where(and(...where)).orderBy(sql`lower(${towns.name})`, asc(towns.id)).limit(take);
    return r.map((x) => ({ id: x.id, kind, name: x.name, detail: join([x.city, x.country, x.postal]), isActive: x.active }));
  }

  /** One place as the form shows it, with the words of the places above it so the pickers can show them. */
  async get(kind: PlaceKind, id: string): Promise<PlaceDetail> {
    try {
      if (kind === 'country') {
        const c = await this.country(id);
        if (c !== null) return { kind, id: c.code, name: c.name, code: c.code, alpha3: c.alpha3, nationality: c.nationality, phoneCode: c.phoneCode ?? '', currencyCode: c.currencyCode ?? '' };
      } else if (kind === 'region') {
        const [r] = await this.db.select({ id: regions.id, name: regions.name, code: regions.code, countryCode: regions.countryCode, country: countries.name }).from(regions).innerJoin(countries, eq(countries.code, regions.countryCode)).where(eq(regions.id, id));
        if (r !== undefined) return { kind, id: r.id, name: r.name, code: r.code ?? '', parentId: r.countryCode, parentName: r.country };
      } else if (kind === 'city') {
        const [r] = await this.db.select({ id: cities.id, name: cities.name, countryCode: cities.countryCode, country: countries.name, regionId: cities.regionId, region: regions.name }).from(cities).innerJoin(countries, eq(countries.code, cities.countryCode)).leftJoin(regions, eq(regions.id, cities.regionId)).where(eq(cities.id, id));
        if (r !== undefined) return { kind, id: r.id, name: r.name, parentId: r.countryCode, parentName: r.country, regionId: r.regionId ?? '', regionName: r.region ?? '' };
      } else {
        const [r] = await this.db.select({ id: towns.id, name: towns.name, postalCode: towns.postalCode, cityId: towns.cityId, city: cities.name }).from(towns).innerJoin(cities, eq(cities.id, towns.cityId)).where(eq(towns.id, id));
        if (r !== undefined) return { kind, id: r.id, name: r.name, postalCode: r.postalCode ?? '', parentId: r.cityId, parentName: r.city };
      }
    } catch (error) {
      if (!isMalformedId(error)) throw error;
    }
    throw new SettingsError('That place does not exist.', 'NOT_FOUND');
  }

  /** Whether the company has this currency switched on, so a form may fill it in. */
  async currencyEnabled(code: string): Promise<boolean> {
    const [c] = await this.db.select({ code: currencies.code }).from(currencies).where(and(eq(currencies.code, code.toUpperCase()), eq(currencies.isEnabled, true)));
    return c !== undefined;
  }

  /**
   * The currency the company uses for a country (rule 29): the one it chose for that country when that is still switched on, else the company's own currency.
   * Null only while the company has not chosen its currency yet.
   */
  async currencyFor(companyId: string, countryCode: string): Promise<string | null> {
    const [own] = await this.db
      .select({ code: companyCountryCurrencies.currencyCode })
      .from(companyCountryCurrencies)
      .innerJoin(currencies, eq(currencies.code, companyCountryCurrencies.currencyCode))
      .where(and(eq(companyCountryCurrencies.companyId, companyId), eq(companyCountryCurrencies.countryCode, countryCode.trim().toUpperCase()), eq(currencies.isEnabled, true)));
    return own?.code ?? (await baseCurrencyOf(this.db, companyId));
  }

  /** The countries the company has given a currency of its own, A to Z. */
  async countryCurrencies(companyId: string): Promise<{ countryCode: string; country: string; currencyCode: string }[]> {
    return await this.db
      .select({ countryCode: companyCountryCurrencies.countryCode, country: countries.name, currencyCode: companyCountryCurrencies.currencyCode })
      .from(companyCountryCurrencies)
      .innerJoin(countries, eq(countries.code, companyCountryCurrencies.countryCode))
      .where(eq(companyCountryCurrencies.companyId, companyId))
      .orderBy(asc(countries.name));
  }

  /** Gives a country a currency of its own, or (with null) takes it back to the company's currency. Only a currency on the company's list, switched on. */
  async setCountryCurrency(companyId: string, countryCode: string, currencyCode: string | null): Promise<void> {
    const country = await this.country(countryCode);
    if (country === null) throw new SettingsError('That country does not exist.', 'NOT_FOUND');
    if (currencyCode === null) {
      await this.db.delete(companyCountryCurrencies).where(and(eq(companyCountryCurrencies.companyId, companyId), eq(companyCountryCurrencies.countryCode, country.code)));
      return;
    }
    const code = currencyCode.trim().toUpperCase();
    if (!(await this.currencyEnabled(code))) throw new SettingsError(`${code} is not switched on. Add it under Currencies and FX first.`, 'INVALID');
    await this.db
      .insert(companyCountryCurrencies)
      .values({ companyId, countryCode: country.code, currencyCode: code })
      .onConflictDoUpdate({ target: [companyCountryCurrencies.companyId, companyCountryCurrencies.countryCode], set: { currencyCode: code, updatedAt: new Date() } });
  }

  /** One country, with what the forms copy from it: its nationality, dialling code and usual currency. */
  async country(code: string) {
    const [c] = await this.db.select().from(countries).where(eq(countries.code, code.trim().toUpperCase()));
    return c ?? null;
  }

  async saveCountry(code: string | null, form: CountryForm, isActive = true): Promise<{ id: string }> {
    const problems = checkCountry(form);
    if (Object.keys(problems).length > 0) throw new SettingsError(first(problems));
    const values = { alpha3: form.alpha3.trim().toUpperCase(), name: form.name.trim(), nationality: form.nationality.trim(), phoneCode: trimToNull(form.phoneCode), currencyCode: has(form.currencyCode) ? form.currencyCode.trim().toUpperCase() : null, isActive, updatedAt: new Date() };
    try {
      if (code === null) {
        const id = form.code.trim().toUpperCase();
        await this.db.insert(countries).values({ code: id, ...values });
        return { id };
      }
      const [was] = await this.db.select({ name: countries.name }).from(countries).where(eq(countries.code, code));
      if (was === undefined) throw new SettingsError('That country does not exist.', 'NOT_FOUND');
      // Vendors keep the country as words, so a new name would leave them pointing at nothing.
      if (was.name.toLowerCase() !== values.name.toLowerCase()) {
        const [{ n } = { n: 0 }] = await this.db.select({ n: sql<number>`count(*)::int` }).from(vendors).where(sql`lower(${vendors.country}) = lower(${was.name})`);
        if (n > 0) throw new SettingsError(`${String(n)} ${n === 1 ? 'vendor is' : 'vendors are'} recorded in ${was.name}, so its name stays. Switch it off and add the new name as another country if it has really changed.`, 'IN_USE');
      }
      await this.db.update(countries).set(values).where(eq(countries.code, code));
      return { id: code };
    } catch (error) {
      if (isUniqueViolation(error)) throw new SettingsError('A country with this code, long code or name already exists.', 'DUPLICATE');
      throw error;
    }
  }

  async saveRegion(id: string | null, form: RegionForm, isActive = true): Promise<{ id: string }> {
    const problems = checkRegion(form);
    if (Object.keys(problems).length > 0) throw new SettingsError(first(problems));
    await this.mustHaveCountry(form.countryCode);
    const values = { countryCode: form.countryCode.trim().toUpperCase(), code: trimToNull(form.code), name: form.name.trim(), isActive };
    try {
      if (id === null) {
        const [made] = await this.db.insert(regions).values(values).returning({ id: regions.id });
        if (made === undefined) throw new SettingsError('It could not be saved.', 'NOT_SAVED');
        return made;
      }
      const [was] = await this.db.select({ country: regions.countryCode }).from(regions).where(eq(regions.id, id));
      if (was === undefined) throw new SettingsError('That county, state or province does not exist.', 'NOT_FOUND');
      if (was.country !== values.countryCode && (await this.db.select({ id: cities.id }).from(cities).where(eq(cities.regionId, id)).limit(1)).length > 0) throw new SettingsError('Cities are already in this one, so it stays in its country.', 'IN_USE');
      await this.db.update(regions).set(values).where(eq(regions.id, id));
      return { id };
    } catch (error) {
      if (isUniqueViolation(error)) throw new SettingsError('This country already has one with this name.', 'DUPLICATE');
      if (isMalformedId(error)) throw new SettingsError('That county, state or province does not exist.', 'NOT_FOUND');
      throw error;
    }
  }

  async saveCity(id: string | null, form: CityForm, isActive = true): Promise<{ id: string }> {
    const problems = checkCity(form);
    if (Object.keys(problems).length > 0) throw new SettingsError(first(problems));
    await this.mustHaveCountry(form.countryCode);
    const country = form.countryCode.trim().toUpperCase();
    try {
      if (has(form.regionId)) {
        const [r] = await this.db.select({ country: regions.countryCode }).from(regions).where(eq(regions.id, form.regionId));
        if (r?.country !== country) throw new SettingsError('That county, state or province is not in this country.');
      }
      const values = { countryCode: country, regionId: has(form.regionId) ? form.regionId : null, name: form.name.trim(), isActive };
      if (id === null) {
        const [made] = await this.db.insert(cities).values(values).returning({ id: cities.id });
        if (made === undefined) throw new SettingsError('It could not be saved.', 'NOT_SAVED');
        return made;
      }
      const [was] = await this.db.select({ country: cities.countryCode }).from(cities).where(eq(cities.id, id));
      if (was === undefined) throw new SettingsError('That city does not exist.', 'NOT_FOUND');
      if (was.country !== country && (await this.db.select({ id: towns.id }).from(towns).where(eq(towns.cityId, id)).limit(1)).length > 0) throw new SettingsError('Towns are already in this city, so it stays in its country.', 'IN_USE');
      await this.db.update(cities).set(values).where(eq(cities.id, id));
      return { id };
    } catch (error) {
      if (isUniqueViolation(error)) throw new SettingsError('This place already has a city with this name.', 'DUPLICATE');
      if (isMalformedId(error)) throw new SettingsError('That city or county does not exist.', 'NOT_FOUND');
      throw error;
    }
  }

  async saveTown(id: string | null, form: TownForm, isActive = true): Promise<{ id: string }> {
    const problems = checkTown(form);
    if (Object.keys(problems).length > 0) throw new SettingsError(first(problems));
    try {
      const [c] = await this.db.select({ id: cities.id }).from(cities).where(eq(cities.id, form.cityId));
      if (c === undefined) throw new SettingsError('That city does not exist.', 'NOT_FOUND');
      const values = { cityId: form.cityId, name: form.name.trim(), postalCode: trimToNull(form.postalCode), isActive };
      if (id === null) {
        const [made] = await this.db.insert(towns).values(values).returning({ id: towns.id });
        if (made === undefined) throw new SettingsError('It could not be saved.', 'NOT_SAVED');
        return made;
      }
      const updated = await this.db.update(towns).set(values).where(eq(towns.id, id)).returning({ id: towns.id });
      if (updated.length === 0) throw new SettingsError('That town does not exist.', 'NOT_FOUND');
      return { id };
    } catch (error) {
      if (isUniqueViolation(error)) throw new SettingsError('This city already has a town with this name.', 'DUPLICATE');
      if (isMalformedId(error)) throw new SettingsError('That city or town does not exist.', 'NOT_FOUND');
      throw error;
    }
  }

  /** Switches a place on or off. Off places stay on what already uses them but are not offered again. */
  async setActive(kind: PlaceKind, id: string, isActive: boolean): Promise<void> {
    try {
      const updated = await this.flip(kind, id, isActive);
      if (updated.length === 0) throw new SettingsError('That place does not exist.', 'NOT_FOUND');
    } catch (error) {
      if (isMalformedId(error)) throw new SettingsError('That place does not exist.', 'NOT_FOUND');
      throw error;
    }
  }

  private async flip(kind: PlaceKind, id: string, isActive: boolean): Promise<unknown[]> {
    switch (kind) {
      case 'country':
        return await this.db.update(countries).set({ isActive }).where(eq(countries.code, id)).returning({ id: countries.code });
      case 'region':
        return await this.db.update(regions).set({ isActive }).where(eq(regions.id, id)).returning({ id: regions.id });
      case 'city':
        return await this.db.update(cities).set({ isActive }).where(eq(cities.id, id)).returning({ id: cities.id });
      case 'town':
        return await this.db.update(towns).set({ isActive }).where(eq(towns.id, id)).returning({ id: towns.id });
    }
  }

  private async mustHaveCountry(code: string): Promise<void> {
    const [c] = await this.db.select({ code: countries.code }).from(countries).where(eq(countries.code, code.trim().toUpperCase()));
    if (c === undefined) throw new SettingsError('Choose a country from the list.');
  }
}
