import { testCustomerId } from '../../src/server/testing/order-customer';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { FAKE_BANK_PORT } from './constants';
import { booksStart } from '../../src/server/testing/books-start';

/**
 * Seeds the end-to-end database: the admin, a few products, 47 quote templates (so the
 * Autocomplete has more than a page to show), two section templates, and a cash and a credit
 * customer among 25 more. Safe to run again: it does nothing once the data is there.
 */
async function main(): Promise<void> {
  const { UserRepository } = await import('@/server/domains/auth/user-repository');
  await new UserRepository().ensureSuperAdminSeed();
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const { SalesQuoteService } = await import('@/server/domains/quotes/service');
  const { SectionTemplateService } =
    await import('@/server/domains/quotes/section-template-service');

  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  // The taxpayer's number is called by the authority's own name on screen, and checked against its format. Messages go by themselves,
  // long enough for a slow machine to see them and soon enough not to sit over a button on the next step, as a company may choose in its message settings.
  await db.update(schema.companySettings).set({ taxAuthority: 'kra', uiConfig: { feedback: { durationMs: { success: 30_000, info: 30_000, warning: 20_000, error: 20_000 } } } }).where(eq(schema.companySettings.id, company.id));
  const quotes = new SalesQuoteService();
  if ((await quotes.listTemplates()).length > 0) {
    console.warn('e2e seed: already seeded');
    await seedFinance();
    await seedRefundExtras();
    await seedApprovals();
    await seedUnitDocuments();
    await seedCashDrawers();
    await seedStatementPull();
    await seedReversal();
    await seedVendors();
    await seedPurchaseTax();
    return;
  }
  await container.organizations.ensureDefaultOrgAndBranch(company.id, 'E2E Co');
  await db
    .insert(schema.currencies)
    .values([
      { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh' },
      { code: 'USD', name: 'US Dollar', symbol: '$' },
      // Nothing else in the tests is booked in francs, so a books rate for it can be set and changed freely.
      { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF' },
    ])
    .onConflictDoNothing();
  // The company's currency is chosen with the books' setup, and prices and quotes need it, so the books are set up before anything is priced.
  await setUpBooks();
  const itemTypeId = `it_e2e_${randomUUID().slice(0, 8)}`;
  await db
    .insert(schema.itemTypes)
    .values({ id: itemTypeId, code: Math.floor(Math.random() * 1e9), name: itemTypeId });

  // A product can only be saved in the editor with a category, so the seeded ones have one.
  const categoryId = `cat_e2e_${randomUUID().slice(0, 8)}`;
  await db.insert(schema.categories).values({ id: categoryId, name: 'E2E Pantry', slug: categoryId, hsCode: '2106' });

  const products: Record<string, string> = {};
  for (const [name, price] of [
    ['Rice 5kg', '600'],
    ['Rice 10kg', '1100'],
    ['Flour 2kg', '200'],
    ['Sugar 1kg', '180'],
    ['Salt 500g', '50'],
  ] as const) {
    const id = `prod_${randomUUID()}`;
    products[name] = id;
    const code = name.replace(/\W/g, '').slice(0, 6).toUpperCase();
    await db.insert(schema.products).values({
      id,
      sku: `E2E-${code}`,
      stockCode: `E2ES-${code}`,
      name,
      slug: `e2e-${randomUUID()}`,
      itemTypeId,
      categoryId,
      categoryName: 'E2E Pantry',
      price,
      costPrice: '100',
      taxRate: '0',
      isTaxInclusive: true,
      stockQuantity: 500,
    });
  }

  // Fish sold by the kilogram, one for each project (they share this database and each saves its own changes).
  const kilogram = (await db.select().from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.code, 'KG'))).at(0);
  if (kilogram === undefined) throw new Error('e2e seed: the standard units are missing');
  for (const label of ['Desktop', 'Phone']) {
    await db.insert(schema.products).values({
      id: `prod_${randomUUID()}`,
      sku: `E2E-FISH-${label.toUpperCase()}`,
      stockCode: `E2ES-FISH-${label.toUpperCase()}`,
      name: `Fish kg ${label}`,
      slug: `e2e-${randomUUID()}`,
      itemTypeId,
      categoryId,
      categoryName: 'E2E Pantry',
      baseUnitId: kilogram.id,
      price: '300',
      costPrice: '120',
      taxRate: '0',
      isTaxInclusive: true,
      stockQuantity: 0,
    });
  }

  // An item with stock in the location ledger, for the item card's browser test (the other items only have the old counters).
  const cardItemId = `prod_${randomUUID()}`;
  await db.insert(schema.products).values({
    id: cardItemId,
    sku: 'E2E-CARDTEA',
    stockCode: 'E2ES-CARDTEA',
    name: 'Card tea 250g',
    slug: `e2e-${randomUUID()}`,
    itemTypeId,
    categoryId,
    categoryName: 'E2E Pantry',
    price: '250',
    costPrice: '120',
    taxRate: '0',
    isTaxInclusive: true,
    stockQuantity: 40,
  });
  // The old counter and its journal say 40 too, as they would for stock that was received: a check of the whole company finds the
  // old and the new side agreeing about this item.
  await db.insert(schema.inventoryMovements).values({ id: `mv_${randomUUID()}`, productId: cardItemId, productName: 'Card tea 250g', changeAmount: 40, previousStock: 0, newStock: 40, changeType: 'restock', referenceId: 'card-tea' });
  // A box of 12 for the carton price tests (the standard units include BOX).
  const boxUnit = (await db.select().from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.code, 'BOX'))).at(0);
  if (boxUnit === undefined) throw new Error('e2e seed: the standard units are missing');
  await db.insert(schema.productUnits).values({ productId: cardItemId, unitId: boxUnit.id, qtyPerBase: '12' });
  // Salt, which has stock to sell at the counter, also comes in a box of 12 (the till tests of other units).
  await db.insert(schema.productUnits).values({ productId: products['Salt 500g'] ?? '', unitId: boxUnit.id, qtyPerBase: '12' });
  // Tea with a box of 12 on the web shop tests, one for each project (they share this database and each saves its own changes).
  for (const label of ['Desktop', 'Phone']) {
    const id = `prod_${randomUUID()}`;
    await db.insert(schema.products).values({
      id,
      sku: `E2E-SHOPTEA-${label.toUpperCase()}`,
      stockCode: `E2ES-SHOPTEA-${label.toUpperCase()}`,
      name: `Shop tea ${label}`,
      slug: `e2e-${randomUUID()}`,
      itemTypeId,
      categoryId,
      categoryName: 'E2E Pantry',
      price: '250',
      costPrice: '120',
      taxRate: '0',
      isTaxInclusive: true,
      stockQuantity: 500,
    });
    await db.insert(schema.productUnits).values({ productId: id, unitId: boxUnit.id, qtyPerBase: '12' });
  }
  // An item with prices at a branch and on a route, for the item card's prices box. Its tax is 16%, so the margin is worked on the net.
  const priceBranch = (await db.select().from(schema.branches).limit(1)).at(0);
  if (priceBranch === undefined) throw new Error('e2e seed: the branch is missing');
  const placeItemId = `prod_${randomUUID()}`;
  await db.insert(schema.products).values({
    id: placeItemId,
    sku: 'E2E-PLACETEA',
    stockCode: 'E2ES-PLACETEA',
    name: 'Place tea',
    slug: `e2e-${randomUUID()}`,
    itemTypeId,
    categoryId,
    categoryName: 'E2E Pantry',
    price: '116',
    standardPrice: '110',
    costPrice: '50',
    taxRate: '16',
    isTaxInclusive: true,
    stockQuantity: 0,
  });
  await db.insert(schema.etimsItems).values({
    productId: placeItemId,
    companyId: company.id,
    scope: 'company',
    branchId: null,
    kraItemCode: 'KE2E0001PLACE',
    status: 'registered',
    name: 'Place tea',
    itemTypeCode: '2',
    taxCode: 'B',
    qtyUnitCode: 'U',
    pkgUnitCode: 'CT',
    itemClassCode: '99000000',
  });
  await db.insert(schema.salesRoutes).values({ companyId: company.id, code: 'E2EROUTE', name: 'E2E Kisumu round', branchId: priceBranch.id, mode: 'both', createdBy: 'e2e' });
  for (const [code, scopes, price] of [
    ['E2E-BRANCH-PRICE', { branch: { op: 'in', values: [priceBranch.id] } }, '125'],
    ['E2E-ROUTE-PRICE', { route: { op: 'in', values: ['e2eroute'] } }, '120'],
  ] as const) {
    const [list] = await db
      .insert(schema.priceLists)
      .values({ companyId: company.id, code, name: `${code} list`, currency: 'KES', scopes: scopes as never, status: 'active', createdBy: 'e2e' })
      .returning({ id: schema.priceLists.id });
    await db.insert(schema.priceListLines).values({ priceListId: list?.id ?? '', productId: placeItemId, price, createdBy: 'e2e' });
  }
  const cardPlace = await container.stockLocations.ensureDefault(company.id);
  await db.transaction((tx) =>
    container.stockLedger.post(tx, {
      companyId: company.id,
      productId: cardItemId,
      locationId: cardPlace.id,
      type: 'receipt',
      quantity: 40,
      unitCost: 120,
      actor: { type: 'system' },
      documentType: 'e2e_seed',
      documentId: 'card-tea',
      documentLineId: 'card-tea-1',
    }),
  );

  const user = (await db.select().from(schema.users).limit(1)).at(0);
  if (user === undefined) throw new Error('e2e seed: the admin was not created');
  const line = (name: string, quantity = 1) => ({
    sectionId: null,
    productId: products[name] ?? '',
    quantity,
    priceMode: 'catalog' as const,
    discountPercent: 0,
  });
  const template = (name: string, lines: ReturnType<typeof line>[]) => ({
    name,
    currency: 'KES',
    paymentMethod: 'mpesa_daraja',
    showBillingAddress: false,
    validityDays: 30,
    quoteDiscountPercent: 0,
    shippingFee: 0,
    tags: [],
    isDefault: false,
    sections: [],
    lines,
  });
  await quotes.saveTemplate(
    user.id,
    null,
    template('Pack 5kg', [line('Rice 5kg', 2), line('Sugar 1kg')]) as never,
  );
  await quotes.saveTemplate(
    user.id,
    null,
    template('Pack 10kg', [line('Rice 10kg', 2), line('Flour 2kg')]) as never,
  );
  for (let i = 1; i <= 45; i += 1) {
    const name = `Bulk template ${String(i).padStart(2, '0')}`;
    await quotes.saveTemplate(user.id, null, template(name, [line('Salt 500g')]) as never);
  }

  const sections = new SectionTemplateService();
  const item = (name: string, quantity: number) => ({
    productId: products[name] ?? '',
    quantity,
    priceMode: 'catalog',
    discountPercent: 0,
  });
  await sections.save(user.id, null, {
    name: 'Baking set',
    sectionTitle: 'Baking',
    showLines: true,
    lines: [item('Flour 2kg', 3)],
  });
  await sections.save(user.id, null, {
    name: 'Tea set',
    sectionTitle: 'Tea time',
    showLines: false,
    lines: [item('Sugar 1kg', 1)],
  });

  const customer = (name: string, accountType: string, i: number) => ({
    companyId: company.id,
    number: `E2E${String(i).padStart(3, '0')}`,
    name,
    accountType,
    creditLimit: '100000',
    email: `${name.toLowerCase().replace(/\W+/g, '.')}@e2e.test`,
    phone: `07000${String(i).padStart(5, '0')}`,
    street: `${String(i)} Test Road`,
    city: 'Nairobi',
    countyOrState: 'Nairobi',
    postalCode: '00100',
  });
  await db
    .insert(schema.customers)
    .values([
      customer('Alice Cash', 'cash', 1),
      customer('Bob Credit', 'credit', 2),
      ...Array.from({ length: 25 }, (_, i) =>
        customer(`Bulk customer ${String(i + 1).padStart(2, '0')}`, 'cash', i + 3),
      ),
    ]);

  // Thirty-two quotes, so the list has more than a page (25) to show.
  for (let i = 1; i <= 32; i += 1) {
    const quote = await quotes.create(user.id, {
      customerName: `List customer ${String(i).padStart(2, '0')}`,
      customerEmail: `list${String(i)}@e2e.test`,
      currency: 'KES',
      paymentMethod: 'mpesa_daraja',
      discountPercent: 0,
      shippingFee: 0,
      deliveryAddress: { street: '1', city: 'Nairobi', countyOrState: 'Nairobi', country: 'KE' },
      sections: [],
      lines: [{ productId: products['Salt 500g'] ?? '', quantity: 1, discountPercent: 0 }],
    } as never);
    if (i % 8 === 0) {
      await db
        .update(schema.salesQuotes)
        .set({ status: 'cancelled' })
        .where(eq(schema.salesQuotes.id, quote.id));
    }
  }
  await seedFinance();
  await seedRefundExtras();
  await seedApprovals();
  await seedUnitDocuments();
  await seedCashDrawers();
  await seedStatementPull();
  await seedReversal();
  await seedVendors();
  await seedPurchaseTax();
  await assertBooksAgree();
  console.warn('e2e seed: done');
}

