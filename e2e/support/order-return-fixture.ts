/**
 * An invoiced order for the returns tests: `<tag> <quantity> <issued> [returned]` makes an order of `quantity` units at 100 each, with a customer card,
 * a tax invoice, `issued` units already taken out of stock and `returned` units already credited back. Prints one JSON line.
 *   tsx e2e/support/order-return-fixture.ts <tag> 10 6
 */
export {};

async function main(): Promise<void> {
  const [tag = 'x', quantity = '10', issued = '0', returned = '0'] = process.argv.slice(2);
  const qty = Number(quantity);
  const out = Number(issued);
  const back = Number(returned);
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const { getContainer } = await import('@/server/di/container');
  const schema = await import('@/server/db/drizzle/schema');
  const { sql } = await import('drizzle-orm');
  const { randomUUID } = await import('node:crypto');
  const company = await getContainer().companySettings.ensureSeeded();
  const [branch] = await db.select().from(schema.branches).limit(1);
  const [product] = await db.select().from(schema.products).limit(1);
  if (branch === undefined || product === undefined)
    throw new Error('the e2e database has no branch or product');
  const id = `rt_${tag}_${randomUUID().slice(0, 6)}`;
  const number = `RTN-${tag}-${id.slice(-6)}`.toUpperCase();
  const [customer] = await db
    .insert(schema.customers)
    .values({
      companyId: company.id,
      number: `RC${id.slice(-8)}`.toUpperCase(),
      name: `Return customer ${tag}`,
      phone: `0733${String(Math.floor(Math.random() * 900000) + 100000)}`,
      accountType: 'cash',
      creditLimit: '0',
    })
    .returning();
  if (customer === undefined) throw new Error('no customer');
  const total = qty * 100;
  await db.execute(sql`INSERT INTO orders (currency, id, order_number, user_id, branch_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, payment_method, trade_customer_id, status)
    VALUES ('KES', ${id}, ${number}, 'u', ${branch.id}::uuid, ${customer.name}, 'e@x.io', '1', '{"street":"s","city":"c","countyOrState":"x","country":"k"}'::jsonb, ${total}, 0, 0, ${total}, 'cash', ${customer.id}::uuid, 'processing')`);
  await db.insert(schema.orderItems).values({
    orderId: id,
    productId: product.id,
    productName: 'Returnable widget',
    sku: 'W',
    quantity: qty,
    unitPrice: '100.00',
    totalPrice: total.toFixed(2),
    imageUrl: '',
    unitCost: '60.0000',
  });
  if (out > 0)
    await db.insert(schema.inventoryMovements).values({
      id: `mv_${randomUUID()}`,
      productId: product.id,
      productName: product.name,
      changeAmount: -out,
      previousStock: 100,
      newStock: 100 - out,
      changeType: 'order_fulfillment',
      referenceId: id,
    });
  await db.insert(schema.invoiceDocuments).values({
    orderId: id,
    orderNumber: number,
    invoiceNumber: `RTI-${number}`,
    documentType: 'tax_invoice',
    customerEmail: 'e@x.io',
    customerName: customer.name,
    currency: 'KES',
    subtotal: String(total),
    tax: '0',
    shippingFee: '0',
    totalAmount: String(total),
    pdfStorageKey: 'x.pdf',
    emailStatus: 'not_sent',
    meta: {},
  });
  // Goods already credited back, as a return that was counted in and credited would leave them.
  if (back > 0)
    await getContainer().creditNotes.issueForOrder({
      orderId: id,
      lines: [{ productId: product.id, quantity: back }],
      reason: { code: 'returned_goods' },
      issuedBy: 'e2e-fixture',
    });
  process.stdout.write(`FIXTURE ${JSON.stringify({ id, number })}\n`);
  process.exit(0);
}

void main();
