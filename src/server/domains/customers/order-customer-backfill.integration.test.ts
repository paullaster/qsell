import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import type { AppContainer } from '@/server/di/container';
import type * as Schema from '@/server/db/drizzle/schema';
import type { drizzleDb as Db } from '@/server/db/drizzle/client';
import { backfillOrderCustomers, backfillQuoteCustomers } from './order-customer-backfill';

/**
 * Orders saved before every order had to name a customer are given one. The old rows are written inside a transaction that is rolled back
 * at the end (the rule that refuses them is dropped only inside it), so no other test ever sees them.
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL ?? '';
if (url !== '') process.env.DATABASE_URL = url;

class Rollback extends Error {}

describe.skipIf(url === '')(
  'orders and quotations with no customer are given one (database)',
  () => {
    let c: AppContainer;
    let db: typeof Db;
    let schema: typeof Schema;
    let companyId = '';
    const tag = randomUUID().slice(0, 8);

    beforeAll(async () => {
      const mod = await import('@/server/di/container');
      db = (await import('@/server/db/drizzle/client')).drizzleDb;
      schema = await import('@/server/db/drizzle/schema');
      c = mod.getContainer();
      companyId = (await c.companySettings.ensureSeeded()).id;
    });

    const card = (over: { email?: string | null; phone?: string | null; name?: string }) =>
      c.customers.createFromDetails(companyId, {
        name: over.name ?? `Card ${tag}`,
        email: over.email ?? null,
        phone: over.phone ?? null,
      });

    it('finds each order its customer by the sign-in, the email, the phone, or makes one, and uses the walk-in card for no details', async () => {
      const signedIn = await card({ name: `Signed ${tag}`, email: `signed-${tag}@old.test` });
      const byMail = await card({ name: `Mail ${tag}`, email: `mail-${tag}@old.test` });
      const byPhone = await card({
        name: `Phone ${tag}`,
        phone: `0733${tag.replace(/\D/g, '1').slice(0, 6)}`,
      });
      const [account] = await db
        .insert(schema.users)
        .values({ email: `signed-${tag}@old.test`, passwordHash: 'x', name: 'Signed' })
        .returning();
      const walkIn = await c.cashSales.walkIn(companyId);
      const address = {
        street: '1 Moi Avenue',
        city: 'Nairobi',
        countyOrState: 'Nairobi',
        country: 'Kenya',
      };

      const id = (n: string) => `bf_${tag}_${n}`;
      const legacy: Record<string, { user?: string; email: string; phone: string; name: string }> =
        {
          sign: { user: account?.id, email: '', phone: '', name: 'x' },
          mail: { email: `MAIL-${tag}@old.test`, phone: '0700', name: 'Whoever' },
          phone: { email: '', phone: byPhone.phone ?? '', name: 'Whoever' },
          new1: { email: `new-${tag}@old.test`, phone: '0711000555', name: `New ${tag}` },
          new2: { email: `NEW-${tag}@old.test`, phone: '0711000555', name: `New ${tag}` },
          bad: { email: 'not-an-email', phone: '', name: `Bad mail ${tag}` },
          none: { email: '', phone: '—', name: '' },
        };

      try {
        await db.transaction(async (tx) => {
          await tx.execute(sql`ALTER TABLE orders DROP CONSTRAINT orders_customer_chk`);
          for (const [n, o] of Object.entries(legacy)) {
            await tx.execute(sql`INSERT INTO orders (currency, id, order_number, user_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, payment_method, payment_status)
            VALUES ('KES', ${id(n)}, ${`BF-${tag}-${n}`}, ${o.user ?? null}, ${o.name}, ${o.email}, ${o.phone}, ${JSON.stringify(address)}::jsonb, 1, 0, 0, 1, 'cash', 'unpaid')`);
          }
          const ids = Object.keys(legacy).map(id);
          const deps = {
            db: tx as never,
            customers: c.customers,
            walkIn: (company: string) => c.cashSales.walkIn(company),
            defaultCompanyId: companyId,
          };

          // A dry run changes nothing and says what it would do.
          const dry = await backfillOrderCustomers(deps, { apply: false });
          expect(dry.updated).toBe(0);
          expect(dry.by.sign_in).toBeGreaterThanOrEqual(1);
          expect(dry.cardsMade).toBeGreaterThanOrEqual(2);
          const untouched = await tx
            .select({ id: schema.orders.id })
            .from(schema.orders)
            .where(inArray(schema.orders.id, ids));
          expect(untouched.length).toBe(ids.length);
          expect(await c.customers.lookupByEmail(companyId, `new-${tag}@old.test`)).toBeNull();

          const done = await backfillOrderCustomers(deps, { apply: true });
          expect(done.failed).toEqual([]);
          expect(done.remaining).toBe(0);
          expect((await backfillOrderCustomers(deps, { apply: true })).found).toBe(0);

          const rows = new Map(
            (await tx.select().from(schema.orders).where(inArray(schema.orders.id, ids))).map(
              (r) => [r.id, r],
            ),
          );
          const customerOf = (n: string) => rows.get(id(n))?.tradeCustomerId;
          expect(customerOf('sign')).toBe(signedIn.id);
          expect(customerOf('mail')).toBe(byMail.id);
          expect(customerOf('phone')).toBe(byPhone.id);
          expect(customerOf('none')).toBe(walkIn);

          // One person with two orders is one new card, with the details from the order.
          const made = await c.customers.lookupByEmail(companyId, `new-${tag}@old.test`);
          expect(made).not.toBeNull();
          expect(customerOf('new1')).toBe(made?.id);
          expect(customerOf('new2')).toBe(made?.id);
          expect(made).toMatchObject({
            name: `New ${tag}`,
            accountType: 'cash',
            phone: '0711000555',
            city: 'Nairobi',
          });

          // An email the card form refuses is left off; the person is kept.
          const bad = await c.customers.byId(companyId, customerOf('bad') ?? randomUUID());
          expect(bad).toMatchObject({ name: `Bad mail ${tag}`, email: null });

          // None of them was sold on account, so none reads as a sale on account.
          for (const row of rows.values()) expect(row.customerAccountType).toBe('cash');

          // Quotations: the same matching. A proforma invoice may have none, so it is left as it is.
          await tx.execute(sql`ALTER TABLE sales_quotes DROP CONSTRAINT sales_quotes_customer_chk`);
          const quote = async (
            n: string,
            kind: 'quote' | 'proforma',
            email: string | null,
            name: string,
            phone: string | null = null,
          ) => {
            const [q] = await tx
              .insert(schema.salesQuotes)
              .values({ currency: 'KES',
                companyId,
                quoteNumber: `BQ-${tag}-${n}`,
                customerName: name,
                customerEmail: email,
                customerPhone: phone,
                billingAddress: { city: 'Mombasa' },
                documentKind: kind,
              })
              .returning();
            return q?.id ?? '';
          };
          const qMail = await quote('mail', 'quote', `MAIL-${tag}@old.test`, 'Typed name');
          const qNew1 = await quote(
            'new1',
            'quote',
            `qnew-${tag}@old.test`,
            `Quote ${tag}`,
            '0722000999',
          );
          const qNew2 = await quote('new2', 'quote', `qnew-${tag}@old.test`, `Quote ${tag}`, '0722000999');
          const qNameOnly = await quote('name', 'quote', null, `Only name ${tag}`);
          const qProforma = await quote('pro', 'proforma', null, `Anonymous ${tag}`);

          const quoteDry = await backfillQuoteCustomers(deps, { apply: false });
          expect(quoteDry.updated).toBe(0);
          const quoteDone = await backfillQuoteCustomers(deps, { apply: true });
          expect(quoteDone.failed).toEqual([]);
          expect(quoteDone.remaining).toBe(0);
          expect((await backfillQuoteCustomers(deps, { apply: true })).found).toBe(0);

          const quotes = new Map(
            (
              await tx
                .select()
                .from(schema.salesQuotes)
                .where(inArray(schema.salesQuotes.id, [qMail, qNew1, qNew2, qNameOnly, qProforma]))
            ).map((q) => [q.id, q]),
          );
          expect(quotes.get(qMail)?.customerId).toBe(byMail.id);
          const qMade = await c.customers.lookupByEmail(companyId, `qnew-${tag}@old.test`);
          expect(qMade).toMatchObject({
            name: `Quote ${tag}`,
            phone: '0722000999',
            city: 'Mombasa',
            accountType: 'cash',
          });
          expect(quotes.get(qNew1)?.customerId).toBe(qMade?.id);
          expect(quotes.get(qNew2)?.customerId).toBe(qMade?.id);
          expect(quotes.get(qNameOnly)?.customerId).not.toBeNull();
          expect(quotes.get(qProforma)?.customerId).toBeNull();
          // What the quotation says about the customer is not rewritten.
          expect(quotes.get(qMail)).toMatchObject({
            customerName: 'Typed name',
            customerEmail: `MAIL-${tag}@old.test`,
          });
          const trail = await tx
            .select()
            .from(schema.salesQuoteEvents)
            .where(inArray(schema.salesQuoteEvents.quoteId, [qMail, qNew1]));
          expect(trail.map((e) => e.eventType)).toEqual(['customer_attached', 'customer_attached']);
          expect(trail[0]?.details).toMatchObject({ how: 'backfill' });

          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) throw error;
      }
      // The old rows and the dropped rule were only ever inside the transaction.
      const left = await db.execute(sql`SELECT 1 FROM orders WHERE id LIKE ${`bf_${tag}%`}`);
      expect(left.length).toBe(0);
      const rules = await db.execute(
        sql`SELECT 1 FROM pg_constraint WHERE conname IN ('orders_customer_chk', 'sales_quotes_customer_chk')`,
      );
      expect(rules.length).toBe(2);
    });

    it('keeps a customer that has quotations from being deleted', async () => {
      const owner = await card({ name: `Quoted ${tag}`, email: `quoted-${tag}@old.test` });
      await db
        .insert(schema.salesQuotes)
        .values({ currency: 'KES',
          companyId,
          quoteNumber: `BQ-${tag}-del`,
          customerName: owner.name,
          customerId: owner.id,
          documentKind: 'quote',
        });
      await expect(c.customers.deleteCustomer(companyId, owner.id)).rejects.toThrow(
        /has quotations and cannot be deleted/,
      );
    });
  },
);