/**
 * The seed writes some ledger rows itself. If one of them disagrees with its history, the nightly integrity check would raise an
 * alert in every test run, so a seed that leaves one is stopped here, naming it, rather than shipping a false alarm.
 */
async function assertBooksAgree(): Promise<void> {
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  const drift = await container.finance.customerLedger.drift(company.id);
  if (drift.length > 0) {
    throw new Error(`e2e seed: ${String(drift.length)} customer ledger entries disagree with their history: ${drift.map((d) => d.document_no).join(', ')}. Post them through customerLedger.addEntry.`);
  }
}

/**
 * Finance for the receipt and refund screens: the chart of accounts, a bank, a cash method that can
 * be refunded through, and one posted receipt with money left unapplied (so there is something to
 * refund). Safe to run again.
 */
/**
 * 27 documents waiting on the admin for approval, sent by the admin (a step may allow self-approval), so the
 * inbox and "my requests" have more than a page to show. Safe to run again.
 */
async function seedApprovals(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  const admin = (await db.select().from(schema.users).limit(1)).at(0);
  if (admin === undefined) throw new Error('e2e seed: the admin was not created');
  const existing = await db.select({ id: schema.approvalWorkflows.id }).from(schema.approvalWorkflows).where(eq(schema.approvalWorkflows.code, 'E2E-INBOX')).limit(1);
  if (existing.length > 0) return;
  await container.reasonCodes.ensureSystemReasons(company.id);
  // The seed only writes the requests; nothing here may touch real orders.
  container.approvals.registerDocument('sales_order', { snapshot: () => Promise.resolve({}), onReleased: () => Promise.resolve(), onRejected: () => Promise.resolve(), onReopened: () => Promise.resolve() });
  const actor = { type: 'user' as const, id: admin.id };
  const customerId = randomUUID();
  const wf = await container.approvalConfig.createWorkflow(company.id, { code: 'E2E-INBOX', name: 'E2E inbox', trigger: 'sales_order.submitted' }, actor);
  await container.approvalConfig.saveDraft(company.id, wf.id, { conditions: { op: 'eq', field: 'customer.id', value: customerId }, steps: [{ sequence: 1, name: 'Admin', approver: { type: 'user', userId: admin.id }, allowSelfApproval: true }] } as never, actor);
  await container.approvalConfig.publish(company.id, wf.id, actor, { code: 'POLICY_CHANGE' });
  for (let i = 0; i < 27; i++) {
    await db.transaction((t) =>
      container.approvals.submit({ companyId: company.id, trigger: 'sales_order.submitted', documentId: `E2E-INBOX-${String(i).padStart(2, '0')}`, requestedBy: admin.id, amount: 5 + i, snapshot: { customer: { id: customerId } } }, t),
    );
  }
}

