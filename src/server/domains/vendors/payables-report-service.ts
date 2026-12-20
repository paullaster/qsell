import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { DrizzleDb } from '@/server/db/drizzle/client';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { glAccounts, glAccountBalances, payablesChecks, procurementCategories, purchaseInvoices, purchaseOrders, supplierInvoices, vendorAdvancePayments, vendorLedgerEntries, vendorPostingGroups, vendors, vendorPaymentVouchers, vendorSettings } from '@/server/db/drizzle/schema';
import type { VendorLedgerService } from '@/server/domains/finance/payables/vendor-ledger-service';
import { has } from '@/lib/values';
import type { PayablesFxService } from './payables-fx-service';
import { AGE_BUCKETS, toCents, type AgeBucket } from '@/lib/vendor-payment';
import { AGEING_LABELS, ageingIndex, daysLate, statementFigures, type LedgerRow, type SupplierStatement } from '@/lib/vendor-statement';

/**
 * What we owe, from the vendor ledger (design doc §12.8): payables ageing by due date, and a vendor's statement. The ledger is the
 * only source, so these figures agree with what was booked and paid. Amounts are cents in the base currency; other currencies
 * are not booked yet.
 */
export class PayablesReportService {
  constructor(
    private readonly db: DrizzleDb,
    private readonly ledger: VendorLedgerService,
    private readonly fx: PayablesFxService,
  ) {}

  /**
   * What is owed by how late it is. `basis` says what "late" counts from: the due date (the default; the invoice date when none was
   * given) or the invoice date. `groupBy` says what a line is: a vendor (the default), the category of the order it was bought on, or
   * the vendor posting group. Payments and credits that are not tied to an order fall under "No category".
   */
  async ageing(companyId: string, asOf: string, opts: { basis?: 'due' | 'invoice'; groupBy?: 'vendor' | 'category' | 'posting_group' } = {}) {
    const basis = opts.basis ?? 'due';
    const groupBy = opts.groupBy ?? 'vendor';
    const from = basis === 'invoice' ? sql`COALESCE(${vendorLedgerEntries.documentDate}, ${vendorLedgerEntries.postingDate})` : sql`COALESCE(${vendorLedgerEntries.dueDate}, ${vendorLedgerEntries.postingDate})`;
    const days = sql`(${asOf}::date - ${from})`;
    const amount = (cond: ReturnType<typeof sql>) => sql<string>`COALESCE(SUM(CASE WHEN ${vendorLedgerEntries.documentType} = 'invoice' AND ${vendorLedgerEntries.remainingAmount} > 0 AND ${cond} THEN ${vendorLedgerEntries.remainingAmount} ELSE 0 END), 0)::text`;
    const keys = {
      category: sql<string>`COALESCE(${procurementCategories.id}::text, 'none')`,
      posting_group: sql<string>`COALESCE(${vendorPostingGroups.id}::text, 'none')`,
      vendor: sql<string>`${vendors.id}::text`,
    };
    const labels = {
      category: sql<string>`COALESCE(${procurementCategories.name}, 'No category')`,
      posting_group: sql<string>`COALESCE(${vendorPostingGroups.name}, 'No posting group')`,
      vendor: sql<string>`${vendors.legalName}`,
    };
    const key = keys[groupBy];
    const label = labels[groupBy];
    const rows = await this.db
      .select({
        key,
        name: label,
        number: sql<string | null>`MIN(${vendors.number})`,
        currency: vendorLedgerEntries.currency,
        not_due: amount(sql`${days} <= 0`),
        d1_30: amount(sql`${days} BETWEEN 1 AND 30`),
        d31_60: amount(sql`${days} BETWEEN 31 AND 60`),
        d61_90: amount(sql`${days} BETWEEN 61 AND 90`),
        d90_plus: amount(sql`${days} > 90`),
        unapplied: sql<string>`COALESCE(SUM(CASE WHEN ${vendorLedgerEntries.remainingAmount} < 0 THEN ${vendorLedgerEntries.remainingAmount} ELSE 0 END), 0)::text`,
      })
      .from(vendorLedgerEntries)
      .innerJoin(vendors, eq(vendors.id, vendorLedgerEntries.vendorId))
      .leftJoin(vendorPostingGroups, eq(vendorPostingGroups.id, vendors.postingGroupId))
      .leftJoin(purchaseInvoices, eq(purchaseInvoices.ledgerEntryId, vendorLedgerEntries.id))
      .leftJoin(supplierInvoices, eq(supplierInvoices.id, purchaseInvoices.supplierInvoiceId))
      .leftJoin(purchaseOrders, eq(purchaseOrders.id, supplierInvoices.poId))
      .leftJoin(procurementCategories, eq(procurementCategories.id, purchaseOrders.categoryId))
      .where(and(eq(vendorLedgerEntries.companyId, companyId), sql`${vendorLedgerEntries.remainingAmount} <> 0`))
      .groupBy(key, label, vendorLedgerEntries.currency)
      .orderBy(asc(label));
    const lines = rows.map((r) => {
      const buckets = Object.fromEntries(AGE_BUCKETS.map((b) => [b.key, toCents(r[b.key])])) as Record<AgeBucket, number>;
      const owed = Object.values(buckets).reduce((s, c) => s + c, 0);
      const unapplied = toCents(r.unapplied);
      return { vendorId: r.key, name: r.name, number: groupBy === 'vendor' ? r.number : null, currency: r.currency, buckets, owedCents: owed, unappliedCents: unapplied, netCents: owed + unapplied };
    });
    const totals = Object.fromEntries(AGE_BUCKETS.map((b) => [b.key, lines.reduce((s, l) => s + l.buckets[b.key], 0)])) as Record<AgeBucket, number>;
    return { asOf, basis, groupBy, lines, totals, owedCents: lines.reduce((s, l) => s + l.owedCents, 0), unappliedCents: lines.reduce((s, l) => s + l.unappliedCents, 0) };
  }

