import { booksStart } from '@/server/testing/books-start';
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, isRecord, readText, required } from '@/lib/values';
import { emptyVendorCreation } from '@/lib/vendor-forms';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { FinanceContext } from '@/server/domains/finance/errors';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))('places: countries, counties, cities and towns (database)', () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let ctx: FinanceContext;
  const run = randomUUID().slice(0, 5).toUpperCase();
  const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return isRecord(e) && 'code' in e ? readText(e.code) : `OTHER:${(e as Error).message}`;
    }
  };
  /** A country under a code nobody has: the standard list holds most two-letter codes, so a random one is tried again when it is taken. */
  const newCountry = async (country: { name: string; nationality: string; phoneCode: string; currencyCode: string }): Promise<string> => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const code = letters(2);
      const outcome = await codeOf(c.places.saveCountry(null, { code, alpha3: `${code}${letters(1)}`, ...country }));
      if (outcome === 'OK') return code;
      if (outcome !== 'DUPLICATE') throw new Error(`the country was not made: ${outcome}`);
    }
    throw new Error('no free country code was found');
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    const { getContainer } = await import('@/server/di/container');
    c = getContainer();
    const [company] = await db.insert(schema.companySettings).values({ legalName: 'PL', tradingName: 'PL', email: 'a@b.c', phone: '1', streetAddress: 's', city: 'c', countyOrState: 'x', postalCode: '1', kraPin: 'P' }).returning();
    const companyId = required(company).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    ctx = { companyId, actor: { type: 'user', id: 'tester' }, origin: { surface: 'test', action: 'run' } };
    await c.finance.setup.applyTemplate(ctx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan shilling', symbol: 'KSh' }).onConflictDoNothing();
  });

  it('comes with Kenya, its nationality and currency, and its 47 counties', async () => {
    const kenya = required(await c.places.country('ke'));
    expect(kenya).toMatchObject({ name: 'Kenya', nationality: 'Kenyan', currencyCode: 'KES', phoneCode: '254' });
    const counties = await c.places.list('region', { countryCode: 'KE', limit: 50 });
    expect(counties.rows.filter((r) => has(r.detail) && / · \d+$/.test(r.detail))).toHaveLength(47);
    expect(counties.rows.some((r) => r.name === 'Nairobi')).toBe(true);
  });

  it('builds a country, a county, a city and a town, each below the one above, and pages the list by name', async () => {
    const code = await newCountry({ name: `Land ${run}`, nationality: `Landish ${run}`, phoneCode: '999', currencyCode: 'ZZZ' });
    const region = await c.places.saveRegion(null, { countryCode: code, code: '1', name: `Province ${run}` });
    const city = await c.places.saveCity(null, { countryCode: code, regionId: region.id, name: `City ${run}` });
    const town = await c.places.saveTown(null, { cityId: city.id, name: `Area ${run}`, postalCode: '00100' });
    expect((await c.places.get('town', town.id)).parentName).toBe(`City ${run}`);
    expect((await c.places.get('city', city.id)).regionName).toBe(`Province ${run}`);
    expect((await c.places.list('town', { cityId: city.id })).rows.map((r) => r.name)).toEqual([`Area ${run}`]);
    const all = await c.places.list('country', { query: run, limit: 1 });
    expect(all.rows).toHaveLength(1);
    // A region of another country cannot be put under this city.
    expect(await codeOf(c.places.saveCity(null, { countryCode: 'KE', regionId: region.id, name: `Wrong ${run}` }))).toBe('INVALID');
  });

  it('refuses a repeated name in the same place, a missing parent and made-up ids', async () => {
    const kenyaRegion = await c.places.saveRegion(null, { countryCode: 'KE', code: '', name: `Region ${run}` });
    expect(kenyaRegion.id).toBeDefined();
    expect(await codeOf(c.places.saveRegion(null, { countryCode: 'KE', code: '', name: `region ${run}` }))).toBe('DUPLICATE');
    expect(await codeOf(c.places.saveRegion(null, { countryCode: 'QQ', code: '', name: 'Nowhere' }))).toBe('INVALID');
    expect(await codeOf(c.places.saveTown(null, { cityId: randomUUID(), name: 'Orphan', postalCode: '' }))).toBe('NOT_FOUND');
    expect(await codeOf(c.places.get('city', 'not-an-id'))).toBe('NOT_FOUND');
    expect(await codeOf(c.places.saveCountry(null, { code: 'KE', alpha3: 'KEZ', name: 'Kenya again', nationality: 'Kenyan', phoneCode: '', currencyCode: '' }))).toBe('DUPLICATE');
  });

  it('keeps a country that vendors are recorded in under its name, and switches off what is no longer used', async () => {
    const code = await newCountry({ name: `Used ${run}`, nationality: 'Usedish', phoneCode: '', currencyCode: '' });
    await c.vendors.createByStaff(ctx, { ...emptyVendorCreation(), legalName: `Vendor ${run}`, email: `p.${run}@example.test`, country: `used ${run}` }, false);
    const [v] = await db.select({ country: schema.vendors.country }).from(schema.vendors).where(await import('drizzle-orm').then(({ eq }) => eq(schema.vendors.legalName, `Vendor ${run}`)));
    expect(v?.country).toBe(`Used ${run}`);
    expect(await codeOf(c.places.saveCountry(code, { code, alpha3: `${code}${letters(1)}`, name: `Renamed ${run}`, nationality: 'Usedish', phoneCode: '', currencyCode: '' }))).toBe('IN_USE');
    await c.places.setActive('country', code, false);
    expect((await c.places.list('country', { query: `Used ${run}` })).rows[0]?.isActive).toBe(false);
    expect(await codeOf(c.vendors.createByStaff(ctx, { ...emptyVendorCreation(), legalName: `Vendor B ${run}`, email: `q.${run}@example.test`, country: `Used ${run}` }, false))).toBe('INVALID');
  });

  it('refuses a vendor in a country that is not on the list, or in a currency that is not switched on', async () => {
    expect(await codeOf(c.vendors.createByStaff(ctx, { ...emptyVendorCreation(), legalName: `Vendor C ${run}`, email: `r.${run}@example.test`, country: 'Atlantis' }, false))).toBe('INVALID');
    expect(await codeOf(c.vendors.createByStaff(ctx, { ...emptyVendorCreation(), legalName: `Vendor D ${run}`, email: `s.${run}@example.test`, country: 'Kenya', currency: 'QQQ' }, false))).toBe('INVALID');
  });

  it('tells a form the usual currency of a country only when the company has it switched on', async () => {
    expect(await c.places.currencyEnabled('KES')).toBe(true);
    expect(await c.places.currencyEnabled('ZZZ')).toBe(false);
  });
});