async function setUpBooks(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  const user = (await db.select().from(schema.users).limit(1)).at(0);
  if (user === undefined) throw new Error('e2e seed: the admin was not created');
  const ctx = { companyId: company.id, actor: { type: 'user' as const, id: user.id }, origin: { surface: 'e2e', action: 'seed' } };
  await container.reasonCodes.ensureSystemReasons(company.id);
  if ((await container.finance.setup.getSettings(company.id)) === null) await container.finance.setup.applyTemplate(ctx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
}

async function seedFinance(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const fin = container.finance;
  const company = await container.companySettings.ensureSeeded();
  const user = (await db.select().from(schema.users).limit(1)).at(0);
  if (user === undefined) throw new Error('e2e seed: the admin was not created');
  const ctx = { companyId: company.id, actor: { type: 'user' as const, id: user.id }, origin: { surface: 'e2e', action: 'seed' } };
  await container.reasonCodes.ensureSystemReasons(company.id);
  if ((await fin.setup.getSettings(company.id)) === null) {
    await fin.setup.applyTemplate(ctx, 'kenya', { baseCurrency: 'KES', fiscalYearStart: booksStart(new Date(), 11) });
  }
  const methods = await fin.paymentMethods.list(company.id);
  if (!methods.some((m) => m.method.code === 'E2ETILL')) {
    // A cash account for the tills, with a way of paying into it, so a till's closing difference has somewhere to be written.
    const till = await fin.bankAccounts.create(ctx, { code: 'E2ETILL', name: 'E2E Till cash', kind: 'cash', currency: 'KES' });
    const tillGl = (await fin.setup.listAccounts(company.id)).find((a) => a.no === '1110') ?? (await fin.setup.listAccounts(company.id)).find((a) => a.no === '1120');
    const manualProvider = (await fin.paymentMethods.providerChoices(company.id)).find((p) => p.isSystem);
    if (tillGl !== undefined && manualProvider !== undefined) {
      await fin.paymentMethods.create(ctx, { code: 'E2ETILL', name: 'E2E Till cash', kind: 'cash', balancingBankAccountId: till.id, providerId: manualProvider.id, glAccountId: tillGl.id, usableFor: ['customer_receipt'] });
    }
  }
  if (methods.some((m) => m.method.code === 'E2ECASH')) return;
  const bank = await fin.bankAccounts.create(ctx, { code: 'E2EBANK', name: 'E2E Bank', kind: 'bank', currency: 'KES' });
  const accounts = await fin.setup.listAccounts(company.id);
  const gl = accounts.find((a) => a.no === '1120');
  const manual = (await fin.paymentMethods.providerChoices(company.id)).find((p) => p.isSystem);
  if (gl === undefined || manual === undefined) throw new Error('e2e seed: the chart of accounts is incomplete');
  const method = await fin.paymentMethods.create(ctx, {
    code: 'E2ECASH',
    name: 'E2E Cash',
    kind: 'cash',
    balancingBankAccountId: bank.id,
    providerId: manual.id,
    glAccountId: gl.id,
    usableFor: ['customer_receipt', 'customer_refund'],
    refundDestination: 'manual',
  });
  const alice = (await db.select().from(schema.customers).where(eq(schema.customers.number, 'E2E001'))).at(0);
  if (alice === undefined) throw new Error('e2e seed: the customer was not created');
  const receipt = await fin.receipts.create(ctx, {
    customerId: alice.id,
    paymentMethodId: method.id,
    amount: '500.00',
    paymentDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' }),
    externalReference: 'E2E-SEED-1',
  });
  await fin.receipts.post(ctx, receipt.id, { allocate: 'none' });
}

/**
 * What the refund-extras screens need, once for each browser project (desktop and phone) so the two never
 * use each other's records: approved bank-transfer refunds to put in a file, a file made by another person
 * for the admin to confirm, a paid refund whose money can come back, a refund whose M-Pesa payment is in
 * doubt, and a wallet with two adjustment requests made by another person. Safe to run again.
 */
async function seedRefundExtras(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const fin = container.finance;
  const company = await container.companySettings.ensureSeeded();
  const admin = (await db.select().from(schema.users).limit(1)).at(0);
  if (admin === undefined) throw new Error('e2e seed: the admin was not created');
  const done = await db.select({ id: schema.customers.id }).from(schema.customers).where(eq(schema.customers.number, 'E2E-RX-DESKTOP-1')).limit(1);
  if (done.length > 0) return;
  const maker = (await db.insert(schema.users).values({ email: `e2e-maker-${randomUUID()}@e2e.test`, passwordHash: 'x', name: 'E2E Maker', role: 'manager' }).returning())[0];
  const adminCtx = { companyId: company.id, actor: { type: 'user' as const, id: admin.id }, origin: { surface: 'e2e', action: 'seed' } };
  const makerCtx = { ...adminCtx, actor: { type: 'user' as const, id: maker.id } };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });

  const methods = await fin.paymentMethods.list(company.id);
  const cash = methods.find((m) => m.method.code === 'E2ECASH')?.method;
  if (cash === undefined) throw new Error('e2e seed: the cash method is missing');
  const manual = (await fin.paymentMethods.providerChoices(company.id)).find((p) => p.isSystem);
  if (manual === undefined) throw new Error('e2e seed: the manual provider is missing');
  const gl = (await fin.setup.listAccounts(company.id)).find((a) => a.no === '1120');
  if (gl === undefined) throw new Error('e2e seed: the chart of accounts is incomplete');
  const bankId = cash.balancingBankAccountId;
  await db.update(schema.bankAccounts).set({ details: { accountNumber: '0011223344', bankName: 'E2E Bank' } }).where(eq(schema.bankAccounts.id, bankId));
  const transfer = await fin.paymentMethods.create(adminCtx, { code: 'E2EBT', name: 'E2E Bank transfer', kind: 'bank_transfer', balancingBankAccountId: bankId, providerId: manual.id, glAccountId: gl.id, usableFor: ['customer_receipt', 'customer_refund'], refundDestination: 'manual' });
  const daraja = await fin.paymentProviders.create(adminCtx, { providerCode: 'mpesa_daraja', displayName: 'E2E Daraja' });
  await fin.creditPolicy.save(adminCtx, { groupCode: null, walletEnabled: true, allowDeposits: true, overpaymentDefault: 'ask', autoApply: 'never', creditNoteExcess: 'ask', refundsEnabled: true, walletCashOut: true, maxBalance: null, label: 'Wallet' });

  const bankDetails = { bankName: 'KCB', accountNumber: '1234567890', accountName: 'E2E Customer' };
  let n = 0;
  const customer = async (tag: string, label: string) => {
    n += 1;
    const [c] = await db.insert(schema.customers).values({ companyId: company.id, number: `E2E-RX-${tag.toUpperCase()}-${String(n)}`, name: `${label} ${tag}`, phone: `0722${String(100000 + n)}`, accountType: 'cash', creditLimit: '0' }).returning();
    return c;
  };
  const unapplied = async (customerId: string, amount: string, deposit = false) => {
    const r = await fin.receipts.create(adminCtx, { customerId, paymentMethodId: cash.id, amount, paymentDate: today, isDeposit: deposit });
    await fin.receipts.post(adminCtx, r.id, { allocate: 'none' });
    return r.id;
  };
  const refund = async (customerId: string, receiptId: string, amount: string, methodId: string, details: Record<string, string>, by = adminCtx) => {
    const r = await fin.refunds.create(by, { customerId, sourceKind: 'receipt_unapplied', sourceId: receiptId, amount, paymentMethodId: methodId, payoutDetails: details, reasonCode: 'CUSTOMER_REQUEST' });
    await fin.refunds.submit(by, r.id);
    return r;
  };

  for (const [tag, bump] of [['Desktop', 0], ['Phone', 1]] as const) {
    // two approved bank transfers to choose from when making a file
    for (const [label, amount] of [['Bank A', 410 + bump], ['Bank B', 120 + bump]] as const) {
      const c = await customer(tag, label);
      await refund(c.id, await unapplied(c.id, String(amount)), String(amount), transfer.id, bankDetails);
    }
    // a file another person made, waiting for the bank's confirmation
    const filed = await customer(tag, 'Filed');
    const filedRefund = await refund(filed.id, await unapplied(filed.id, String(205 + bump)), String(205 + bump), transfer.id, bankDetails);
    const filedFile = await fin.refundFiles.generate(makerCtx, { methodId: transfer.id, format: 'csv', refundIds: [filedRefund.id] });
    // The test server has no media storage, so the bank's confirmation is on the file already.
    await fin.refundFiles.attach(makerCtx, filedFile.id, { mediaAssetId: 'media_e2e', fileName: 'bank-confirmation.png' });
    // a refund that was paid, whose money can come back
    const paid = await customer(tag, 'Returned');
    const paidRefund = await refund(paid.id, await unapplied(paid.id, String(300 + bump)), String(300 + bump), cash.id, { recipientName: 'E2E Customer' });
    await fin.refunds.attach(adminCtx, paidRefund.id, { mediaAssetId: 'media_e2e', fileName: 'slip.jpg' });
    await fin.refunds.recordPayout(adminCtx, paidRefund.id, { paidFromMethodId: cash.id, reference: `E2E-PAID-${tag}` });
    // an M-Pesa payment that could not be confirmed
    const doubt = await customer(tag, 'Doubt');
    const doubtRefund = await refund(doubt.id, await unapplied(doubt.id, String(90 + bump)), String(90 + bump), cash.id, { recipientName: 'E2E Customer' });
    await db.insert(schema.providerOperations).values({ companyId: company.id, providerId: daraja.id, methodId: cash.id, operation: 'b2c', status: 'in_doubt', idempotencyKey: `e2e:refund:${doubtRefund.id}:payout:1`, subjectType: 'refund', subjectId: doubtRefund.id, amount: String(90 + bump), input: {}, failureCode: 'NO_RESULT', failureReason: 'No answer arrived. It must be checked with the platform before anything is done again.' });
    // a wallet, with a take-off asked for by someone else
    const holder = await customer(tag, 'Wallet');
    await unapplied(holder.id, '400', true);
    const asked = await fin.creditAdjustments.request(makerCtx, { kind: 'wallet_decrease', customerId: holder.id, amount: String(40 + bump), reasonCode: 'DATA_ENTRY_ERROR' });
    await fin.creditAdjustments.submit(makerCtx, asked.id);
  }
}