  /**
   * Advance payments that have not been used up: approved and waiting to be paid, or paid and not yet set against an invoice, oldest
   * first, with how many days each has been waiting. This is money out of the door (or about to leave) that still has no invoice.
   */
  async advancesOutstanding(companyId: string, asOf: string, limit = 500) {
    const rows = await this.db
      .select({ id: vendorAdvancePayments.id, vendorId: vendors.id, vendor: vendors.legalName, poNumber: purchaseOrders.number, status: vendorAdvancePayments.status, amount: vendorAdvancePayments.amount, currency: vendorAdvancePayments.currency, approvedAt: vendorAdvancePayments.approvedAt, paidAt: vendorAdvancePayments.paidAt })
      .from(vendorAdvancePayments)
      .innerJoin(vendors, eq(vendors.id, vendorAdvancePayments.vendorId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, vendorAdvancePayments.poId))
      .where(and(eq(vendorAdvancePayments.companyId, companyId), inArray(vendorAdvancePayments.status, ['approved', 'paid'])))
      .orderBy(asc(sql`COALESCE(${vendorAdvancePayments.paidAt}, ${vendorAdvancePayments.approvedAt})`))
      .limit(Math.min(Math.max(limit, 1), 1000));
    const day = 86_400_000;
    const asOfMs = Date.parse(`${asOf}T00:00:00Z`);
    const lines = rows.map((r) => {
      const since = r.paidAt ?? r.approvedAt;
      return { id: r.id, vendorId: r.vendorId, vendor: r.vendor, poNumber: r.poNumber, status: r.status as 'approved' | 'paid', amountCents: toCents(r.amount), currency: r.currency, since: since === null ? null : businessDate(since), days: since === null ? 0 : Math.max(0, Math.round((asOfMs - Date.parse(`${businessDate(since)}T00:00:00Z`)) / day)) };
    });
    const total = (status: 'approved' | 'paid') => lines.filter((l) => l.status === status).reduce((n, l) => n + l.amountCents, 0);
    return { asOf, lines, paidNotAppliedCents: total('paid'), approvedNotPaidCents: total('approved') };
  }

