import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { has, required } from '@/lib/values';
import { emptyProfile } from '@/lib/vendor-profile';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import type * as mod_schema from '@/server/db/drizzle/schema';
import type { AppContainer } from '@/server/di/container';
import type { PortalActor } from './profile-service';

/** Needs a Postgres built from the migrations:  TEST_DATABASE_URL=postgres://... pnpm test */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!has(url))("a vendor's address is the company's own places (database)", () => {
  let db: DrizzleDb;
  let schema: typeof mod_schema;
  let c: AppContainer;
  let actor: PortalActor;
  const code = `Z${randomUUID()
    .slice(0, 1)
    .toUpperCase()
    // B to F only: ZA, ZM and ZW are real countries that the shipped list already holds.
    .replace(/[^B-F]/, 'F')}`;
  const name = `Landia ${randomUUID().slice(0, 4)}`;
  const form = (over: Partial<ReturnType<typeof emptyProfile>> = {}) => ({
    ...emptyProfile(),
    country: name,
    description: 'We supply solar panels and inverters to businesses.',
    physicalStreet: '1 Main Street',
    physicalCity: 'Northville',
    physicalCounty: 'North County',
    phone: '+254 700 000 000',
    ...over,
  });
  const code2 = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'OK';
    } catch (e) {
      return (
        (e as { problems?: Record<string, string> }).problems ?? `OTHER:${(e as Error).message}`
      );
    }
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ drizzleDb: db } = await import('@/server/db/drizzle/client'));
    schema = await import('@/server/db/drizzle/schema');
    c = (await import('@/server/di/container')).getContainer();
    const [co] = await db
      .insert(schema.companySettings)
      .values({
        legalName: 'PL',
        tradingName: 'PL',
        email: 'pl@pl.test',
        phone: '1',
        streetAddress: 's',
        city: 'c',
        countyOrState: 'x',
        postalCode: '1',
        kraPin: 'P',
      })
      .returning();
    const companyId = required(co).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    await db
      .insert(schema.countries)
      .values({ code, alpha3: `${code}X`, name, nationality: 'Landian', isActive: true } as never);
    const [north] = await db
      .insert(schema.regions)
      .values({ countryCode: code, name: 'North County', isActive: true } as never)
      .returning();
    const [south] = await db
      .insert(schema.regions)
      .values({ countryCode: code, name: 'South County', isActive: true } as never)
      .returning();
    const [nv, st] = await db
      .insert(schema.cities)
      .values([
        { countryCode: code, regionId: required(north).id, name: 'Northville', isActive: true },
        { countryCode: code, regionId: required(south).id, name: 'Southtown', isActive: true },
      ] as never)
      .returning();
    await db.insert(schema.towns).values([
      { cityId: required(nv).id, name: 'Old Quarter', postalCode: '10100', isActive: true },
      { cityId: required(st).id, name: 'Harbour', postalCode: '20200', isActive: true },
    ] as never);
    const ctx = {
      companyId,
      actor: { type: 'user' as const, id: 'staff' },
      origin: { surface: 't', action: 'a' },
    };
    const made = await c.vendors.createByStaff(
      ctx,
      {
        legalName: 'Places Ltd',
        tradingName: '',
        vendorType: 'company',
        taxId: `PL${randomUUID().slice(0, 8).toUpperCase()}`,
        email: 'p@places.test',
        phone: '',
        country: name,
        paymentTermDays: '30',
        currency: '',
        approvedExpenseVendor: false,
        notes: '',
      },
      false,
    );
    const [u] = await db
      .insert(schema.users)
      .values({
        email: `pl-${randomUUID().slice(0, 6)}@places.test`,
        passwordHash: 'x',
        name: 'Owner',
        role: 'vendor',
      })
      .returning();
    await db
      .insert(schema.vendorUsers)
      .values({ vendorId: made.id, userId: required(u).id, portalRole: 'owner', status: 'active' });
    actor = { vendorId: made.id, userId: required(u).id, portalRole: 'owner' };
  });

  it('saves a country, county and town that are in the lists, spelled as the lists spell them', async () => {
    await c.vendorProfile.saveProfile(
      actor,
      form({
        country: name.toUpperCase(),
        physicalCounty: 'north county',
        physicalCity: 'northville',
      }),
    );
    const loaded = required(
      await c.vendorProfile.load((await c.companySettings.ensureSeeded()).id, actor.vendorId),
    );
    expect(loaded.vendor).toMatchObject({
      country: name,
      physicalCounty: 'North County',
      physicalCity: 'Northville',
    });
  });

  it('refuses a country, a county or a town that is not on the lists, naming the field', async () => {
    expect(
      await code2(c.vendorProfile.saveProfile(actor, form({ country: 'Atlantis' }))),
    ).toMatchObject({ country: expect.stringContaining('country') });
    expect(
      await code2(c.vendorProfile.saveProfile(actor, form({ physicalCounty: 'Middle County' }))),
    ).toMatchObject({ physicalCounty: expect.stringContaining('county') });
    expect(
      await code2(c.vendorProfile.saveProfile(actor, form({ physicalCity: 'Nowhere' }))),
    ).toMatchObject({ physicalCity: expect.stringContaining('city') });
  });

  it('refuses a town that belongs to another county', async () => {
    expect(
      await code2(
        c.vendorProfile.saveProfile(
          actor,
          form({ physicalCounty: 'North County', physicalCity: 'Southtown' }),
        ),
      ),
    ).toMatchObject({ physicalCity: expect.stringContaining('city') });
  });

  it('keeps an "Other" value in its own column and leaves the list column empty', async () => {
    await c.vendorProfile.saveProfile(actor, form({ physicalCounty: '', physicalCountyOther: 'Far County', physicalCity: '', physicalCityOther: 'Faraway', physicalPostalCode: '', physicalPostalCodeOther: '99999' }));
    const [row] = await db.select().from(schema.vendors).where((await import('drizzle-orm')).eq(schema.vendors.id, actor.vendorId));
    expect(row).toMatchObject({ physicalCounty: null, physicalCountyOther: 'Far County', physicalCity: null, physicalCityOther: 'Faraway', physicalPostalCode: null, physicalPostalCodeOther: '99999' });
  });

  it('clears the Other value when a listed one is chosen', async () => {
    await c.vendorProfile.saveProfile(actor, form({ physicalCountyOther: 'Stale', physicalCityOther: 'Stale' }));
    const [row] = await db.select().from(schema.vendors).where((await import('drizzle-orm')).eq(schema.vendors.id, actor.vendorId));
    expect(row).toMatchObject({ physicalCounty: 'North County', physicalCountyOther: null, physicalCity: 'Northville', physicalCityOther: null });
  });

  it('keeps a town and a postal code of the chosen city, and refuses ones from another city', async () => {
    await c.vendorProfile.saveProfile(actor, form({ physicalTown: 'Old Quarter', physicalPostalCode: '10100' }));
    expect(await code2(c.vendorProfile.saveProfile(actor, form({ physicalTown: 'Harbour' })))).toMatchObject({ physicalTown: expect.stringContaining('town') });
    expect(await code2(c.vendorProfile.saveProfile(actor, form({ physicalPostalCode: '20200' })))).toMatchObject({ physicalPostalCode: expect.stringContaining('postal') });
  });

  it('keeps an Other town or postal code when the city is itself Other', async () => {
    await c.vendorProfile.saveProfile(actor, form({ physicalCounty: '', physicalCity: '', physicalCityOther: 'Faraway', physicalTown: '', physicalTownOther: 'Edge', physicalPostalCode: '', physicalPostalCodeOther: '00000' }));
    const [row] = await db.select().from(schema.vendors).where((await import('drizzle-orm')).eq(schema.vendors.id, actor.vendorId));
    expect(row).toMatchObject({ physicalCity: null, physicalCityOther: 'Faraway', physicalTown: null, physicalTownOther: 'Edge', physicalPostalCode: null, physicalPostalCodeOther: '00000' });
  });

  it('gives the form the ids behind the saved names', async () => {
    const ctx = await c.vendorProfile.placeContext(name, 'North County', 'Northville');
    expect(ctx.countryCode).toBe(code);
    expect(ctx.regionId).not.toBe('');
    expect(ctx.cityId).not.toBe('');
    expect(await c.vendorProfile.placeContext('Atlantis', '', '')).toEqual({ countryCode: '', regionId: '', cityId: '' });
  });
  it('keeps the trading name, whether staff or the vendor registered the business', async () => {
    const companyId = (await c.companySettings.ensureSeeded()).id;
    const ctx = { companyId, actor: { type: 'user' as const, id: 'staff' }, origin: { surface: 't', action: 'a' } };
    const byStaff = await c.vendors.createByStaff(ctx, { legalName: 'Trade Staff Ltd', tradingName: '  Staff Brand ', vendorType: 'company', taxId: `TS${randomUUID().slice(0, 8).toUpperCase()}`, email: 'ts@trade.test', phone: '', country: name, paymentTermDays: '30', currency: '', approvedExpenseVendor: false, notes: '' }, false);
    const [u] = await db.insert(schema.users).values({ email: `tr-${randomUUID().slice(0, 6)}@trade.test`, passwordHash: 'x', name: 'Self', role: 'vendor' }).returning();
    const own = await c.vendors.registerBusiness({ companyId, userId: required(u).id, legalName: 'Trade Self Ltd', tradingName: 'Self Brand', email: 'self@trade.test', phone: null });
    const { inArray } = await import('drizzle-orm');
    const rows = await db.select({ legal: schema.vendors.legalName, trading: schema.vendors.tradingName }).from(schema.vendors).where(inArray(schema.vendors.id, [byStaff.id, own]));
    expect(rows.find((r) => r.legal === 'Trade Staff Ltd')?.trading).toBe('Staff Brand');
    expect(rows.find((r) => r.legal === 'Trade Self Ltd')?.trading).toBe('Self Brand');
  });
});