/**
 * What the unit screens that look at documents need: fish sold by the kilogram (and by the crate of 20 kg) on the shop, and for
 * each project an invoiced order of 3 crates, so a credit note can be issued in crates. Safe to run again.
 */
async function seedUnitDocuments(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const { sql } = await import('drizzle-orm');
  const container = getContainer();
  const existing = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.sku, 'E2E-FISH-SHOP')).limit(1);
  if (existing.length > 0) return;
  const kilogram = (await db.select().from(schema.unitsOfMeasure).where(eq(schema.unitsOfMeasure.code, 'KG'))).at(0);
  const category = (await db.select().from(schema.categories).where(eq(schema.categories.name, 'E2E Pantry'))).at(0);
  const itemType = (await db.select().from(schema.itemTypes).limit(1)).at(0);
  const branch = (await db.select().from(schema.branches).limit(1)).at(0);
  if (kilogram === undefined || category === undefined || itemType === undefined || branch === undefined) throw new Error('e2e seed: the units, category or branch are missing');
  const { emptyUnitDraft } = await import('@/lib/unit-rules');
  const crate = await container.unitWriter.create({ ...emptyUnitDraft(), code: 'E2ECRATE', name: 'E2E crate', kind: 'packaging', decimals: '0' });
  const fish = `prod_${randomUUID()}`;
  await db.insert(schema.products).values({
    id: fish,
    sku: 'E2E-FISH-SHOP',
    stockCode: 'E2ES-FISH-SHOP',
    name: 'Fish kg Shop',
    slug: `e2e-${randomUUID()}`,
    itemTypeId: itemType.id,
    categoryId: category.id,
    categoryName: 'E2E Pantry',
    baseUnitId: kilogram.id,
    price: '300',
    costPrice: '120',
    taxRate: '0',
    isTaxInclusive: true,
    stockQuantity: 25.5,
    specifications: [
      { key: 'Origin', value: 'Lake Victoria' },
      { key: 'Grade', value: 'A' },
    ],
  });
  await db.insert(schema.productUnits).values({ productId: fish, unitId: crate.id, qtyPerBase: '20' });
  for (const label of ['Desktop', 'Phone']) {
    const id = `e2e_crate_${label.toLowerCase()}`;
    const number = `E2E-CR-${label.toUpperCase()}`;
    await db.execute(sql`INSERT INTO orders (currency, id, order_number, user_id, branch_id, customer_name, customer_email, customer_phone, shipping_address, subtotal, tax, shipping_fee, total_amount, payment_method, payment_status, trade_customer_id)
      VALUES ('KES', ${id}, ${number}, 'u', ${branch.id}::uuid, ${`Crate buyer ${label}`}, 'crate@e2e.test', '0700000000', '{"street":"s","city":"c","countyOrState":"x","country":"k"}'::jsonb, 18000, 0, 0, 18000, 'mpesa_daraja', 'paid', ${await testCustomerId(db)}::uuid)`);
    await db.insert(schema.orderItems).values({
      orderId: id,
      productId: fish,
      productName: 'Fish kg Shop',
      sku: 'E2E-FISH-SHOP',
      quantity: 60,
      unitPrice: '300.00',
      totalPrice: '18000.00',
      imageUrl: '',
      unitCost: '120.0000',
      unitId: crate.id,
      unitCode: 'E2ECRATE',
      enteredQuantity: 3,
      qtyPerUnit: '20.0000000000',
      enteredUnitPrice: '6000.0000',
    });
    await db.insert(schema.inventoryMovements).values({ id: `mv_${randomUUID()}`, productId: fish, productName: 'Fish kg Shop', changeAmount: 0, previousStock: 25.5, newStock: 25.5, changeType: 'order_fulfillment', referenceId: id });
    // The customer's account shows this invoice, so its PDF can be downloaded and printed from there.
    const company = await container.companySettings.ensureSeeded();
    const [buyer] = await db.insert(schema.customers).values({ companyId: company.id, number: `E2E-INV-${label.toUpperCase()}`, name: `Invoiced buyer ${label}`, phone: label === 'Desktop' ? '0744100001' : '0744100002', accountType: 'cash', creditLimit: '0' }).returning();
    if (buyer === undefined) throw new Error('e2e seed: the invoiced customer was not created');
    // Posted the way the app posts an invoice, so the entry carries its opening detailed entry: the nightly integrity check compares them.
    await container.finance.customerLedger.addEntry(db, { companyId: company.id, customerId: buyer.id, orderId: id, documentType: 'invoice', documentNo: number, description: 'Cash invoice', amountCents: 1_800_000, postingDate: '2026-10-01', currency: 'KES' });
    await db.insert(schema.invoiceDocuments).values({ orderId: id, orderNumber: number, invoiceNumber: `E2E-TI-${label.toUpperCase()}`, documentType: 'tax_invoice', customerEmail: 'crate@e2e.test', customerName: `Crate buyer ${label}`, currency: 'KES', subtotal: '18000', tax: '0', shippingFee: '0', totalAmount: '18000', pdfStorageKey: 'x.pdf', emailStatus: 'not_sent', meta: {} });
  }
}