  /**
   * The statement of account with one supplier for a period and a currency: balance brought forward, every posted document in the period
   * oldest first with the balance after it, the closing balance owed, and the open invoices aged as at the statement date. Everything
   * comes from the posted vendor ledger, so it agrees with what was booked and paid. `truncated` says the period had more lines than
   * `limit`, in which case nothing is returned for the lines and the caller must ask for a shorter period.
   */
  async supplierStatement(companyId: string, vendorId: string, opts: { from?: string; to?: string; currency?: string; asOf: string }, limit = 5000): Promise<{ statement: SupplierStatement; currencies: string[]; truncated: boolean; count: number } | null> {
    const [v] = await this.db
      .select({ name: vendors.legalName, trading: vendors.tradingName, number: vendors.number, taxId: vendors.taxId, email: vendors.email, phone: vendors.phone, terms: vendors.paymentTermDays, currency: vendors.currency, country: vendors.country, street: vendors.physicalStreet, town: vendors.physicalTown, townOther: vendors.physicalTownOther, city: vendors.physicalCity, cityOther: vendors.physicalCityOther, county: vendors.physicalCounty, countyOther: vendors.physicalCountyOther, postal: vendors.physicalPostalCode, postalOther: vendors.physicalPostalCodeOther })
      .from(vendors)
      .where(and(eq(vendors.companyId, companyId), eq(vendors.id, vendorId)));
    if (v === undefined) return null;
    const used = await this.db
      .select({ currency: vendorLedgerEntries.currency, n: sql<number>`count(*)::int` })
      .from(vendorLedgerEntries)
      .where(and(eq(vendorLedgerEntries.companyId, companyId), eq(vendorLedgerEntries.vendorId, vendorId)))
      .groupBy(vendorLedgerEntries.currency)
      .orderBy(desc(sql`count(*)`));
    const currencies = used.map((u) => u.currency);
    const preferred = [opts.currency, v.currency].find((c): c is string => has(c) && currencies.includes(c));
    const currency = preferred ?? currencies[0] ?? '';
    const base = [eq(vendorLedgerEntries.companyId, companyId), eq(vendorLedgerEntries.vendorId, vendorId), eq(vendorLedgerEntries.currency, currency)];
    const inPeriod = [...base];
    if (has(opts.from)) inPeriod.push(gte(vendorLedgerEntries.postingDate, opts.from));
    if (has(opts.to)) inPeriod.push(lte(vendorLedgerEntries.postingDate, opts.to));
    const [count] = await this.db.select({ n: sql<number>`count(*)::int` }).from(vendorLedgerEntries).where(and(...inPeriod));
    const total = count?.n ?? 0;
    let openingCents = 0;
    if (has(opts.from)) {
      const [o] = await this.db.select({ sum: sql<string>`COALESCE(SUM(${vendorLedgerEntries.amount}), 0)::text` }).from(vendorLedgerEntries).where(and(...base, sql`${vendorLedgerEntries.postingDate} < ${opts.from}`));
      openingCents = toCents(o?.sum ?? '0');
    }
    const rows: LedgerRow[] =
      total > limit
        ? []
        : (await this.db.select().from(vendorLedgerEntries).where(and(...inPeriod)).orderBy(asc(vendorLedgerEntries.postingDate), asc(vendorLedgerEntries.createdAt), asc(vendorLedgerEntries.id))).map((e) => ({ id: e.id, date: e.postingDate, type: e.documentType, documentNo: e.documentNo, theirNumber: e.externalDocumentNo, description: e.description, dueDate: e.dueDate, amountCents: toCents(e.amount), remainingCents: toCents(e.remainingAmount) }));
    const figures = statementFigures(openingCents, rows);
    // Open invoices as at the statement date, in the buckets a credit controller reads.
    const open = await this.db
      .select({ remaining: vendorLedgerEntries.remainingAmount, due: vendorLedgerEntries.dueDate, doc: vendorLedgerEntries.documentDate, posted: vendorLedgerEntries.postingDate })
      .from(vendorLedgerEntries)
      .where(and(...base, eq(vendorLedgerEntries.documentType, 'invoice'), sql`${vendorLedgerEntries.remainingAmount} <> 0`));
    const buckets = AGEING_LABELS.map((label) => ({ label, cents: 0, count: 0 }));
    for (const e of open) {
      const b = buckets[ageingIndex(daysLate(e.due ?? e.doc ?? e.posted, opts.asOf))];
      if (b !== undefined) {
        b.cents += toCents(e.remaining);
        b.count += 1;
      }
    }
    const part = (listed: string | null, written: string | null): string => (has(listed) ? listed : (written ?? ''));
    const address = [v.street, part(v.town, v.townOther), part(v.city, v.cityOther), part(v.county, v.countyOther), part(v.postal, v.postalOther), v.country].filter((x): x is string => has(x));
    return {
      currencies,
      truncated: total > limit,
      count: total,
      statement: {
        vendorName: v.name,
        vendorNumber: v.number ?? '',
        vendorTaxId: v.taxId ?? '',
        vendorAddress: address,
        vendorContact: [v.email, v.phone].filter((x): x is string => has(x)).join(' · '),
        paymentTerms: `${String(v.terms)} days`,
        currency,
        statementDate: opts.asOf,
        from: opts.from ?? '',
        to: opts.to ?? '',
        ageing: buckets.map((b) => ({ label: b.label, amount: (b.cents / 100).toFixed(2), count: b.count })),
        ...figures,
      },
    };
  }

