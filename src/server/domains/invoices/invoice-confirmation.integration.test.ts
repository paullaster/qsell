import { beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { getContainer } from '@/server/di/container';
import type { drizzleDb } from '@/server/db/drizzle/client';
import type * as schemaModule from '@/server/db/drizzle/schema';

/**
 * A tax invoice is only made for a confirmed sale, whatever the channel and whoever asks: the one place that decides is the invoice
 * service, so every route to a tax invoice (the screen, the API, the sales invoices list, the system's own follow-ups) meets it (database).
 *   TEST_DATABASE_URL=postgres://... pnpm test
 */
const url = process.env.TEST_DATABASE_URL;
if (url !== undefined && url !== '') process.env.DATABASE_URL = url;

describe.skipIf(url === undefined || url === '')('tax invoices only for confirmed sales (database)', () => {
  let c: ReturnType<typeof getContainer>;
  let db: typeof drizzleDb;
  let schema: typeof schemaModule;
  let companyId: string;
  let staffId: string;
  let tea: string;

  const placed = async () => {
    const [owner] = await db.insert(schema.customers).values({ companyId, number: `IC-${randomUUID().slice(0, 10)}`, name: `Confirm ${randomUUID().slice(0, 6)}`, email: `ic-${randomUUID().slice(0, 8)}@ic.test`, phone: '0711000333', accountType: 'credit', creditLimit: '100000000', paymentTermDays: 30, street: '1 Rd', city: 'Nairobi', countyOrState: 'Nairobi', country: 'Kenya' }).returning();
    const made = await c.salesOrders.place(companyId, { userId: staffId, branchId: null }, { customerId: owner?.id ?? '', lines: [{ productId: tea, quantity: 1 }], paymentMethod: 'mpesa_daraja', neededOn: '', holdUntilPaid: false });
    if (!made.ok) throw new Error(made.error);
    return made.orderId;
  };
  const set = (orderId: string, values: Partial<typeof schemaModule.orders.$inferInsert>) => db.update(schema.orders).set(values).where(eq(schema.orders.id, orderId));
  const taxInvoice = (orderId: string) => c.invoices.generatePdf(orderId, 'tax_invoice');

  beforeAll(async () => {
    process.env.DATA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
    const mod = await import('@/server/di/container');
    db = (await import('@/server/db/drizzle/client')).drizzleDb;
    schema = await import('@/server/db/drizzle/schema');
    c = mod.getContainer();
    companyId = (await c.companySettings.ensureSeeded()).id;
    await c.reasonCodes.ensureSystemReasons(companyId);
    const itemTypeId = `it_ic_${randomUUID().slice(0, 8)}`;
    await db.insert(schema.itemTypes).values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });
    await db.insert(schema.currencies).values({ code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', isBaseCurrency: true }).onConflictDoNothing();
    await c.organizations.ensureDefaultOrgAndBranch(companyId, 'Confirmation Co');
    const [user] = await db.insert(schema.users).values({ email: `staff-${randomUUID().slice(0, 8)}@ic.test`, passwordHash: 'x', name: 'Invoice Staff', role: 'manager' }).returning();
    staffId = user?.id ?? '';
    tea = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({ id: tea, sku: `IC-${randomUUID().slice(0, 8)}`.toUpperCase(), stockCode: `ICS-${randomUUID().slice(0, 8)}`.toUpperCase(), name: 'Confirm tea', slug: `ic-${randomUUID()}`, itemTypeId, price: '100', costPrice: '10', taxRate: '0', isTaxInclusive: true, stockQuantity: 10000 });
  });

  it('a sale staff entered is confirmed once placed: its tax invoice is made', async () => {
    const orderId = await placed();
    expect((await taxInvoice(orderId)).invoiceNumber).toMatch(/\w/);
  });

  it('is refused while the order waits for approval, was refused or was sent back, by every route', async () => {
    for (const approvalStatus of ['pending', 'rejected', 'draft'] as const) {
      const orderId = await placed();
      await set(orderId, { approvalStatus });
      await expect(taxInvoice(orderId)).rejects.toThrow(/waiting for approval/);
      await expect(c.invoices.generateAndEmail(orderId, 'tax_invoice')).rejects.toThrow(/waiting for approval/);
      expect(await c.salesInvoices.raise(orderId)).toMatchObject({ ok: false });
      expect(await c.invoices.listForOrder(orderId)).toHaveLength(0);
    }
  });

  it('a web shop order is not confirmed until it is paid, and then it is', async () => {
    const orderId = await placed();
    await set(orderId, { salesModule: 'ecommerce', paymentStatus: 'unpaid', paymentMethod: 'mpesa_daraja' });
    await expect(taxInvoice(orderId)).rejects.toThrow(/before the order is confirmed/);
    await expect(c.invoices.generateAndEmail(orderId, 'tax_invoice')).rejects.toThrow(/before the order is confirmed/);
    expect(await c.salesInvoices.raise(orderId)).toMatchObject({ ok: false, error: expect.stringContaining('confirmed') as string });
    await set(orderId, { paymentStatus: 'paid' });
    expect((await taxInvoice(orderId)).invoiceNumber).toMatch(/\w/);
  });

  it('a web shop order on account or to be paid on delivery is confirmed at once', async () => {
    for (const paymentMethod of ['on_account', 'pay_on_delivery']) {
      const orderId = await placed();
      await set(orderId, { salesModule: 'ecommerce', paymentStatus: 'unpaid', paymentMethod });
      expect((await taxInvoice(orderId)).invoiceNumber).toMatch(/\w/);
    }
  });

  it('a cancelled order gets no new invoice, but one already issued can still be fetched', async () => {
    const fresh = await placed();
    await set(fresh, { status: 'cancelled' });
    await expect(taxInvoice(fresh)).rejects.toThrow(/cancelled or did not go through/);
    const issued = await placed();
    const made = await taxInvoice(issued);
    await set(issued, { status: 'cancelled' });
    expect((await taxInvoice(issued)).invoiceNumber).toBe(made.invoiceNumber);
  });

  it('the order documents list hides invoices of an order held for approval and never lists a proforma', async () => {
    const orderId = await placed();
    await taxInvoice(orderId);
    await db.insert(schema.invoiceDocuments).values({ orderId, orderNumber: 'X', invoiceNumber: `PRO-LEGACY-${randomUUID().slice(0, 8)}`, documentType: 'proforma', customerEmail: 'a@b.test', customerName: 'A', currency: 'KES', subtotal: '1', tax: '0', shippingFee: '0', totalAmount: '1' });
    const shown = await c.orderDocuments.of(companyId, orderId);
    expect(shown?.invoices.map((i) => i.type)).toEqual(['tax_invoice']);
    await set(orderId, { approvalStatus: 'draft' });
    expect((await c.orderDocuments.of(companyId, orderId))?.invoices).toEqual([]);
  });

  it('a proforma left over from before is not on the sales invoices list and cannot be sent or printed', async () => {
    const orderId = await placed();
    const number = `PRO-OLD-${randomUUID().slice(0, 8)}`;
    await db.insert(schema.invoiceDocuments).values({ orderId, orderNumber: 'X', invoiceNumber: number, documentType: 'proforma', customerEmail: 'a@b.test', customerName: 'A', currency: 'KES', subtotal: '1', tax: '0', shippingFee: '0', totalAmount: '1' });
    expect((await c.salesInvoices.page({ query: number })).rows).toEqual([]);
    expect(await c.salesInvoices.detail(number)).toBeNull();
    await expect(c.salesInvoices.pdf(orderId, 'proforma')).rejects.toThrow(/made from a quote/);
  });
});