/**
 * A cash drawer for each browser project with 700 in it, for the cash count screen. The two projects share one database, so each
 * counts its own drawer. Safe to run again.
 */
async function seedCashDrawers(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const fin = container.finance;
  const company = await container.companySettings.ensureSeeded();
  const user = (await db.select().from(schema.users).limit(1)).at(0);
  if (user === undefined) throw new Error('e2e seed: the admin was not created');
  const ctx = { companyId: company.id, actor: { type: 'user' as const, id: user.id }, origin: { surface: 'e2e', action: 'seed' } };
  const accounts = await fin.setup.listAccounts(company.id);
  const gl = accounts.find((a) => a.no === '1120');
  const manual = (await fin.paymentMethods.providerChoices(company.id)).find((p) => p.isSystem);
  const alice = (await db.select().from(schema.customers).where(eq(schema.customers.number, 'E2E001'))).at(0);
  if (gl === undefined || manual === undefined || alice === undefined) throw new Error('e2e seed: finance or the customer is missing');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
  for (const label of ['DESKTOP', 'PHONE']) {
    const code = `E2EDRAWER-${label}`;
    if ((await db.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.code, code)).limit(1)).length > 0) continue;
    const account = await fin.bankAccounts.create(ctx, { code, name: `E2E drawer ${label.toLowerCase()}`, kind: 'cash', currency: 'KES' });
    const method = await fin.paymentMethods.create(ctx, { code: `E2ETILL-${label}`, name: `E2E till ${label.toLowerCase()}`, kind: 'cash', balancingBankAccountId: account.id, providerId: manual.id, glAccountId: gl.id, usableFor: ['customer_receipt'], refundDestination: 'none' });
    const receipt = await fin.receipts.create(ctx, { customerId: alice.id, paymentMethodId: method.id, amount: '700.00', paymentDate: today, externalReference: `E2E-DRAWER-${label}` });
    await fin.receipts.post(ctx, receipt.id, { allocate: 'none' });
  }
}