  /** A vendor's entries, newest first, with what is still open on each. */
  async statement(companyId: string, vendorId: string, range: { from?: string; to?: string } = {}, limit = 200) {
    const [v] = await this.db.select({ id: vendors.id, name: vendors.legalName, number: vendors.number }).from(vendors).where(and(eq(vendors.companyId, companyId), eq(vendors.id, vendorId)));
    if (v === undefined) return null;
    const conds = [eq(vendorLedgerEntries.companyId, companyId), eq(vendorLedgerEntries.vendorId, vendorId)];
    if (has(range.from)) conds.push(gte(vendorLedgerEntries.postingDate, range.from));
    if (has(range.to)) conds.push(lte(vendorLedgerEntries.postingDate, range.to));
    const entries = await this.db
      .select()
      .from(vendorLedgerEntries)
      .where(and(...conds))
      .orderBy(desc(vendorLedgerEntries.postingDate), desc(vendorLedgerEntries.createdAt))
      .limit(Math.min(Math.max(limit, 1), 500));
    const [open] = await this.db
      .select({ owed: sql<string>`COALESCE(SUM(${vendorLedgerEntries.remainingAmount}), 0)::text` })
      .from(vendorLedgerEntries)
      .where(and(eq(vendorLedgerEntries.companyId, companyId), eq(vendorLedgerEntries.vendorId, vendorId)));
    return {
      vendor: v,
      balance: open?.owed ?? '0',
      entries: entries.map((e) => ({ id: e.id, documentType: e.documentType, documentNo: e.documentNo, externalNo: e.externalDocumentNo, postingDate: e.postingDate, dueDate: e.dueDate, amount: e.amount, remaining: e.remainingAmount, currency: e.currency })),
    };
  }