/**
 * A bank account connected to a Jenga provider that points at a stand-in for the bank on this machine, so the "Pull from the bank"
 * screen can be tried end to end. The provider holds a throwaway key, so it can sign. Safe to run again.
 */
async function seedStatementPull(): Promise<void> {
  const { generateKeyPairSync } = await import('node:crypto');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const fin = container.finance;
  const company = await container.companySettings.ensureSeeded();
  const user = (await db.select().from(schema.users).limit(1)).at(0);
  if (user === undefined) throw new Error('e2e seed: the admin was not created');
  if ((await db.select({ id: schema.bankAccounts.id }).from(schema.bankAccounts).where(eq(schema.bankAccounts.code, 'E2EJENGA')).limit(1)).length > 0) return;
  const ctx = { companyId: company.id, actor: { type: 'user' as const, id: user.id }, origin: { surface: 'e2e', action: 'seed' } };
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  // (a seed that stopped half way leaves the provider behind: it is reused, not made twice)
  const existing = (await db.select({ id: schema.paymentProviderConfigs.id }).from(schema.paymentProviderConfigs).where(eq(schema.paymentProviderConfigs.displayName, 'Jenga e2e')).limit(1)).at(0);
  const id = existing?.id ?? (await fin.paymentProviders.create(ctx, { providerCode: 'jenga_hq', displayName: 'Jenga e2e' })).id;
  await fin.paymentProviders.setCredentials(ctx, id, { merchantCode: 'e2e', consumerSecret: 'e2e', apiKey: 'e2e', privateKeyPem: key });
  // The app insists on https addresses; the test's stand-in for the bank is on this machine, so its address is set directly.
  await db.update(schema.paymentProviderConfigs).set({ isEnabled: true, apiBaseUrl: `http://127.0.0.1:${String(FAKE_BANK_PORT)}` }).where(eq(schema.paymentProviderConfigs.id, id));
  await fin.bankAccounts.create(ctx, { code: 'E2EJENGA', name: 'E2E Jenga account', kind: 'bank', currency: 'KES', providerConfigId: id, details: { bankName: 'Equity', accountNumber: '0099887766' } });
}

/**
 * For each browser project, an approved refund of money a customer paid through M-Pesa (a payment Safaricom confirmed, kept as an
 * unapplied receipt), on an M-Pesa connection that may reverse payments: the refund can be paid by reversing that payment. Safe to run again.
 */
async function seedReversal(): Promise<void> {
  const { generateKeyPairSync } = await import('node:crypto');
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const container = getContainer();
  const fin = container.finance;
  const company = await container.companySettings.ensureSeeded();
  const user = (await db.select().from(schema.users).limit(1)).at(0);
  if (user === undefined) throw new Error('e2e seed: the admin was not created');
  if ((await db.select({ id: schema.paymentProviderConfigs.id }).from(schema.paymentProviderConfigs).where(eq(schema.paymentProviderConfigs.displayName, 'E2E Reversal Daraja')).limit(1)).length > 0) return;
  const ctx = { companyId: company.id, actor: { type: 'user' as const, id: user.id }, origin: { surface: 'e2e', action: 'seed' } };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
  const gl = (await fin.setup.listAccounts(company.id)).find((a) => a.no === '1125');
  if (gl === undefined) throw new Error('e2e seed: the mobile-money account is missing');
  const certificate = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const { id: providerId } = await fin.paymentProviders.create(ctx, { providerCode: 'mpesa_daraja', displayName: 'E2E Reversal Daraja' });
  await fin.paymentProviders.setCredentials(ctx, providerId, { consumerKey: 'e2e', consumerSecret: 'e2e', shortcode: '174379', passkey: 'e2e', initiatorName: 'e2eapi', initiatorPassword: 'E2eInit#1', certificate });
  await db.update(schema.paymentProviderConfigs).set({ isEnabled: true }).where(eq(schema.paymentProviderConfigs.id, providerId));
  await fin.paymentProviders.updateSettings(ctx, providerId, { operations: { reversal: { enabled: true } } });
  const account = await fin.bankAccounts.create(ctx, { code: 'E2EMPESA', name: 'E2E M-Pesa paybill', kind: 'mobile_money', currency: 'KES', details: { paybill: '174379' } });
  const method = await fin.paymentMethods.create(ctx, { code: 'E2EMPESAM', name: 'E2E M-Pesa paybill', kind: 'mobile_money', balancingBankAccountId: account.id, providerId, glAccountId: gl.id, usableFor: ['customer_receipt', 'customer_refund'], refundDestination: 'automatic', channelKind: 'paybill', channelNumber: '174379', requiresReference: false });
  await fin.creditPolicy.save(ctx, { groupCode: null, walletEnabled: true, allowDeposits: true, overpaymentDefault: 'ask', autoApply: 'never', creditNoteExcess: 'ask', refundsEnabled: true, walletCashOut: true, maxBalance: null, label: 'Wallet' });
  for (const label of ['Desktop', 'Phone']) {
    // Ten letters and numbers, as an M-Pesa code is: a typed code is only taken once the payment it names has come in.
    const code = `E2ERV${label.toUpperCase().slice(0, 1)}${String(Date.now()).slice(-4)}`;
    const [customer] = await db.insert(schema.customers).values({ companyId: company.id, number: `E2E-RV-${label.toUpperCase()}`, name: `Reversal ${label}`, phone: label === 'Desktop' ? '0733100001' : '0733100002', accountType: 'cash', creditLimit: '0' }).returning();
    await db.insert(schema.providerTransactions).values({ currency: 'KES', companyId: company.id, providerId, methodId: method.id, kind: 'c2b', platformReference: code, amount: '250.0000', shortcode: '174379', state: 'verified', payerName: customer.name, occurredAt: new Date(), verifiedBy: 'e2e' });
    const receipt = await fin.receipts.create(ctx, { customerId: customer.id, paymentMethodId: method.id, amount: '250.00', paymentDate: today, externalReference: code });
    await fin.receipts.post(ctx, receipt.id, { allocate: 'none' });
    const refund = await fin.refunds.create(ctx, { customerId: customer.id, sourceKind: 'receipt_unapplied', sourceId: receipt.id, amount: '250.00', paymentMethodId: method.id, payoutDetails: { phone: customer.phone ?? '' }, reasonCode: 'CUSTOMER_REQUEST' });
    await fin.refunds.submit(ctx, refund.id);
  }
}