  /**
   * The vendor ledger against the books (design doc §12.7): what the ledger says we owe against the general ledger's payables account,
   * and the advances paid against the prepayments account, per account the vendor groups post to. A difference is a defect and is
   * shown with the ledger entries whose open amount does not match their detailed entries.
   */
  async reconcile(companyId: string) {
    const owed = await this.db
      .select({
        accountId: vendorPostingGroups.payablesAccountId,
        total: sql<string>`COALESCE(SUM(CASE WHEN ${vendorLedgerEntries.documentType} <> 'advance' THEN ROUND(${vendorLedgerEntries.remainingAmount} * ${vendorLedgerEntries.rate}, 2) ELSE 0 END), 0)::text`,
      })
      .from(vendorLedgerEntries)
      .innerJoin(vendors, eq(vendors.id, vendorLedgerEntries.vendorId))
      .innerJoin(vendorPostingGroups, eq(vendorPostingGroups.id, vendors.postingGroupId))
      .where(eq(vendorLedgerEntries.companyId, companyId))
      .groupBy(vendorPostingGroups.payablesAccountId);
    // A paid advance is held in the account its purpose names: the supplier's prepayments for goods, the company's prepaid expenses for a service, its capital advances for an asset.
    const heldIn = sql<string | null>`CASE ${vendorAdvancePayments.purpose} WHEN 'service' THEN ${vendorSettings.prepaidExpenseAccountId} WHEN 'capital' THEN ${vendorSettings.capitalAdvanceAccountId} ELSE ${vendorPostingGroups.prepaymentsAccountId} END`;
    const advances = await this.db
      .select({
        accountId: heldIn,
        total: sql<string>`COALESCE(SUM(CASE WHEN ${vendorLedgerEntries.documentType} = 'advance' THEN ROUND(${vendorLedgerEntries.remainingAmount} * ${vendorLedgerEntries.rate}, 2) ELSE 0 END), 0)::text`,
      })
      .from(vendorLedgerEntries)
      .innerJoin(vendors, eq(vendors.id, vendorLedgerEntries.vendorId))
      .innerJoin(vendorPostingGroups, eq(vendorPostingGroups.id, vendors.postingGroupId))
      .leftJoin(vendorPaymentVouchers, eq(vendorPaymentVouchers.ledgerEntryId, vendorLedgerEntries.id))
      .leftJoin(vendorAdvancePayments, eq(vendorAdvancePayments.voucherId, vendorPaymentVouchers.id))
      .leftJoin(vendorSettings, eq(vendorSettings.companyId, vendorLedgerEntries.companyId))
      .where(eq(vendorLedgerEntries.companyId, companyId))
      .groupBy(heldIn);
    const wanted = [...owed.map((o) => o.accountId), ...advances.map((a) => a.accountId)].filter((x): x is string => x !== null);
    const accounts = wanted.length === 0 ? [] : await this.db.select({ id: glAccounts.id, no: glAccounts.no, name: glAccounts.name }).from(glAccounts).where(inArray(glAccounts.id, wanted));
    const balances = wanted.length === 0 ? [] : await this.db
      .select({ accountId: glAccountBalances.accountId, debit: sql<string>`COALESCE(SUM(${glAccountBalances.baseDebit}), 0)::text`, credit: sql<string>`COALESCE(SUM(${glAccountBalances.baseCredit}), 0)::text` })
      .from(glAccountBalances)
      .where(and(eq(glAccountBalances.companyId, companyId), inArray(glAccountBalances.accountId, wanted)))
      .groupBy(glAccountBalances.accountId);
    const bal = new Map(balances.map((b) => [b.accountId, b]));
    const rows: { accountId: string; accountNo: string; accountName: string; purpose: 'payables' | 'prepayments'; ledgerCents: number; glCents: number; diffCents: number }[] = [];
    const add = (accountId: string | null, purpose: 'payables' | 'prepayments', ledgerCents: number): void => {
      if (accountId === null) return;
      const a = accounts.find((x) => x.id === accountId);
      const b = bal.get(accountId);
      // Payables are a credit balance (we owe); prepayments are a debit balance (we paid ahead).
      const glCents = b === undefined ? 0 : toCents(purpose === 'payables' ? (Number(b.credit) - Number(b.debit)).toFixed(2) : (Number(b.debit) - Number(b.credit)).toFixed(2));
      const existing = rows.find((r) => r.accountId === accountId && r.purpose === purpose);
      if (existing !== undefined) {
        existing.ledgerCents += ledgerCents;
        existing.diffCents = existing.glCents - existing.ledgerCents;
        return;
      }
      rows.push({ accountId, accountNo: a?.no ?? '', accountName: a?.name ?? '', purpose, ledgerCents, glCents, diffCents: glCents - ledgerCents });
    };
    for (const o of owed) add(o.accountId, 'payables', toCents(Number(o.total).toFixed(2)));
    // A revaluation that is still standing has moved the books' payables off the rates the ledger carries; it is part of what the books say.
    const standing = await this.fx.standingByGroup(companyId);
    if (standing.size > 0) {
      const groups = await this.db.select({ id: vendorPostingGroups.id, accountId: vendorPostingGroups.payablesAccountId }).from(vendorPostingGroups).where(inArray(vendorPostingGroups.id, [...standing.keys()].filter((k) => k !== '')));
      for (const g of groups) add(g.accountId, 'payables', standing.get(g.id) ?? 0);
    }
    for (const a of advances) add(a.accountId, 'prepayments', -toCents(Number(a.total).toFixed(2)));
    const drift = await this.ledger.drift(companyId);
    const differences = rows.filter((r) => r.diffCents !== 0).length + drift.length;
    return { rows, drift, differences, ok: differences === 0 };
  }

  /** Runs the comparison and keeps the result: the nightly job and the "check now" button both come here. */
  async runCheck(companyId: string, ranBy: string) {
    const r = await this.reconcile(companyId);
    const [row] = await this.db.insert(payablesChecks).values({ companyId, ranBy, ok: r.ok, differences: r.differences, rows: r.rows, drift: r.drift }).returning();
    return { id: row?.id ?? '', ranAt: row?.ranAt.toISOString() ?? '', ranBy, ...r };
  }

  async lastCheck(companyId: string) {
    const [row] = await this.db.select().from(payablesChecks).where(eq(payablesChecks.companyId, companyId)).orderBy(desc(payablesChecks.ranAt)).limit(1);
    return row === undefined ? null : { id: row.id, ranAt: row.ranAt.toISOString(), ranBy: row.ranBy, ok: row.ok, differences: row.differences, rows: row.rows, drift: row.drift };
  }
}