/**
 * Vendors for the vendor screens: three the staff added (two active, one waiting for the vendor's own profile), and for each browser
 * project a vendor business with a verified portal login to sign in as. Safe to run again.
 */
async function seedVendors(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  const { getContainer } = await import('@/server/di/container');
  const { UserRepository } = await import('@/server/domains/auth/user-repository');
  const { emptyVendorCreation } = await import('@/lib/vendor-forms');
  const { E2E_VENDOR_PASSWORD, e2eVendorEmail } = await import('./constants');
  const container = getContainer();
  const company = await container.companySettings.ensureSeeded();
  if ((await db.select({ id: schema.vendors.id }).from(schema.vendors).where(eq(schema.vendors.legalName, 'E2E Vendor Alpha')).limit(1)).length > 0) return;
  const user = (await db.select().from(schema.users).limit(1)).at(0);
  if (user === undefined) throw new Error('e2e seed: the admin was not created');
  const ctx = { companyId: company.id, actor: { type: 'user' as const, id: user.id }, origin: { surface: 'e2e', action: 'seed' } };
  const staffAdded: [string, boolean][] = [['E2E Vendor Alpha', true], ['E2E Vendor Bravo', true], ['E2E Vendor Waiting', false]];
  for (const [index, [legalName, active]] of staffAdded.entries()) {
    await container.vendors.createByStaff(ctx, { ...emptyVendorCreation(), legalName, email: `vendor${String(index)}@example.test`, taxId: `E2EPIN${String(index)}` }, active);
  }
  const users = new UserRepository();
  for (const label of ['Desktop', 'Phone']) {
    const email = e2eVendorEmail(label.toLowerCase());
    const login = await users.create({ email, password: E2E_VENDOR_PASSWORD, name: `Portal ${label}`, role: 'vendor', emailVerified: true });
    await container.vendors.registerBusiness({ companyId: company.id, userId: login.id, legalName: `Portal Vendor ${label}`, email, phone: null });
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);

/** The company's usual tax, so an order line has one to start from. Safe to run again. */
async function seedPurchaseTax(): Promise<void> {
  const { drizzleDb: db } = await import('@/server/db/drizzle/client');
  const schema = await import('@/server/db/drizzle/schema');
  await db.insert(schema.taxCategories).values({ id: 'e2e-vat-16', name: 'VAT', code: 'E2E-VAT-16', rate: '16', type: 'vat', isDefault: true }).onConflictDoNothing();
}
