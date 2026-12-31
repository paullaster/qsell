import { isOfferedIn, notOfferedRefusal } from '@/lib/offered-in';
import { packageOnlyRefusal } from '@/lib/package-only';
import { addressing, readSources, type RouteSource } from '@/server/domains/email-routing/email-routes';
import { composeEmail } from '@/server/domains/email-templates/compose';
import { has, required } from '@/lib/values';
import { basketQuantityProblems } from '@/lib/quantity-limits';
import { effectiveStandardPrice } from '@/lib/standard-price';
import { priceItemFor } from '@/server/domains/pricing/service';
import { repairsFor } from './unit-repair';
import { and, desc, eq, ilike, inArray, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { businessDate, businessTimeZone } from '@/server/kernel/numbering/business-date';
import { withAfterCommit } from '@/server/kernel/after-commit';
import { getContainer } from '@/server/di/container';
import { drizzleDb } from '@/server/db/drizzle/client';
import {
  currencies,
  customers,
  invoiceDocuments,
  proformaInvoices,
  salesQuoteEvents,
  salesQuoteLines,
  salesQuotes,
  orders,
  salesQuoteSettings,
  salesQuoteTemplateEvents,
  salesQuoteTemplateLines,
  salesQuoteTemplateSections,
  salesQuoteTemplates,
  salesQuoteSections,
  salesSectionTemplateEvents,
  salesSectionTemplates,
  users,
  type SalesQuoteTemplateRow,
  type SalesQuoteRow,
} from '@/server/db/drizzle/schema';
import { CatalogService } from '@/server/domains/catalog/service';
import { OrderWriteService } from '@/server/domains/orders/write-service';
import type { CompanyProfile } from '@/server/ports/communications';
import { broadcastRealtime } from '@/server/realtime';
import type { PaymentProvider } from '@/types/index';
import type { GuardTrace, PriceTrace } from '@/server/domains/pricing/domain/types';
import type { GuardLine } from '@/server/domains/pricing/guard-service';
import type { PricedItem, RuleApplication } from '@/server/domains/pricing/discount-service';
import { kitCost, kitTax } from '@/server/domains/pricing/kit-service';
import type { StoredPick } from '@/server/domains/pricing/domain/package-shop';
import type { PreparedPackage } from '@/server/domains/pricing/package-order-service';
import { PAYMENT_METHOD_LABELS } from '@/lib/payment-method-labels';
import { encodeCursor, escapeLike } from '@/server/domains/lookups/request';
import { CLOSED_QUOTE_STATUSES, isQuoteExpired } from './expiry';
import { proformaStateOf, type ProformaState } from '@/lib/proforma';
import type { QuoteListRequest } from './quote-list';
import type { TemplateListRequest } from './template-list';
import { mergeLinesForOrder } from './order-lines';
import { conversionKey, type QuoteTarget } from '@/lib/quote-conversion';
import { sharedStateOf, type SharedQuoteState } from '@/lib/shared-quote';
import { checkAcceptance, DEFAULT_ACCEPTANCE, readAcceptance, type AcceptanceOutcome, type AcceptanceSettings } from '@/lib/quote-acceptance';
import { quotePdfItems } from './pdf-items';
import type { PrintOptions } from '@/lib/print-profiles';
import { templateDraftFromQuote, type TemplateDraft } from './template-from-quote';
import type { PriceResult } from '@/server/domains/pricing/domain/types';

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** The explanation kept for a price someone typed, so it can carry what the checks found. */
function handTypedTrace(
  line: { productId: string; quantity: string; unitPrice: string; lineAmount: string },
  currency: string,
): PriceTrace {
  const unit = Number(line.unitPrice);
  return {
    engineVersion: 1,
    at: new Date().toISOString(),
    inputs: { productId: line.productId, quantity: Number(line.quantity), currency },
    candidates: [],
    steps: [`The price ${unit.toFixed(2)} was typed in by hand, not taken from a price list.`],
    source: 'none',
    unitPrice: unit,
    lineTotal: Number(line.lineAmount),
  };
}

/** What the checks recorded on a quote's lines when it was last saved, as facts for approvals. */
export function guardFactsOf(lines: Array<{ priceTrace: PriceTrace | null }>) {
  const g = lines.map((l) => l.priceTrace?.guard).filter((x): x is GuardTrace => x != null);
  return {
    belowPriceFloor: g.some((x) => x.belowFloor),
    floorShortfallPercent: Math.max(0, ...g.map((x) => x.shortfallPercent)),
    overridePercent: Math.max(0, ...g.map((x) => x.overridePercent)),
    overrideOverLimit: g.some((x) => x.overOverrideLimit),
  };
}
const num = (value: string | number | null | undefined) => Number(value ?? 0);
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export type QuoteStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'sent'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'converted'
  | 'cancelled';

/** Who a document without a customer is converted for: a card chosen by its id, or a new one made from what is typed on it; with neither, the walk-in customer. */
export interface QuoteBuyer {
  customerId?: string | null;
  fromDetails?: boolean;
}

export interface QuoteInput {
  customerId?: string | null;
  customerName: string;
  customerEmail?: string | null;
  customerPhone?: string | null;
  billingAddress?: Record<string, string>;
  deliveryAddress?: Record<string, string>;
  currency: string;
  paymentMethod: PaymentProvider;
  paymentTerms?: string | null;
  templateId?: string | null;
  /** The template's name, for display only; the server reads the real one from `templateId`. */
  templateName?: string | null;
  showBillingAddress?: boolean;
  paymentDetails?: string | null;
  termsAndConditions?: string | null;
  validUntil?: string | null;
  customerReference?: string | null;
  /** The date it is needed (`YYYY-MM-DD`); packages with ordering rules are checked against it when the quote becomes an order. */
  neededOn?: string | null;
  /** The business emails this quote shows, as a list of email-routing sources; null or none means the company's default for its kind of quote. */
  contactEmails?: RouteSource[] | null;
  /** Where the quote comes from; kept when it is first made and never changed by an edit. A shopper's request is `shop`. */
  source?: 'staff' | 'shop';
  publicNotes?: string | null;
  internalNotes?: string | null;
  discountPercent: number;
  /** Coupon codes the customer gave; each can unlock a discount rule. */
  couponCodes?: string[];
  shippingFee: number;
  sections: {
    id: string;
    title: string;
    description?: string | null;
    showLines?: boolean;
    /** Came from the quote's template; switching template replaces it. */
    fromTemplate?: boolean;
    /** The section template this section was made from, if any. */
    sectionTemplateId?: string | null;
    /** The section template's name, for display only. */
    sectionTemplateName?: string | null;
  }[];
  lines: {
    sectionId?: string | null;
    productId: string;
    quantity: number;
    unitPrice?: number;
    /** Came from the quote's template; switching template replaces it. */
    fromTemplate?: boolean;
    /** Came from the section template of the section it sits in. */
    fromSectionTemplate?: boolean;
    /**
     * How the unit price is decided. `catalog`: priced from the price lists now. `manual`: the
     * typed `unitPrice`. `kept`: the price already saved on this quote, with its explanation.
     * Without it, a typed `unitPrice` is manual and no price at all is catalog.
     */
    priceMode?: 'catalog' | 'manual' | 'kept';
    /**
     * The unit `quantity` and `unitPrice` are in: one of the product's own units. Left out (or the base unit),
     * they are in the product's base unit. The server turns them into base units when it works the line out.
     */
    unitId?: string | null;
    /** The unit's code, for display only; the server reads the real one from `unitId`. */
    unitCode?: string | null;
    discountPercent: number;
    /** A free gift the quote added. Gifts are worked out again on every save, so these are dropped. */
    isGift?: boolean;
    /** A configurable package: the choices made (by slot name and part); `quantity` is the servings. The price is always worked out from the package. */
    package?: { picks: StoredPick[]; /** What the customer asked for on the serving ("no pepper"), where the package allows it. */ note?: string; /** What the line read like when it was chosen (for the screen only; the server works its own out). */ summary?: string };
  }[];
}

/** A quote as a search shows it. */
export interface QuoteSearchHit {
  id: string;
  quoteNumber: string;
  customerName: string;
  customerEmail: string | null;
  status: string;
  currency: string;
  totalAmount: number;
  validUntil: string | null;
  /** Past its valid-until date and still open. */
  expired: boolean;
}

/** A quote as the list shows it, with whether it is past its valid-until date while still open. */
export interface QuoteListRow extends SalesQuoteRow {
  expired: boolean;
  /** Who made the quote, and who emailed it to the customer; null when nobody did or the account is gone. */
  createdByName: string | null;
  sentByName: string | null;
}

export interface QuoteListPage {
  rows: QuoteListRow[];
  /** Ask for the next page with this; null when there are no more. */
  nextCursor: string | null;
}

export interface SalesQuote extends SalesQuoteRow {
  /** Past its valid-until date while still open. */
  expired: boolean;
  /** The number of the order this quote became, once it has. */
  convertedOrderNumber?: string | null;
  /** What it became, in words: Sales order, Sales invoice, Credit sale or Cash sale. */
  convertedAs?: string | null;
  /** The number on the customer's own card, when the quote is for a customer on file. */
  customerNumber?: string | null;
  createdByName: string | null;
  sentByName: string | null;
  /** The proforma invoice made from this quote, if any, and where it stands. */
  proforma: { id: string; proformaNumber: string; state: ProformaState; emailedAt: Date | null } | null;
  lines: (typeof salesQuoteLines.$inferSelect)[];
  sections: (typeof salesQuoteSections.$inferSelect)[];
  events: (typeof salesQuoteEvents.$inferSelect)[];
}

export interface QuoteTemplateInput {
  /** The default customer's name, for display only; the server reads it from `customerId`. */
  customerName?: string | null;
  name: string;
  category?: string | null;
  description?: string | null;
  customerId?: string | null;
  currency: string;
  paymentMethod: PaymentProvider;
  paymentTerms?: string | null;
  paymentDetails?: string | null;
  termsAndConditions?: string | null;
  showBillingAddress: boolean;
  validityDays: number;
  quoteDiscountPercent: number;
  shippingFee: number;
  billingAddress?: Record<string, string>;
  deliveryAddress?: Record<string, string>;
  publicNotes?: string | null;
  internalNotes?: string | null;
  tags: string[];
  isDefault: boolean;
  sections: { id: string; title: string; description?: string | null; showLines?: boolean }[];
  lines: {
    sectionId?: string | null;
    productId: string;
    quantity: number;
    priceMode: 'catalog' | 'fixed';
    unitPrice?: number | null;
    discountPercent: number;
  }[];
}

/** A template as the management list shows it. */
export interface TemplateListRow {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  tags: string[];
  status: string;
  isDefault: boolean;
  usageCount: number;
  /** The customer the template is for, if it names one. */
  customerName: string | null;
  lineCount: number;
}

export interface TemplateListPage {
  rows: TemplateListRow[];
  nextCursor: string | null;
}

export interface SalesQuoteTemplate extends SalesQuoteTemplateRow {
  /** The name of the customer the template is for, if it names one. */
  customerName: string | null;
  lines: (typeof salesQuoteTemplateLines.$inferSelect)[];
  sections: (typeof salesQuoteTemplateSections.$inferSelect)[];
  events: (typeof salesQuoteTemplateEvents.$inferSelect)[];
}

/** What the quote keeps of its own list of business emails: only real sources, and none at all means the default (null); left out, it stays as it was. */
function contactEmailsOf(raw: RouteSource[] | null | undefined): RouteSource[] | null | undefined {
  if (raw === undefined) return undefined;
  const kept = raw === null ? [] : readSources(raw);
  return kept.length === 0 ? null : kept;
}

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The names of the staff behind some ids, in one query; ids that are not accounts are skipped. */
async function staffNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null && UUID_TEXT.test(id)))];
  if (wanted.length === 0) return new Map();
  const rows = await drizzleDb
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name]));
}

function nameOf(names: Map<string, string>, id: string | null): string | null {
  return id === null ? null : (names.get(id) ?? null);
}

/** What the person enters to take a cash sale: how the customer pays (the same rows as at the till). */
export interface QuoteCashPayment {
  tenders: { methodId: string; amount: number; reference: string }[];
}

/** What a conversion made, for the screen: the order, its tax invoice (or till receipt) and, for a cash sale, what was taken. */
export interface QuoteConversion {
  target: QuoteTarget;
  orderId: string;
  orderNumber: string;
  invoiceNumber: string | null;
  waitingForApproval: boolean;
  receipt: { total: number; changeDue: number; tenders: { label: string; applied: number }[]; warning?: string } | null;
}

export class SalesQuoteService {
  private async companyId() {
    return (await getContainer().companySettings.ensureSeeded()).id;
  }

  async getSettings(companyId?: string) {
    const resolvedCompanyId = companyId ?? (await this.companyId());
    const [setting] = await drizzleDb
      .select()
      .from(salesQuoteSettings)
      .where(eq(salesQuoteSettings.companyId, resolvedCompanyId))
      .limit(1);
    return (
      setting ?? {
        companyId: resolvedCompanyId,
        minimumGrossMarginPercent: '0',
        nextQuoteNumber: 1,
        ...DEFAULT_ACCEPTANCE,
        updatedBy: null,
        updatedAt: new Date(),
      }
    );
  }

  /** What happens when a customer accepts a quote, and how staff are told. */
  async getAcceptance(companyId?: string): Promise<AcceptanceSettings> {
    return readAcceptance(await this.getSettings(companyId));
  }

  async updateAcceptance(userId: string, raw: unknown): Promise<AcceptanceSettings> {
    const checked = checkAcceptance(raw);
    if (!checked.ok) throw new Error(checked.error);
    const companyId = await this.companyId();
    await drizzleDb
      .insert(salesQuoteSettings)
      .values({ companyId, ...checked.settings, updatedBy: userId })
      .onConflictDoUpdate({ target: salesQuoteSettings.companyId, set: { ...checked.settings, updatedBy: userId, updatedAt: new Date() } });
    return checked.settings;
  }

  async updateSettings(userId: string, minimumGrossMarginPercent: number) {
    if (
      !Number.isFinite(minimumGrossMarginPercent) ||
      minimumGrossMarginPercent < 0 ||
      minimumGrossMarginPercent > 100
    ) {
      throw new Error('Minimum gross margin must be between 0 and 100%.');
    }
    const companyId = await this.companyId();
    const [row] = await drizzleDb
      .insert(salesQuoteSettings)
      .values({
        companyId,
        minimumGrossMarginPercent: minimumGrossMarginPercent.toFixed(3),
        updatedBy: userId,
      })
      .onConflictDoUpdate({
        target: salesQuoteSettings.companyId,
        set: {
          minimumGrossMarginPercent: minimumGrossMarginPercent.toFixed(3),
          updatedBy: userId,
          updatedAt: new Date(),
        },
      })
      .returning();
    return row!;
  }

  async listTemplates(includeArchived = true): Promise<SalesQuoteTemplate[]> {
    const companyId = await this.companyId();
    const rows = await drizzleDb
      .select()
      .from(salesQuoteTemplates)
      .where(
        includeArchived
          ? eq(salesQuoteTemplates.companyId, companyId)
          : and(
              eq(salesQuoteTemplates.companyId, companyId),
              eq(salesQuoteTemplates.status, 'active'),
            ),
      )
      .orderBy(desc(salesQuoteTemplates.isDefault), desc(salesQuoteTemplates.updatedAt));
    return Promise.all(rows.map((row) => this.getTemplate(row.id) as Promise<SalesQuoteTemplate>));
  }

  /**
   * One page of the templates list for the management screen: a summary of each, not its items
   * (an editor fetches one template in full when it is opened). Newest change first, paged by cursor.
   */
  async listTemplatesPage(request: TemplateListRequest): Promise<TemplateListPage> {
    const companyId = await this.companyId();
    const pattern = `%${escapeLike(request.query)}%`;
    const conditions: (SQL | undefined)[] = [
      eq(salesQuoteTemplates.companyId, companyId),
      request.status === 'all' ? undefined : eq(salesQuoteTemplates.status, request.status),
      request.query === ''
        ? undefined
        : or(
            ilike(salesQuoteTemplates.name, pattern),
            ilike(salesQuoteTemplates.category, pattern),
            ilike(salesQuoteTemplates.description, pattern),
          ),
      request.after === null
        ? undefined
        : sql`(${salesQuoteTemplates.updatedAt}, ${salesQuoteTemplates.id}) < (${request.after.k}::timestamptz, ${request.after.id}::uuid)`,
    ];
    const rows = await drizzleDb
      .select({
        id: salesQuoteTemplates.id,
        name: salesQuoteTemplates.name,
        category: salesQuoteTemplates.category,
        description: salesQuoteTemplates.description,
        tags: salesQuoteTemplates.tags,
        status: salesQuoteTemplates.status,
        isDefault: salesQuoteTemplates.isDefault,
        usageCount: salesQuoteTemplates.usageCount,
        customerName: customers.name,
        lineCount: sql<number>`(select count(*)::int from ${salesQuoteTemplateLines} where ${salesQuoteTemplateLines.templateId} = ${sql.raw('"sales_quote_templates"."id"')})`,
        changedAt: sql<string>`${salesQuoteTemplates.updatedAt}::text`,
      })
      .from(salesQuoteTemplates)
      .leftJoin(customers, eq(customers.id, salesQuoteTemplates.customerId))
      .where(and(...conditions))
      .orderBy(desc(salesQuoteTemplates.updatedAt), desc(salesQuoteTemplates.id))
      .limit(request.limit + 1);
    const page = rows.slice(0, request.limit);
    const last = page.at(-1);
    return {
      rows: page.map(({ changedAt: _changedAt, ...row }) => row),
      nextCursor:
        rows.length > request.limit && last !== undefined
          ? encodeCursor({ k: last.changedAt, id: last.id })
          : null,
    };
  }

  async getTemplate(id: string): Promise<SalesQuoteTemplate | null> {
    const companyId = await this.companyId();
    const [template] = await drizzleDb
      .select()
      .from(salesQuoteTemplates)
      .where(and(eq(salesQuoteTemplates.id, id), eq(salesQuoteTemplates.companyId, companyId)))
      .limit(1);
    if (!template) return null;
    const [lines, sections, events] = await Promise.all([
      drizzleDb
        .select()
        .from(salesQuoteTemplateLines)
        .where(eq(salesQuoteTemplateLines.templateId, id))
        .orderBy(salesQuoteTemplateLines.lineNumber),
      drizzleDb
        .select()
        .from(salesQuoteTemplateSections)
        .where(eq(salesQuoteTemplateSections.templateId, id))
        .orderBy(salesQuoteTemplateSections.sectionNumber),
      drizzleDb
        .select()
        .from(salesQuoteTemplateEvents)
        .where(eq(salesQuoteTemplateEvents.templateId, id))
        .orderBy(desc(salesQuoteTemplateEvents.createdAt)),
    ]);
    const customerName =
      template.customerId === null
        ? null
        : ((
            await drizzleDb
              .select({ name: customers.name })
              .from(customers)
              .where(eq(customers.id, template.customerId))
          ).at(0)?.name ?? null);
    return {
      ...template,
      customerName,
      lines,
      sections,
      events,
    };
  }

  async saveTemplate(userId: string, id: string | null, input: QuoteTemplateInput) {
    const companyId = await this.companyId();
    const name = input.name.trim();
    if (!name) throw new Error('Template name is required.');
    this.assertPercent(input.quoteDiscountPercent, 'Template quote discount');
    if (
      !Number.isInteger(input.validityDays) ||
      input.validityDays < 1 ||
      input.validityDays > 3650
    ) {
      throw new Error('Template validity must be between 1 and 3,650 days.');
    }
    if (!Number.isFinite(input.shippingFee) || input.shippingFee < 0) {
      throw new Error('Template shipping must be zero or greater.');
    }
    const existing = id ? await this.getTemplate(id) : null;
    if (id && !existing) throw new Error('Quote template not found.');
    if (input.lines.length === 0) throw new Error('Add at least one product to the template.');
    const products = new Map(
      (await CatalogService.getProductsByIds(input.lines.map((line) => line.productId))).map(
        (p) => [p.id, p],
      ),
    );
    const sections = input.sections ?? [];
    const sectionIds = new Set(sections.map((section) => section.id));
    if (sections.some((section) => !section.title.trim())) {
      throw new Error('Every quote template section needs a title.');
    }
    const lines = input.lines.map((line, index) => {
      const product = products.get(line.productId);
      if (!product) throw new Error(`Line ${String(index + 1)} is an item that no longer exists. Remove it from the template.`);
      if (!product.isSellable) throw new Error(`${product.name} is not sellable, so it cannot be on a template. Remove it or make it sellable.`);
      if (product.soldOnlyInPackages === true) throw new Error(packageOnlyRefusal(product.name));
      if (!isOfferedIn(product.offeredIn, 'quote')) throw new Error(notOfferedRefusal(product.name, 'quote'));
      if (!Number.isFinite(line.quantity) || line.quantity <= 0)
        throw new Error(`${product.name} needs a quantity greater than zero.`);
      this.assertPercent(line.discountPercent, `${product.name} discount`);
      if (line.sectionId && !sectionIds.has(line.sectionId)) {
        throw new Error(`${product.name} references a section that no longer exists.`);
      }
      const unitPrice = line.priceMode === 'fixed' ? line.unitPrice : null;
      if (line.priceMode === 'fixed' && (!Number.isFinite(unitPrice) || Number(unitPrice) < 0)) {
        throw new Error(`${product.name} needs a valid fixed selling price.`);
      }
      return {
        productId: product.id,
        sectionId: line.sectionId || null,
        lineNumber: (index + 1) * 10000,
        sku: product.sku,
        description: product.name,
        quantity: line.quantity.toFixed(3),
        priceMode: line.priceMode,
        unitPrice: unitPrice == null ? null : Number(unitPrice).toFixed(4),
        discountPercent: line.discountPercent.toFixed(3),
      };
    });

    const saved = await drizzleDb.transaction(async (tx) => {
      if (input.isDefault) {
        await tx
          .update(salesQuoteTemplates)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(eq(salesQuoteTemplates.companyId, companyId));
      }
      const values = {
        companyId,
        customerId: input.customerId || null,
        name,
        category: input.category?.trim() || null,
        description: input.description?.trim() || null,
        status: 'active',
        isDefault: input.isDefault,
        tags: [...new Set(input.tags.map((tag) => tag.trim()).filter(Boolean))],
        currency: input.currency.trim().toUpperCase(),
        paymentMethod: input.paymentMethod,
        paymentTerms: input.paymentTerms?.trim() || null,
        paymentDetails: input.paymentDetails?.trim() || null,
        termsAndConditions: input.termsAndConditions?.trim() || null,
        showBillingAddress: input.showBillingAddress,
        validityDays: input.validityDays,
        quoteDiscountPercent: input.quoteDiscountPercent.toFixed(3),
        shippingFee: input.shippingFee.toFixed(2),
        billingAddress: input.billingAddress ?? {},
        deliveryAddress: input.deliveryAddress ?? {},
        publicNotes: input.publicNotes?.trim() || null,
        internalNotes: input.internalNotes?.trim() || null,
        updatedBy: userId,
        updatedAt: new Date(),
      };
      let template: SalesQuoteTemplateRow;
      if (existing) {
        const [updated] = await tx
          .update(salesQuoteTemplates)
          .set(values)
          .where(eq(salesQuoteTemplates.id, existing.id))
          .returning();
        if (!updated) throw new Error('Template changed while editing. Refresh and try again.');
        template = updated;
        await tx
          .delete(salesQuoteTemplateLines)
          .where(eq(salesQuoteTemplateLines.templateId, template.id));
        await tx
          .delete(salesQuoteTemplateSections)
          .where(eq(salesQuoteTemplateSections.templateId, template.id));
      } else {
        const [created] = await tx
          .insert(salesQuoteTemplates)
          .values({ ...values, createdBy: userId })
          .returning();
        template = created!;
      }
      if (sections.length) {
        await tx.insert(salesQuoteTemplateSections).values(
          sections.map((section, index) => ({
            id: section.id,
            templateId: template.id,
            sectionNumber: (index + 1) * 10000,
            title: section.title.trim(),
            description: section.description?.trim() || null,
            showLines: section.showLines === true,
          })),
        );
      }
      await tx
        .insert(salesQuoteTemplateLines)
        .values(lines.map((line) => ({ ...line, templateId: template.id })));
      await tx.insert(salesQuoteTemplateEvents).values({
        templateId: template.id,
        eventType: existing ? 'updated' : 'created',
        actorId: userId,
        details: { lineCount: lines.length, isDefault: input.isDefault },
      });
      return template;
    });
    await broadcastRealtime('quote_event', {
      templateId: saved.id,
      type: existing ? 'template_updated' : 'template_created',
    });
    return (await this.getTemplate(saved.id))!;
  }

  async duplicateTemplate(userId: string, id: string) {
    const original = await this.getTemplate(id);
    if (!original) throw new Error('Quote template not found.');
    const names = new Set(
      (await this.listTemplates()).map((template) => template.name.toLowerCase()),
    );
    const copiedSectionIds = new Map(
      original.sections.map((section) => [section.id, randomUUID()]),
    );
    let name = `${original.name} (Copy)`;
    for (let copy = 2; names.has(name.toLowerCase()); copy += 1)
      name = `${original.name} (Copy ${copy})`;
    return this.saveTemplate(userId, null, {
      name,
      category: original.category,
      description: original.description,
      customerId: original.customerId,
      currency: original.currency,
      paymentMethod: original.paymentMethod as PaymentProvider,
      paymentTerms: original.paymentTerms,
      paymentDetails: original.paymentDetails,
      termsAndConditions: original.termsAndConditions,
      showBillingAddress: original.showBillingAddress,
      validityDays: original.validityDays,
      quoteDiscountPercent: num(original.quoteDiscountPercent),
      shippingFee: num(original.shippingFee),
      billingAddress: original.billingAddress,
      deliveryAddress: original.deliveryAddress,
      publicNotes: original.publicNotes,
      internalNotes: original.internalNotes,
      tags: original.tags,
      isDefault: false,
      sections: original.sections.map((section) => ({
        id: copiedSectionIds.get(section.id)!,
        title: section.title,
        description: section.description,
        showLines: section.showLines,
      })),
      lines: original.lines.map((line) => ({
        sectionId: line.sectionId ? (copiedSectionIds.get(line.sectionId) ?? null) : null,
        productId: line.productId ?? '',
        quantity: num(line.quantity),
        priceMode: line.priceMode as 'catalog' | 'fixed',
        unitPrice: line.unitPrice == null ? null : num(line.unitPrice),
        discountPercent: num(line.discountPercent),
      })),
    });
  }

  async archiveTemplate(userId: string, id: string) {
    const existing = await this.getTemplate(id);
    if (!existing) throw new Error('Quote template not found.');
    await drizzleDb
      .update(salesQuoteTemplates)
      .set({ status: 'archived', isDefault: false, updatedBy: userId, updatedAt: new Date() })
      .where(eq(salesQuoteTemplates.id, id));
    await this.templateEvent(id, 'archived', userId, {});
    await broadcastRealtime('quote_event', { templateId: id, type: 'template_archived' });
  }

  async setDefaultTemplate(userId: string, id: string) {
    const companyId = await this.companyId();
    const template = await this.getTemplate(id);
    if (!template || template.status !== 'active') throw new Error('Choose an active template.');
    await drizzleDb.transaction(async (tx) => {
      await tx
        .update(salesQuoteTemplates)
        .set({ isDefault: false, updatedBy: userId, updatedAt: new Date() })
        .where(eq(salesQuoteTemplates.companyId, companyId));
      await tx
        .update(salesQuoteTemplates)
        .set({ isDefault: true, updatedBy: userId, updatedAt: new Date() })
        .where(eq(salesQuoteTemplates.id, id));
      await tx.insert(salesQuoteTemplateEvents).values({
        templateId: id,
        eventType: 'set_as_default',
        actorId: userId,
        details: {},
      });
    });
    await broadcastRealtime('quote_event', { templateId: id, type: 'template_default_changed' });
  }

  /**
   * One page of the quotes list, newest change first. Filtering (status, expired, search text)
   * and paging happen here in the database; the page after this one is asked for with the cursor,
   * which stays cheap however many quotes there are.
   */
  async listPage(request: QuoteListRequest): Promise<QuoteListPage> {
    const companyId = await this.companyId();
    const closed = [...CLOSED_QUOTE_STATUSES];
    const pattern = `%${escapeLike(request.query)}%`;
    const conditions: (SQL | undefined)[] = [
      eq(salesQuotes.companyId, companyId),
      // A proforma invoice raised on its own belongs to the Proforma invoices module, never to this list.
      eq(salesQuotes.documentKind, 'quote'),
      request.status === 'all'
        ? undefined
        : request.status === 'expired'
          ? and(lt(salesQuotes.validUntil, sql`now()`), notInArray(salesQuotes.status, closed))
          : eq(salesQuotes.status, request.status),
      request.query === ''
        ? undefined
        : or(
            ilike(salesQuotes.quoteNumber, pattern),
            ilike(salesQuotes.customerName, pattern),
            ilike(salesQuotes.customerEmail, pattern),
            ilike(salesQuotes.customerReference, pattern),
          ),
      request.after === null
        ? undefined
        : // The change time travels as text so no precision is lost between pages.
          sql`(${salesQuotes.updatedAt}, ${salesQuotes.id}) < (${request.after.k}::timestamptz, ${request.after.id}::uuid)`,
    ];
    const rows = await drizzleDb
      .select({ row: salesQuotes, changedAt: sql<string>`${salesQuotes.updatedAt}::text` })
      .from(salesQuotes)
      .where(and(...conditions))
      .orderBy(desc(salesQuotes.updatedAt), desc(salesQuotes.id))
      .limit(request.limit + 1);
    const page = rows.slice(0, request.limit);
    const last = page.at(-1);
    const now = new Date();
    const names = await staffNames(page.flatMap(({ row }) => [row.createdBy, row.sentBy]));
    return {
      rows: page.map(({ row }) => ({
        ...row,
        expired: isQuoteExpired(row, now),
        createdByName: nameOf(names, row.createdBy),
        sentByName: nameOf(names, row.sentBy),
      })),
      nextCursor:
        rows.length > request.limit && last !== undefined
          ? encodeCursor({ k: last.changedAt, id: last.row.id })
          : null,
    };
  }

  /**
   * Finds quotes of any status by number, customer name or email, or the customer's own
   * reference, newest first, for choosing one to make a template from.
   */
  async searchQuotes(
    term: string,
    opts: { status?: string; limit?: number } = {},
  ): Promise<QuoteSearchHit[]> {
    const companyId = await this.companyId();
    const t = term.trim().replace(/[%_\\]/g, '');
    const rows = await drizzleDb
      .select()
      .from(salesQuotes)
      .where(
        and(
          eq(salesQuotes.companyId, companyId),
          eq(salesQuotes.documentKind, 'quote'),
          opts.status ? eq(salesQuotes.status, opts.status) : undefined,
          t
            ? or(
                ilike(salesQuotes.quoteNumber, `%${t}%`),
                ilike(salesQuotes.customerName, `%${t}%`),
                ilike(salesQuotes.customerEmail, `%${t}%`),
                ilike(salesQuotes.customerReference, `%${t}%`),
              )
            : undefined,
        ),
      )
      .orderBy(desc(salesQuotes.updatedAt))
      .limit(Math.min(Math.max(1, opts.limit ?? 20), 30));
    const now = new Date();
    return rows.map((q) => ({
      id: q.id,
      quoteNumber: q.quoteNumber,
      customerName: q.customerName,
      customerEmail: q.customerEmail,
      status: q.status,
      currency: q.currency,
      totalAmount: Number(q.totalAmount),
      validUntil: q.validUntil?.toISOString() ?? null,
      expired:
        q.validUntil != null &&
        q.validUntil < now &&
        !['converted', 'rejected', 'cancelled'].includes(q.status),
    }));
  }

  /** The template a quote of any status would make, to review in the template editor. */
  async templateDraftFromQuote(id: string, keepCustomer = false): Promise<TemplateDraft> {
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    const productIds = [
      ...new Set(quote.lines.map((l) => l.productId).filter((p): p is string => !!p)),
    ];
    const sellable = new Set(
      (await CatalogService.getProductsByIds(productIds))
        .filter((p) => p.isSellable && p.soldOnlyInPackages !== true)
        .map((p) => p.id),
    );
    const takenNames = new Set((await this.listTemplates()).map((t) => t.name.toLowerCase()));
    return templateDraftFromQuote(quote, {
      keepCustomer,
      takenNames,
      canSell: (productId) => sellable.has(productId),
    });
  }

  async get(id: string): Promise<SalesQuote | null> {
    const companyId = await this.companyId();
    const [quote] = await drizzleDb
      .select()
      .from(salesQuotes)
      .where(and(eq(salesQuotes.id, id), eq(salesQuotes.companyId, companyId)))
      .limit(1);
    if (!quote) return null;
    const [lines, sections, events] = await Promise.all([
      drizzleDb
        .select()
        .from(salesQuoteLines)
        .where(eq(salesQuoteLines.quoteId, quote.id))
        .orderBy(salesQuoteLines.lineNumber),
      drizzleDb
        .select()
        .from(salesQuoteSections)
        .where(eq(salesQuoteSections.quoteId, quote.id))
        .orderBy(salesQuoteSections.sectionNumber),
      drizzleDb
        .select()
        .from(salesQuoteEvents)
        .where(eq(salesQuoteEvents.quoteId, quote.id))
        .orderBy(desc(salesQuoteEvents.createdAt)),
    ]);
    const names = await staffNames([quote.createdBy, quote.sentBy]);
    const [made] = quote.convertedOrderId === null ? [] : await drizzleDb.select({ number: orders.orderNumber, module: orders.salesModule }).from(orders).where(eq(orders.id, quote.convertedOrderId)).limit(1);
    const [pro] = await drizzleDb.select({ id: proformaInvoices.id, number: proformaInvoices.proformaNumber, emailedAt: proformaInvoices.emailedAt }).from(proformaInvoices).where(eq(proformaInvoices.quoteId, quote.id)).limit(1);
    const [settled] = pro === undefined || quote.convertedOrderId === null ? [] : await drizzleDb.select({ number: invoiceDocuments.invoiceNumber }).from(invoiceDocuments).where(and(eq(invoiceDocuments.orderId, quote.convertedOrderId), inArray(invoiceDocuments.documentType, ['tax_invoice', 'tax_invoice_part']))).orderBy(invoiceDocuments.createdAt).limit(1);
    const [card] = quote.customerId === null ? [] : await drizzleDb.select({ number: customers.number }).from(customers).where(and(eq(customers.id, quote.customerId), eq(customers.companyId, companyId))).limit(1);
    return {
      ...quote,
      customerNumber: card?.number ?? null,
      proforma: pro === undefined ? null : { id: pro.id, proformaNumber: pro.number, emailedAt: pro.emailedAt, state: proformaStateOf({ quoteStatus: quote.status, approvalStatus: quote.approvalStatus, orderId: quote.convertedOrderId, settledBy: settled?.number ?? null, validUntil: quote.validUntil }, new Date()) },
      convertedOrderNumber: made?.number ?? null,
      convertedAs: made === undefined ? null : ({ sales_invoice: 'Sales invoice', credit_sale: 'Credit sale', pos_cash_sale: 'Cash sale' } as Record<string, string>)[made.module] ?? 'Sales order',
      expired: isQuoteExpired(quote, new Date()),
      createdByName: nameOf(names, quote.createdBy),
      sentByName: nameOf(names, quote.sentBy),
      lines,
      sections,
      events,
    };
  }

  /** `kind` is `proforma` only for a proforma invoice raised on its own (see ProformaService); a quotation is the default. */
  async create(userId: string, input: QuoteInput, kind: 'quote' | 'proforma' = 'quote'): Promise<SalesQuote> {
    return this.save(userId, null, input, kind);
  }

  async update(userId: string, id: string, input: QuoteInput): Promise<SalesQuote> {
    return this.save(userId, id, input);
  }

  async revise(userId: string, id: string): Promise<SalesQuote> {
    const previous = await this.get(id);
    if (!previous) throw new Error('Quote not found.');
    if (previous.status === 'converted' || previous.status === 'cancelled') {
      throw new Error('A converted or cancelled quote cannot be revised.');
    }
    const revisedSections = previous.sections.map((section) => ({
      id: randomUUID(),
      sourceId: section.id,
      title: section.title,
      description: section.description,
      showLines: section.showLines,
      fromTemplate: section.fromTemplate,
      sectionTemplateId: section.sectionTemplateId,
    }));
    const unitRepairs = await repairsFor(
      previous.lines
        .filter((line) => !line.isGift)
        .map((line) => ({
          productId: line.productId,
          unitId: line.unitId ?? null,
          unitCode: line.unitCode ?? null,
          enteredQuantity: line.enteredQuantity ?? null,
          qtyPerUnit: line.qtyPerUnit ?? null,
          quantity: num(line.quantity),
          unitPrice: num(line.unitPrice),
        })),
    );
    const revised = await this.create(userId, {
      customerId: previous.customerId,
      customerName: previous.customerName,
      customerEmail: previous.customerEmail,
      customerPhone: previous.customerPhone,
      billingAddress: previous.billingAddress,
      deliveryAddress: previous.deliveryAddress,
      currency: previous.currency,
      paymentMethod: previous.paymentMethod as PaymentProvider,
      paymentTerms: previous.paymentTerms,
      templateId: previous.templateId,
      showBillingAddress: previous.showBillingAddress,
      paymentDetails: previous.paymentDetails,
      termsAndConditions: previous.termsAndConditions,
      validUntil: previous.validUntil?.toISOString().slice(0, 10),
      customerReference: previous.customerReference,
      neededOn: previous.neededOn,
      publicNotes: previous.publicNotes,
      internalNotes: previous.internalNotes,
      discountPercent: num(previous.quoteDiscountPercent),
      shippingFee: num(previous.shippingFee),
      sections: revisedSections,
      // Free gifts are worked out again for the new quote, not copied.
      lines: previous.lines
        .filter((line) => !line.isGift)
        .map((line, i) => ({
          sectionId: line.sectionId
            ? revisedSections.find((section) => section.sourceId === line.sectionId)?.id
            : null,
          productId: line.productId ?? '',
          // As it was typed: in the unit it was entered in, at the price per that unit; or, where
          // the product no longer has that unit, in its base unit at the same total.
          quantity: unitRepairs[i]?.to?.quantity ?? line.enteredQuantity ?? num(line.quantity),
          unitPrice: unitRepairs[i]?.to?.unitPrice ?? num(line.enteredUnitPrice ?? line.unitPrice),
          unitId:
            line.enteredQuantity === null || unitRepairs[i]?.to !== undefined ? null : line.unitId,
          discountPercent: num(line.discountPercent),
          fromTemplate: line.fromTemplate,
          fromSectionTemplate: line.fromSectionTemplate,
        })),
    }, previous.documentKind);
    await drizzleDb
      .update(salesQuotes)
      .set({ revisedFromQuoteId: previous.id })
      .where(eq(salesQuotes.id, revised.id));
    await this.event(revised.id, 'revised_from', userId, {
      previousQuoteId: previous.id,
      previousQuoteNumber: previous.quoteNumber,
    });
    await this.event(previous.id, 'revision_created', userId, {
      quoteId: revised.id,
      quoteNumber: revised.quoteNumber,
    });
    return (await this.get(revised.id))!;
  }

  /**
   * The customer card for the details typed on a document. A staff member who types someone already on file is refused with the card's
   * number, so they choose it: a second card is never made for an email or phone that exists. A shopper asking on the web shop is the card
   * already on file for their email, re-used, and is told nothing about who is on file when it cannot be used.
   */
  private async newCustomerFor(companyId: string, input: Pick<QuoteInput, 'customerName' | 'customerEmail' | 'customerPhone' | 'billingAddress' | 'deliveryAddress' | 'source'>) {
    const home = { ...input.billingAddress, ...input.deliveryAddress };
    const details = { name: input.customerName, email: input.customerEmail, phone: input.customerPhone, address: { street: home.street, city: home.city, countyOrState: home.countyOrState, postalCode: home.postalCode, country: home.country } };
    if (input.source === 'shop' && has(input.customerEmail)) return await getContainer().customers.ensureStorefrontCustomer(companyId, { name: input.customerName, email: input.customerEmail, phone: input.customerPhone });
    try {
      return await getContainer().customers.createFromDetails(companyId, details);
    } catch (error) {
      if (error instanceof Error && /already exists/.test(error.message)) throw new Error(`${error.message} Choose that customer from the list instead of typing them again.`, { cause: error });
      throw error;
    }
  }

  private async save(userId: string, id: string | null, sent: QuoteInput, kind: 'quote' | 'proforma' = 'quote'): Promise<SalesQuote> {
    // Free gifts are decided by the rules each time, never typed in.
    let input: QuoteInput = { ...sent, lines: sent.lines.filter((line) => !line.isGift) };
    const companyId = await this.companyId();
    const settings = await this.getSettings(companyId);
    // An existing quote keeps its number; a new one is numbered by the series inside the same
    // transaction that saves it (see below), so a failed save leaves no gap.
    const existingNumber = id ? (await this.get(id))?.quoteNumber : undefined;
    if (id && !existingNumber) throw new Error('Quote not found.');

    const existing = id ? await this.get(id) : null;
    if (id && !existing) throw new Error('Quote not found.');
    if (existing && !['draft', 'pending_approval', 'approved'].includes(existing.status)) {
      throw new Error('Only draft or approved quotes can be edited.');
    }
    if (existing?.proforma != null) {
      throw new Error(`Proforma invoice ${existing.proforma.proformaNumber} was made from this quote, so it can no longer be changed. Create a revision instead.`);
    }
    const sourceTemplate = input.templateId ? await this.getTemplate(input.templateId) : null;
    if (input.templateId && !sourceTemplate) {
      throw new Error('The selected quote template is no longer available.');
    }
    if (sourceTemplate?.status === 'archived' && existing?.templateId !== sourceTemplate.id) {
      throw new Error('Archived templates cannot be used for new quotes.');
    }
    const customerName = input.customerName.trim();
    // A proforma invoice may be raised before anyone is named: it is the request for payment, and the customer can be added by a revision.
    if (!customerName && kind !== 'proforma' && existing?.documentKind !== 'proforma') throw new Error('Choose a customer or enter a customer name.');
    // Every quotation belongs to a customer card, by its id, and that id is how it is found from now on. Someone typed on the fly is made
    // a customer first; a proforma invoice raised on its own may stay anonymous until it is converted.
    if (!has(input.customerId) && kind !== 'proforma' && existing?.documentKind !== 'proforma') {
      const made = await this.newCustomerFor(companyId, input);
      input = { ...input, customerId: made.id };
    }
    if (!input.lines.length) throw new Error('Add at least one item to the quote.');
    await this.assertCurrencyAndPayment(companyId, input);
    if (input.lines.some((line) => !Number.isFinite(line.quantity) || line.quantity <= 0)) {
      throw new Error('Each quote line needs a quantity greater than zero.');
    }
    this.assertPercent(input.discountPercent, 'Quote discount');
    if (!Number.isFinite(input.shippingFee) || input.shippingFee < 0) {
      throw new Error('Shipping must be zero or a positive amount.');
    }

    const products = new Map(
      (await CatalogService.getProductsByIds(input.lines.map((line) => line.productId))).map(
        (p) => [p.id, p],
      ),
    );
    // Lines typed in another unit (3 crates) are worked out in the product's base unit (60 kg); what was typed is kept.
    const lineUnits = await getContainer().unitWriter.convertLines(
      products,
      input.lines.map((line) => ({ productId: line.productId, quantity: line.quantity, unitId: line.unitId, unitPrice: line.unitPrice })),
    );
    input.lines = input.lines.map((line, i) => {
      const unit = required(lineUnits[i], 'the unit of a line');
      return { ...line, quantity: unit.quantity, unitPrice: unit.unitPrice };
    });
    const kitDefs = await getContainer().kits.forProducts(
      companyId,
      input.lines.map((line) => line.productId),
    );
    // Package lines: the choices are checked against the package as it is now (stock is not looked at: a quote promises nothing from
    // the shelves), and the price is always worked out from the package, never typed.
    const preparedPackages = new Map<number, PreparedPackage>();
    {
      const wanted = input.lines.flatMap((line, index) => (line.package === undefined ? [] : [{ index, productId: line.productId, servings: line.quantity, stored: line.package.picks, ...(line.package.note === undefined ? {} : { note: line.package.note }) }]));
      if (wanted.length > 0) {
        const { packageOrders, pricing } = getContainer();
        if (wanted.some((w) => !Number.isInteger(w.servings) || w.servings < 1)) throw new Error('A package is quoted in whole servings.');
        const customerId = has(input.customerId) ? input.customerId : null;
        const prepared = await packageOrders.prepareStored({ companyId, customerGroupId: await pricing.groupFor(companyId, customerId), signedIn: customerId !== null, forDate: null, now: new Date(), previewOnly: true, skipStock: true }, wanted);
        if (!prepared.ok) throw new Error(prepared.error);
        for (const line of prepared.lines) preparedPackages.set(line.index, line);
        input.lines = input.lines.map((line, i) => (preparedPackages.has(i) ? { ...line, unitPrice: undefined, priceMode: 'catalog' as const, discountPercent: line.discountPercent } : line));
      }
    }
    const sections = input.sections ?? [];
    const sectionIds = new Set(sections.map((section) => section.id));
    if (sections.some((section) => !section.title.trim())) {
      throw new Error('Every quote section needs a title.');
    }
    if (input.lines.some((line) => line.sectionId && !sectionIds.has(line.sectionId))) {
      throw new Error('A quote line references a section that no longer exists.');
    }
    // The section templates the sections were made from: they must exist, and an archived one can
    // stay on a section that already had it but cannot be put on another.
    const sectionTemplateIds = [
      ...new Set(
        sections.flatMap((section) =>
          section.sectionTemplateId ? [section.sectionTemplateId] : [],
        ),
      ),
    ];
    const sectionTemplates = new Map(
      (sectionTemplateIds.length
        ? await drizzleDb
            .select()
            .from(salesSectionTemplates)
            .where(
              and(
                eq(salesSectionTemplates.companyId, companyId),
                inArray(salesSectionTemplates.id, sectionTemplateIds),
              ),
            )
        : []
      ).map((row) => [row.id, row]),
    );
    for (const templateId of sectionTemplateIds) {
      const template = sectionTemplates.get(templateId);
      if (!template) throw new Error('A selected section template is no longer available.');
      if (
        template.status === 'archived' &&
        !existing?.sections.some((section) => section.sectionTemplateId === templateId)
      )
        throw new Error('Archived section templates cannot be used for new sections.');
    }
    const { branch } = await getContainer().organizations.ensureDefaultOrgAndBranch(
      companyId,
      (await getContainer().companySettings.getProfile()).tradingName,
    );
    // The least and most of an item that may be bought apply to a quote as to an order, over the whole quote.
    const limitProblems = basketQuantityProblems(
      input.lines.flatMap((line) => {
        const product = products.get(line.productId);
        return product?.isSellable === true ? [{ productId: line.productId, quantity: line.quantity, item: product }] : [];
      }),
    );
    if (limitProblems.length > 0) throw new Error(limitProblems.join(' '));
    // Lines priced from the price lists, and lines whose saved price is being kept. Amounts are in
    // the base currency, as they were before price lists existed.
    const modes = input.lines.map(
      (line) => line.priceMode ?? (line.unitPrice != null ? 'manual' : 'catalog'),
    );
    const toPrice = input.lines.flatMap((line, i) => {
      const product = products.get(line.productId);
      return modes[i] === 'catalog' && product && product.isSellable !== false ? [i] : [];
    });
    const pricingContext = {
      customerId: input.customerId || null,
      branchId: branch.id,
      salesType: (input.paymentMethod === 'on_account' ? 'credit' : 'cash') as 'credit' | 'cash',
      channel: 'sales_order' as const,
    };
    const itemFor = (i: number) => {
      const line = input.lines[i]!;
      const product = products.get(line.productId)!;
      // A line in a unit (a carton) is priced by the unit's own price when the item has one, as every sale is.
      const unit = lineUnits[i]?.unit;
      return priceItemFor(product, line.quantity, unit);
    };
    const priced = await getContainer().pricing.priceLines(
      companyId,
      pricingContext,
      toPrice.map(itemFor),
    );
    const engine = new Map(toPrice.map((i, n) => [i, priced[n]!]));
    // A package serving is the base price plus what the choices add (or the choices' own prices added up); discounts then apply to that.
    for (const [index, line] of preparedPackages) {
      const base = engine.get(index);
      if (base?.unitPrice == null) continue;
      const unit = money(line.summedPerServing ?? base.unitPrice + (line.addedPerServing ?? 0));
      engine.set(index, { ...base, unitPrice: unit, lineTotal: money(unit * (input.lines[index]?.quantity ?? 0)) });
    }
    // What the lists say a hand-typed price replaces, so a reduction can be measured against it.
    const manualAt = input.lines.flatMap((line, i) =>
      modes[i] === 'manual' && products.get(line.productId)?.isSellable !== false ? [i] : [],
    );
    const reference = await getContainer().pricing.priceLines(
      companyId,
      pricingContext,
      manualAt.map(itemFor),
    );
    const manualReference = new Map(manualAt.map((i, n) => [i, reference[n]!]));

    // Discounts, first stage: the line rules, on the lines the price lists priced. The same rules
    // are tried on the list price a typed price replaces, so a typed price is measured against
    // what the customer would have paid (a promotion is not an override).
    const { discounts: discountService } = getContainer();
    const saleFacts = {
      customerId: input.customerId || null,
      branchId: branch.id,
      salesType: pricingContext.salesType,
      channel: 'sales_order',
      paymentMethod: input.paymentMethod,
    };
    const itemOf = (i: number, r: PriceResult): PricedItem => {
      const product = products.get(input.lines[i]!.productId)!;
      return {
        productId: input.lines[i]!.productId,
        quantity: input.lines[i]!.quantity,
        unitPrice: r.unitPrice!,
        lineTotal: r.lineTotal!,
        taxRate: Math.max(0, product.taxRate ?? 0),
        lineTaxInclusive: product.isTaxInclusive !== false,
        explicitFloorUnit: r.trace.floorPrice ?? null,
        trace: r.trace,
      };
    };
    const catalogAt = toPrice.filter((i) => engine.get(i)?.unitPrice != null);
    const catalogBasket = await discountService.evaluate(
      companyId,
      saleFacts,
      catalogAt.map((i) => itemOf(i, engine.get(i)!)),
      { stages: { order: false } },
    );
    const catalogAfter = new Map(catalogAt.map((i, n) => [i, catalogBasket.lines[n]!]));
    const manualAtOk = manualAt.filter((i) => manualReference.get(i)?.unitPrice != null);
    const manualBasket = await discountService.evaluate(
      companyId,
      saleFacts,
      manualAtOk.map((i) => itemOf(i, manualReference.get(i)!)),
      { stages: { order: false } },
    );
    const manualAfter = new Map(manualAtOk.map((i, n) => [i, manualBasket.lines[n]!]));

    // Second stage: order rules and coupons, on what each line now costs after its own discounts.
    // The share for each line is kept as a percentage so the line's tax stays right.
    const chargedUnit = (i: number): number => {
      const line = input.lines[i]!;
      const after = catalogAfter.get(i);
      if (after) return after.unitPriceAfter;
      const r = engine.get(i);
      if (r?.unitPrice != null) return r.unitPrice;
      const own = products.get(line.productId);
      return line.unitPrice ?? (own === undefined ? null : effectiveStandardPrice(own)) ?? 0;
    };
    const orderBasket = await discountService.evaluate(
      companyId,
      saleFacts,
      input.lines.map((line, i) => {
        const product = products.get(line.productId)!;
        const manualPct = Math.min(100, Math.max(0, line.discountPercent)) / 100;
        const unit = chargedUnit(i) * (1 - manualPct);
        return {
          productId: line.productId,
          quantity: line.quantity,
          unitPrice: unit,
          lineTotal: unit * line.quantity,
          taxRate: Math.max(0, product.taxRate ?? 0),
          lineTaxInclusive: product.isTaxInclusive !== false,
          trace: engine.get(i)?.trace ?? null,
        };
      }),
      { couponCodes: input.couponCodes, stages: { line: false } },
    );
    if (orderBasket.couponProblems.length > 0) {
      const bad = orderBasket.couponProblems[0]!;
      throw new Error(`Coupon ${bad.code}: ${bad.reason}`);
    }
    const keptFrom = new Set<string>();
    let subtotal = 0;
    let taxAmount = 0;
    let discountAmount = 0;
    let totalCost = 0;
    const lines = input.lines.map((line, index) => {
      const product = products.get(line.productId);
      if (!product || product.isSellable === false)
        throw new Error('A selected item is no longer sellable.');
      if (product.soldOnlyInPackages === true) throw new Error(packageOnlyRefusal(product.name));
      if (!isOfferedIn(product.offeredIn, 'quote')) throw new Error(notOfferedRefusal(product.name, 'quote'));
      const result = engine.get(index);
      if (result && result.unitPrice == null) {
        throw new Error(
          `${product.name} cannot be priced. ${result.trace.steps.at(-1) ?? ''}`.trim(),
        );
      }
      let priceTrace = result?.trace ?? null;
      const afterRules = catalogAfter.get(index);
      if (
        priceTrace &&
        afterRules &&
        (afterRules.trace.applied.length > 0 || afterRules.trace.considered.length > 0)
      )
        priceTrace = { ...priceTrace, discounts: afterRules.trace };
      if (modes[index] === 'kept' && line.unitPrice != null) {
        // Keep the saved price and its explanation, but only if it really is what was saved.
        const was = existing?.lines.find(
          (l) =>
            !keptFrom.has(l.id) &&
            l.productId === line.productId &&
            Number(l.unitPrice) === Number(line.unitPrice),
        );
        if (was) {
          keptFrom.add(was.id);
          priceTrace = was.priceTrace ?? null;
        }
      }
      const unitPrice = afterRules
        ? afterRules.unitPriceAfter
        : result
          ? result.unitPrice
          : (line.unitPrice ?? effectiveStandardPrice(product));
      if (unitPrice == null || !Number.isFinite(unitPrice) || unitPrice < 0) {
        throw new Error(`${product.name} needs a valid selling price.`);
      }
      this.assertPercent(line.discountPercent, `${product.name} discount`);
      // A price typed per crate is worth exactly that per crate: it is not rounded through the price per kg.
      const lineUnit = required(lineUnits[index], 'the unit of a line');
      const typedPrice = afterRules === undefined && result === undefined ? lineUnit.enteredUnitPrice : null;
      // A unit priced by the engine keeps the engine's exact total (a carton at 1,300 times 100 is 130,000, not 129,999.96).
      const exactFromEngine = lineUnit.unit !== undefined && afterRules === undefined && result?.lineTotal != null ? result.lineTotal : null;
      const beforeDiscount =
        exactFromEngine !== null
          ? exactFromEngine
          : typedPrice !== null && lineUnit.enteredQuantity !== null
            ? typedPrice * lineUnit.enteredQuantity
            : unitPrice * line.quantity;
      const orderPct = orderBasket.lines[index]?.orderPercent ?? 0;
      const discountedGross =
        beforeDiscount *
        (1 - line.discountPercent / 100) *
        (1 - orderPct / 100) *
        (1 - input.discountPercent / 100);
      const rate = Math.max(0, product.taxRate ?? 0);
      const inclusive = product.isTaxInclusive !== false;
      // A kit is taxed component by component, each at its own rate, and costs what it holds.
      const kit = preparedPackages.get(index)?.kit ?? kitDefs.get(product.id);
      const split = kit ? kitTax(discountedGross, line.quantity, kit, inclusive) : null;
      const net = split
        ? split.net
        : inclusive && rate > 0
          ? discountedGross / (1 + rate / 100)
          : discountedGross;
      const tax = split
        ? split.tax
        : inclusive && rate > 0
          ? discountedGross - net
          : net * (rate / 100);
      const lineNet = money(net);
      const lineTax = money(tax);
      const lineTotal = money(lineNet + lineTax);
      const unitCost = kit ? kitCost(kit) : Math.max(0, product.costPrice || 0);
      const cost = unitCost * line.quantity;
      subtotal += lineNet;
      taxAmount += lineTax;
      discountAmount += beforeDiscount - discountedGross;
      totalCost += cost;
      return {
        productId: product.id,
        sectionId: line.sectionId || null,
        fromTemplate: line.fromTemplate === true,
        fromSectionTemplate:
          line.fromSectionTemplate === true &&
          Boolean(sections.find((section) => section.id === line.sectionId)?.sectionTemplateId),
        lineNumber: (index + 1) * 10000,
        sku: product.sku,
        description: preparedPackages.get(index)?.summary ?? product.name,
        quantity: line.quantity.toFixed(3),
        unitPrice: unitPrice.toFixed(4),
        unitCost: unitCost.toFixed(4),
        taxRate: rate.toFixed(3),
        isTaxInclusive: inclusive,
        discountPercent: line.discountPercent.toFixed(3),
        ruleDiscountPercent: orderPct.toFixed(6),
        netAmount: lineNet.toFixed(2),
        taxAmount: lineTax.toFixed(2),
        lineAmount: lineTotal.toFixed(2),
        costAmount: money(cost).toFixed(2),
        priceTrace,
        unitId: lineUnit.unitId,
        unitCode: lineUnit.unitCode,
        enteredQuantity: lineUnit.enteredQuantity,
        qtyPerUnit: lineUnit.qtyPerUnit,
        enteredUnitPrice:
          lineUnit.enteredQuantity === null
            ? null
            : (typedPrice ?? Math.round(unitPrice * Number(lineUnit.qtyPerUnit) * 1e4) / 1e4).toFixed(4),
      };
    });
    // Free gifts the order rules have earned join the quote at no charge. What they cost is counted.
    const giftRows = orderBasket.gifts.map((g, n) => ({
      productId: g.productId,
      sectionId: null,
      lineNumber: (input.lines.length + n + 1) * 10000,
      sku: g.sku,
      description: `${g.productName} (free gift)`,
      quantity: g.quantity.toFixed(3),
      unitPrice: '0.0000',
      unitCost: g.unitCost.toFixed(4),
      taxRate: '0.000',
      isTaxInclusive: true,
      discountPercent: '0.000',
      ruleDiscountPercent: '0.000000',
      netAmount: '0.00',
      taxAmount: '0.00',
      lineAmount: '0.00',
      costAmount: money(g.unitCost * g.quantity).toFixed(2),
      isGift: true,
      priceTrace: {
        engineVersion: 1 as const,
        at: new Date().toISOString(),
        inputs: { productId: g.productId, quantity: g.quantity, currency: input.currency },
        candidates: [],
        steps: [`A free gift from ${g.ruleName} (${g.code}), worth ${g.value.toFixed(2)}.`],
        source: 'none' as const,
        unitPrice: 0,
        lineTotal: 0,
      },
    }));
    for (const g of orderBasket.gifts) totalCost += g.unitCost * g.quantity;
    subtotal = money(subtotal);
    taxAmount = money(taxAmount);
    discountAmount = money(discountAmount);
    totalCost = money(totalCost);
    const shippingFee = money(input.shippingFee);
    const totalAmount = money(subtotal + taxAmount + shippingFee);
    const grossProfit = money(subtotal - totalCost);
    const grossMarginPercent = subtotal > 0 ? (grossProfit / subtotal) * 100 : 0;
    const minimumMarginPercent = num(settings.minimumGrossMarginPercent);
    const belowFloor = grossMarginPercent < minimumMarginPercent;
    const now = new Date();
    // Price floors and override limits, measured on what the customer pays net of tax.
    const toNetUnit = (i: number, v: number) => {
      const rate = lines[i]!.taxRate ? Number(lines[i]!.taxRate) : 0;
      return lines[i]!.isTaxInclusive && rate > 0 ? v / (1 + rate / 100) : v;
    };
    const listNets = input.lines.map((line, i) => {
      const product = products.get(line.productId)!;
      const standard = effectiveStandardPrice(product);
      const productPrice = standard === null ? null : toNetUnit(i, standard);
      if (modes[i] === 'catalog') {
        // What the customer would pay with promotions: a promotion is not an override.
        const p = catalogAfter.get(i)?.unitPriceAfter ?? engine.get(i)?.unitPrice;
        return p == null ? productPrice : toNetUnit(i, p);
      }
      if (modes[i] === 'manual') {
        const p = manualAfter.get(i)?.unitPriceAfter ?? manualReference.get(i)?.unitPrice ?? null;
        return p == null ? productPrice : toNetUnit(i, p);
      }
      // A kept price keeps the list price it was measured against when it was first saved.
      const t = lines[i]!.priceTrace;
      if (t?.guard?.listNetUnit != null) return t.guard.listNetUnit;
      return t && t.source !== 'none' && t.unitPrice != null
        ? toNetUnit(i, t.unitPrice)
        : productPrice;
    });
    const guardLines: GuardLine[] = lines.map((l, i) => {
      const qty = Number(l.quantity);
      const explicit = engine.get(i)?.trace.floorPrice;
      return {
        productId: l.productId,
        label: l.description,
        quantity: qty,
        netUnit: qty > 0 ? Number(l.netAmount) / qty : null,
        overrideNetUnit: toNetUnit(i, Number(l.unitPrice) * (1 - Number(l.discountPercent) / 100)),
        listNetUnit: listNets[i] ?? null,
        explicitFloorNet: explicit == null ? null : toNetUnit(i, explicit),
      };
    });
    const verdict = await getContainer().priceGuard.assess(companyId, UUID_TEXT.test(userId) ? userId : null, guardLines);
    if (verdict.blocked.length > 0) throw new Error(verdict.blocked[0]);
    lines.forEach((l, i) => {
      const { quotedAsKit: _stale, quotedAsPackage: _stalePackage, ...trace } = l.priceTrace ?? handTypedTrace(l, input.currency);
      const kit = l.productId === null ? undefined : kitDefs.get(l.productId);
      const chosen = preparedPackages.get(i);
      l.priceTrace = {
        ...trace,
        guard: verdict.lines[i]!,
        ...(kit === undefined ? {} : { quotedAsKit: { kitId: kit.id, name: l.description } }),
        ...(chosen === undefined ? {} : { quotedAsPackage: { productId: chosen.productId, name: chosen.name, version: chosen.version, key: chosen.key, servings: chosen.servings, ...(chosen.note === '' ? {} : { note: chosen.note }), picks: chosen.stored } }),
      };
    });
    // What the discounts gave, kept on the quote so converting it records their use.
    const mergedUse = new Map<string, (typeof catalogBasket.applications)[number]>();
    for (const a of [...catalogBasket.applications, ...orderBasket.applications]) {
      const cur = mergedUse.get(a.ruleId);
      mergedUse.set(a.ruleId, cur ? { ...cur, amount: money(cur.amount + a.amount) } : a);
    }
    const ruleDiscountTotal = money(catalogBasket.totalDiscount + orderBasket.totalDiscount);
    const discountSummary =
      ruleDiscountTotal > 0 || orderBasket.gifts.length > 0
        ? {
            total: ruleDiscountTotal,
            applications: [...mergedUse.values()],
            order: orderBasket.orderApplied,
            gifts: orderBasket.gifts.map((g) => ({
              code: g.code,
              productId: g.productId,
              name: g.productName,
              quantity: g.quantity,
              value: g.value,
            })),
            couponCodes: (input.couponCodes ?? []).map((c) => c.trim().toUpperCase()),
          }
        : null;
    const guardHold = verdict.needsApproval;
    // A configured approval workflow, if one applies, owns this quote's approval; otherwise the
    // old margin-floor check does, exactly as before.
    const approvalRequest = {
      companyId,
      trigger: 'sales_quote.submitted',
      branchId: branch.id,
      requestedBy: userId,
      amount: totalAmount,
      snapshot: {
        discountPercent: Math.max(0, ...input.lines.map((l) => l.discountPercent)),
        quoteDiscountPercent: input.discountPercent,
        marginPercent: Math.round(grossMarginPercent * 1000) / 1000,
        belowFloor,
        belowPriceFloor: verdict.belowFloor,
        floorShortfallPercent: verdict.largestShortfallPercent,
        overridePercent: verdict.largestOverridePercent,
        overrideOverLimit: verdict.overOverrideLimit,
        customer: { id: input.customerId || null },
      },
    };
    const byWorkflow = await getContainer().approvals.wouldRequire({
      ...approvalRequest,
      documentId: id ?? 'new',
    });
    const held = belowFloor || guardHold;
    const approvalStatus = byWorkflow || held ? 'pending' : 'not_required';
    const status: QuoteStatus = byWorkflow || held ? 'pending_approval' : 'draft';
    const deliveryAddress = input.deliveryAddress ?? {};
    const header = {
      companyId,
      branchId: branch.id,
      customerId: input.customerId || null,
      contactEmails: contactEmailsOf(input.contactEmails),
      templateId: sourceTemplate?.id ?? null,
      templateName: sourceTemplate?.name ?? null,
      quoteNumber: existingNumber ?? '',
      status,
      customerName,
      customerEmail: input.customerEmail?.trim().toLowerCase() || null,
      customerPhone: input.customerPhone?.trim() || null,
      billingAddress: input.billingAddress ?? {},
      deliveryAddress,
      currency: input.currency.trim().toUpperCase(),
      subtotal: subtotal.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      discountAmount: discountAmount.toFixed(2),
      quoteDiscountPercent: input.discountPercent.toFixed(3),
      shippingFee: shippingFee.toFixed(2),
      totalAmount: totalAmount.toFixed(2),
      totalCost: totalCost.toFixed(2),
      grossProfit: grossProfit.toFixed(2),
      grossMarginPercent: grossMarginPercent.toFixed(3),
      minimumMarginPercent: minimumMarginPercent.toFixed(3),
      approvalStatus,
      couponCodes: (input.couponCodes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean),
      discounts: discountSummary,
      approvalManagedBy: byWorkflow ? 'workflow' : null,
      paymentMethod: input.paymentMethod,
      paymentTerms: input.paymentTerms?.trim() || null,
      showBillingAddress: input.showBillingAddress !== false,
      paymentDetails: input.paymentDetails?.trim() || null,
      termsAndConditions: input.termsAndConditions?.trim() || null,
      validUntil: input.validUntil ? new Date(`${input.validUntil}T23:59:59`) : null,
      customerReference: input.customerReference?.trim() || null,
      neededOn: /^\d{4}-\d{2}-\d{2}$/.test(input.neededOn ?? '') ? (input.neededOn ?? null) : null,
      publicNotes: input.publicNotes?.trim() || null,
      internalNotes: input.internalNotes?.trim() || null,
      updatedAt: now,
    };

    const saved = await drizzleDb.transaction(async (tx) => {
      let quote: SalesQuoteRow;
      if (existing) {
        const [updated] = await tx
          .update(salesQuotes)
          .set({
            ...header,
            status: existing.status === 'approved' && !held && !byWorkflow ? 'approved' : status,
          })
          .where(eq(salesQuotes.id, existing.id))
          .returning();
        if (!updated) throw new Error('Quote was changed by another user. Refresh and try again.');
        quote = updated;
        await tx.delete(salesQuoteLines).where(eq(salesQuoteLines.quoteId, quote.id));
        await tx.delete(salesQuoteSections).where(eq(salesQuoteSections.quoteId, quote.id));
      } else {
        const quoteId = randomUUID();
        // A proforma invoice raised on its own takes its number from the proforma series, once, here: the same number is its quote number.
        const series = kind === 'proforma' ? 'proforma_invoice' : 'sales_quote';
        const { number } = await getContainer().numbering.assign(
          series,
          {
            companyId,
            branchId: header.branchId,
            date: businessDate(),
            document: { kind: series, id: quoteId },
            actor: { type: 'user', id: userId },
          },
          tx,
        );
        const [created] = await tx
          .insert(salesQuotes)
          .values({ ...header, id: quoteId, quoteNumber: number, createdBy: userId, source: input.source ?? 'staff', documentKind: kind })
          .returning();
        quote = created!;
      }
      if (sections.length) {
        await tx.insert(salesQuoteSections).values(
          sections.map((section, index) => ({
            id: section.id,
            quoteId: quote.id,
            sectionNumber: (index + 1) * 10000,
            title: section.title.trim(),
            description: section.description?.trim() || null,
            showLines: section.showLines === true,
            fromTemplate: section.fromTemplate === true,
            sectionTemplateId: section.sectionTemplateId || null,
            sectionTemplateName: section.sectionTemplateId
              ? (sectionTemplates.get(section.sectionTemplateId)?.name ?? null)
              : null,
          })),
        );
      }
      await tx
        .insert(salesQuoteLines)
        .values([...lines, ...giftRows].map((line) => ({ ...line, quoteId: quote.id })));
      // Whatever was being approved is not what is saved now: close it out, then ask afresh.
      if (existing) {
        await getContainer().approvals.supersedePending(
          companyId,
          'sales_quote',
          quote.id,
          { userId },
          'The quote was edited.',
          tx,
          // Edited so that no workflow applies any more: an earlier refusal no longer matters.
          !byWorkflow,
        );
      }
      if (byWorkflow) {
        const outcome = await getContainer().approvals.submit(
          { ...approvalRequest, documentId: quote.id },
          tx,
        );
        if (!outcome.required) {
          // Nothing applies after all (the rules changed a moment ago): fall back to the margin check.
          await tx
            .update(salesQuotes)
            .set({
              approvalManagedBy: null,
              approvalStatus: held ? 'pending' : 'not_required',
              status: held ? 'pending_approval' : 'draft',
            })
            .where(eq(salesQuotes.id, quote.id));
        }
      }
      await tx.insert(salesQuoteEvents).values({
        quoteId: quote.id,
        eventType: existing ? 'updated' : 'created',
        actorId: userId,
        details: {
          status,
          grossMarginPercent: Number(grossMarginPercent.toFixed(3)),
          minimumMarginPercent,
          approvalRequired: held || byWorkflow,
          approvalByWorkflow: byWorkflow,
        },
      });
      const changedTemplate =
        existing != null && (existing.templateId ?? null) !== (sourceTemplate?.id ?? null);
      if (changedTemplate) {
        await tx.insert(salesQuoteEvents).values({
          quoteId: quote.id,
          eventType: 'template_changed',
          actorId: userId,
          details: {
            fromTemplateId: existing.templateId,
            fromTemplateName: existing.templateName,
            toTemplateId: sourceTemplate?.id ?? null,
            toTemplateName: sourceTemplate?.name ?? null,
          },
        });
      }
      // Section templates: a use is counted for each section made from one that the quote did not
      // already have, and a change is recorded. Sections are matched by template, not by id, since
      // the editor gives sections new ids each time a quote is opened.
      const before = new Map<string, number>();
      for (const section of existing?.sections ?? []) {
        if (section.sectionTemplateId)
          before.set(section.sectionTemplateId, (before.get(section.sectionTemplateId) ?? 0) + 1);
      }
      const after = new Map<string, number>();
      for (const section of sections) {
        if (section.sectionTemplateId)
          after.set(section.sectionTemplateId, (after.get(section.sectionTemplateId) ?? 0) + 1);
      }
      const added = [...after].flatMap(([templateId, n]) =>
        Array<string>(Math.max(0, n - (before.get(templateId) ?? 0))).fill(templateId),
      );
      const removed = [...before].flatMap(([templateId, n]) =>
        Array<string>(Math.max(0, n - (after.get(templateId) ?? 0))).fill(templateId),
      );
      if (existing && (added.length > 0 || removed.length > 0)) {
        const nameOf = (templateId: string) =>
          sectionTemplates.get(templateId)?.name ??
          existing.sections.find((section) => section.sectionTemplateId === templateId)
            ?.sectionTemplateName ??
          null;
        await tx.insert(salesQuoteEvents).values({
          quoteId: quote.id,
          eventType: 'section_templates_changed',
          actorId: userId,
          details: {
            added: added.map((templateId) => ({ id: templateId, name: nameOf(templateId) })),
            removed: removed.map((templateId) => ({ id: templateId, name: nameOf(templateId) })),
          },
        });
      }
      for (const templateId of added) {
        await tx
          .update(salesSectionTemplates)
          .set({ usageCount: sql`${salesSectionTemplates.usageCount} + 1` })
          .where(eq(salesSectionTemplates.id, templateId));
        await tx.insert(salesSectionTemplateEvents).values({
          templateId,
          eventType: 'used',
          actorId: userId,
          details: { quoteId: quote.id, quoteNumber: quote.quoteNumber },
        });
      }
      // A template is used when a quote is made from it, or switched to it.
      if (sourceTemplate && (!existing || changedTemplate)) {
        await tx
          .update(salesQuoteTemplates)
          .set({ usageCount: sql`${salesQuoteTemplates.usageCount} + 1`, updatedAt: now })
          .where(eq(salesQuoteTemplates.id, sourceTemplate.id));
        await tx.insert(salesQuoteTemplateEvents).values({
          templateId: sourceTemplate.id,
          eventType: 'used',
          actorId: userId,
          details: { quoteId: quote.id, quoteNumber: quote.quoteNumber },
        });
      }
      return quote;
    });
    return (await this.get(saved.id))!;
  }

  /** Sends a reopened quote back for approval, as it is now (the same as saving it again). */
  async resubmitApproval(userId: string, id: string): Promise<SalesQuote> {
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    if (quote.approvalStatus !== 'draft' || quote.approvalManagedBy !== 'workflow') {
      throw new Error('This quote is not waiting to be sent for approval again.');
    }
    const margin = num(quote.grossMarginPercent);
    const belowFloor = margin < num(quote.minimumMarginPercent);
    const guardFacts = guardFactsOf(quote.lines);
    const guardHold = guardFacts.belowPriceFloor || guardFacts.overrideOverLimit;
    const request = {
      companyId: quote.companyId,
      trigger: 'sales_quote.submitted',
      branchId: quote.branchId,
      requestedBy: userId,
      amount: num(quote.totalAmount),
      snapshot: {
        discountPercent: Math.max(0, ...quote.lines.map((l) => num(l.discountPercent))),
        quoteDiscountPercent: num(quote.quoteDiscountPercent),
        marginPercent: Math.round(margin * 1000) / 1000,
        belowFloor,
        ...guardFacts,
        customer: { id: quote.customerId },
      },
    };
    const { approvals } = getContainer();
    await withAfterCommit(drizzleDb, async (tx) => {
      const outcome = await approvals.submit({ ...request, documentId: quote.id }, tx);
      const held = outcome.required && !outcome.released;
      if (held) {
        await tx
          .update(salesQuotes)
          .set({ status: 'pending_approval', approvalStatus: 'pending', updatedAt: new Date() })
          .where(eq(salesQuotes.id, quote.id));
      } else if (!outcome.required) {
        // Nothing needs approving any more: fall back to the margin check.
        await tx
          .update(salesQuotes)
          .set({
            approvalManagedBy: null,
            status: belowFloor || guardHold ? 'pending_approval' : 'draft',
            approvalStatus: belowFloor || guardHold ? 'pending' : 'not_required',
            updatedAt: new Date(),
          })
          .where(eq(salesQuotes.id, quote.id));
      }
    });
    await this.event(id, 'approval_resubmitted', userId, {});
    return (await this.get(id))!;
  }

  async approve(userId: string, id: string) {
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    if (quote.status !== 'pending_approval')
      throw new Error('This quote is not awaiting approval.');
    if (quote.approvalManagedBy === 'workflow') {
      throw new Error(
        'This quote is approved through the Approvals inbox, by the approvers set for it.',
      );
    }
    const [updated] = await drizzleDb
      .update(salesQuotes)
      .set({
        status: 'approved',
        approvalStatus: 'approved',
        approvedBy: userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(salesQuotes.id, id), eq(salesQuotes.status, 'pending_approval')))
      .returning();
    if (!updated) throw new Error('Quote state changed. Refresh and try again.');
    await this.event(id, 'approved', userId, { approvedBelowFloor: true });
    return this.get(id);
  }

  async changeStatus(id: string, userId: string, status: 'accepted' | 'rejected' | 'cancelled') {
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    const allowed: Record<typeof status, QuoteStatus[]> = {
      accepted: ['sent'],
      rejected: ['sent'],
      cancelled: ['draft', 'pending_approval', 'approved', 'sent', 'accepted'],
    };
    if (!allowed[status].includes(quote.status as QuoteStatus)) {
      throw new Error(`A ${quote.status} quote cannot be marked ${status}.`);
    }
    const patch = {
      status,
      updatedAt: new Date(),
      ...(status === 'accepted' ? { acceptedAt: new Date() } : {}),
      ...(status === 'rejected' ? { rejectedAt: new Date() } : {}),
    };
    await drizzleDb.update(salesQuotes).set(patch).where(eq(salesQuotes.id, id));
    await this.event(id, status, userId, {});
    // Marked accepted by a person: what it becomes follows the company's setting; nobody is told, as they did it themselves.
    if (status === 'accepted') await this.afterAcceptance(id, userId, { notify: false });
    return this.get(id);
  }

  /** The company's settings for what a quote becomes. A sales invoice is made with its tax invoice, because that is what it is. */
  /**
   * Makes sure the document is on a customer card before anything is made from it, and says which. A document that already has one keeps it.
   * One without (a proforma invoice raised with no one named) is given the card the person chose, or a new one made from the details on the
   * document when they asked for that, or otherwise the walk-in customer. The card exists, with its id, before the sale begins, and the
   * document keeps that id from then on.
   */
  async attachCustomer(userId: string, id: string, who?: QuoteBuyer): Promise<void> {
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    if (quote.customerId !== null || quote.convertedOrderId !== null) return;
    const companyId = quote.companyId;
    const c = getContainer();
    let card: { id: string; name: string; email: string | null; phone: string | null; isActive: boolean; blocked: string } | null;
    let how: 'chosen' | 'from_details' | 'walk_in';
    if (has(who?.customerId)) {
      card = await c.customers.byId(companyId, who.customerId);
      if (card === null) throw new Error('That customer could not be found.');
      how = 'chosen';
    } else if (who?.fromDetails === true) {
      if (!has(quote.customerName)) throw new Error('Name the customer on the document, or choose one, before converting it.');
      card = await this.newCustomerFor(companyId, quote);
      how = 'from_details';
    } else {
      card = await c.customers.byId(companyId, await c.cashSales.walkIn(companyId));
      how = 'walk_in';
    }
    if (card === null) throw new Error('That customer could not be found.');
    if (!card.isActive || card.blocked === 'invoice' || card.blocked === 'all') throw new Error(`${card.name} cannot be sold to.`);
    // The card is the customer from here on: the document shows its details, whatever was typed before.
    await drizzleDb
      .update(salesQuotes)
      .set(how === 'from_details' ? { customerId: card.id, updatedAt: new Date() } : { customerId: card.id, customerName: card.name, customerEmail: card.email, customerPhone: card.phone, updatedAt: new Date() })
      .where(and(eq(salesQuotes.id, id), sql`${salesQuotes.customerId} IS NULL`));
    await this.event(id, 'customer_attached', userId, { customerId: card.id, how });
  }

  private async sellingFor(target: 'sales_order' | 'sales_invoice' | 'credit_sale') {
    const settings = await getContainer().sellingSettings.get((await getContainer().companySettings.ensureSeeded()).id, target);
    return target === 'sales_invoice' ? { ...settings, invoice: 'with_document' as const } : settings;
  }

  /**
   * Converts a quote into the document the person chose. A quote that is only sent is accepted on the customer's behalf first (a customer
   * who says yes on the phone), which is what marking it accepted does. A cash sale is taken in the person's open shift with the payment
   * they enter; the others are placed as the company's settings for them say.
   */
  async convert(userId: string, id: string, target: QuoteTarget, payment?: QuoteCashPayment, who?: QuoteBuyer): Promise<QuoteConversion> {
    await this.attachCustomer(userId, id, who);
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    // A quote that is only sent is accepted on the customer's behalf (a customer who says yes on the phone). A proforma invoice has no
    // customer link to answer: the person who converts it is the customer's yes (they have paid or agreed).
    const acceptable = quote.documentKind === 'proforma' ? ['draft', 'approved', 'sent'] : ['sent'];
    if (quote.convertedOrderId === null && acceptable.includes(quote.status) && !['pending', 'rejected', 'draft'].includes(quote.approvalStatus)) {
      const [accepted] = await drizzleDb
        .update(salesQuotes)
        .set({ status: 'accepted', acceptedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(salesQuotes.id, id), inArray(salesQuotes.status, acceptable)))
        .returning({ id: salesQuotes.id });
      if (accepted !== undefined) await this.event(id, 'accepted', userId, { source: quote.documentKind === 'proforma' ? 'proforma_conversion' : 'staff_conversion', target });
    }
    const company = await getContainer().companySettings.ensureSeeded();
    if (target === 'cash_sale') return await this.convertToCashSale(userId, id, company.id, payment);
    const order = await this.convertToOrder(userId, id, target);
    if (!order) throw new Error('The order could not be found after it was made.');
    const docs = await getContainer().orderDocuments.of(company.id, order.id);
    return {
      target,
      orderId: order.id,
      orderNumber: order.orderNumber,
      invoiceNumber: docs?.invoices.find((i) => i.type === 'tax_invoice')?.number ?? null,
      waitingForApproval: order.approvalStatus === 'pending',
      receipt: null,
    };
  }

  /** The cash sale a quote becomes: paid now, in the person's open shift, at the quote's prices. The same quote always finds the same sale, so a retry never sells twice. */
  private async convertToCashSale(userId: string, id: string, companyId: string, payment: QuoteCashPayment | undefined): Promise<QuoteConversion> {
    if (payment === undefined || payment.tenders.length === 0) throw new Error('Choose how the customer pays.');
    let quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    if (quote.convertedOrderId !== null) {
      const done = await getContainer().orders.getById(quote.convertedOrderId);
      if (done) return { target: 'cash_sale', orderId: done.id, orderNumber: done.orderNumber, invoiceNumber: null, waitingForApproval: false, receipt: null };
    }
    if (quote.status === 'converting') {
      if (Date.now() - quote.updatedAt.getTime() < 10 * 60 * 1000) throw new Error('This quote is already being converted. Refresh the quote in a few minutes.');
      await drizzleDb.update(salesQuotes).set({ status: 'accepted', updatedAt: new Date() }).where(and(eq(salesQuotes.id, id), eq(salesQuotes.status, 'converting')));
      quote = (await this.get(id))!;
    }
    if (quote.status !== 'accepted') throw new Error('Only accepted quotes can be converted.');
    if (quote.validUntil && quote.validUntil < new Date()) throw new Error('This quote has expired.');
    if (num(quote.shippingFee) > 0) throw new Error('This quote includes a delivery charge. A cash sale is taken at the counter with no delivery.');
    const { storedLines, quotedItems, quotedTotals } = await this.orderInputsOf(quote);
    const [claimed] = await drizzleDb
      .update(salesQuotes)
      .set({ status: 'converting', updatedAt: new Date() })
      .where(and(eq(salesQuotes.id, id), eq(salesQuotes.status, 'accepted'), sql`${salesQuotes.convertedOrderId} IS NULL`))
      .returning({ id: salesQuotes.id });
    if (!claimed) throw new Error('The quote is already being processed. Refresh to see its latest status.');
    try {
      const c = getContainer();
      const who = { userId, branchId: await c.salesOrders.branchOf(userId) };
      const result = await c.cashSales.complete(companyId, who, {
        customerId: quote.customerId,
        lines: storedLines,
        tenders: payment.tenders,
        saleKey: conversionKey(id, (text) => createHash('sha256').update(text).digest('hex')),
        fromQuote: { quoteId: id, quotedItems, quotedTotals },
      });
      if (!result.ok) {
        // The sale was rung up but not paid: the same button finds it again and finishes the payment, once.
        if (result.unfinished !== undefined) throw new Error('The sale was rung up but its payment could not be recorded just now. Press the button again to finish it: nothing will be counted twice.');
        throw new Error(result.error);
      }
      await drizzleDb.update(salesQuotes).set({ status: 'converted', convertedOrderId: result.sale.orderId, updatedAt: new Date() }).where(eq(salesQuotes.id, id));
      await this.event(id, 'converted', userId, { orderId: result.sale.orderId, orderNumber: result.sale.orderNumber, target: 'cash_sale', receipt: result.sale.receiptNumber });
      return { target: 'cash_sale', orderId: result.sale.orderId, orderNumber: result.sale.orderNumber, invoiceNumber: result.sale.receiptNumber, waitingForApproval: false, receipt: { total: result.sale.total, changeDue: result.sale.changeDue, tenders: result.sale.tenders.map((t) => ({ label: t.label, applied: t.applied })), ...(result.sale.warning === undefined ? {} : { warning: result.sale.warning }) } };
    } catch (error) {
      await drizzleDb.update(salesQuotes).set({ status: 'accepted', updatedAt: new Date() }).where(and(eq(salesQuotes.id, id), eq(salesQuotes.status, 'converting')));
      throw error;
    }
  }

  /**
   * What a conversion works from: the quote's lines merged for an order, the package choices found again (a part the package no longer
   * offers stops the conversion and is named), the quoted prices that stand, and the same lines as a counter sale reads them.
   */
  private async orderInputsOf(quote: SalesQuote) {
    // A product quoted as a kit that has stopped being one would be sold as an ordinary product from its own stock. Refuse.
    const kitLines = quote.lines.filter((line) => line.priceTrace?.quotedAsKit !== undefined);
    if (kitLines.length > 0) {
      const now = await getContainer().kits.forProducts(
        (await getContainer().companySettings.ensureSeeded()).id,
        kitLines.flatMap((line) => (line.productId === null ? [] : [line.productId])),
        { fresh: true },
      );
      const gone = kitLines.find((line) => line.productId === null || !now.has(line.productId));
      if (gone !== undefined)
        throw new Error(`${gone.description} was a kit when this quote was made and is not one now. Please make the quote again.`);
    }
    const orderLines = mergeLinesForOrder(quote.lines);
    // Package lines: the quote's choices and price stand, found again by slot name and part. A part the package no longer offers stops
    // the conversion and is named, so the quote can be changed.
    const packageLines = orderLines.flatMap((line, index) => (line.priceTrace?.quotedAsPackage === undefined || line.productId === null ? [] : [{ index, productId: line.productId, stored: line.priceTrace.quotedAsPackage.picks, note: line.priceTrace.quotedAsPackage.note ?? '' }]));
    const resolved = await getContainer().packageOrders.resolve((await getContainer().companySettings.ensureSeeded()).id, packageLines);
    if (!resolved.ok) throw new Error(resolved.error);
    const items = orderLines.map((line, index) => {
      const at = packageLines.findIndex((p) => p.index === index);
      const picks = at < 0 ? undefined : resolved.picks[at];
      return {
        productId: line.productId ?? '',
        quantity: num(line.quantity),
        ...(picks === undefined ? {} : { package: { picks, ...(packageLines[at]?.note === undefined || packageLines[at]?.note === '' ? {} : { note: packageLines[at]?.note }) } }),
      };
    });
    if (items.some((line) => !line.productId))
      throw new Error('A quoted product was removed from the catalog and cannot be converted.');
    const quotedItems = orderLines.map((line) => ({
          productId: line.productId!,
          quantity: num(line.quantity),
          productName: line.description,
          sku: line.sku,
          lineAmount: num(line.lineAmount),
          taxRate: num(line.taxRate),
          isTaxInclusive: line.isTaxInclusive,
          priceTrace: line.priceTrace ?? null,
          isGift: line.isGift,
          unitId: line.unitId,
          unitCode: line.unitCode,
          enteredQuantity: line.enteredQuantity,
          qtyPerUnit: line.qtyPerUnit,
          enteredUnitPrice: line.enteredUnitPrice === null ? null : Number(line.enteredUnitPrice),
        }));
    const quotedTotals = {
          subtotal: num(quote.subtotal),
          tax: num(quote.taxAmount),
          shippingFee: num(quote.shippingFee),
          totalAmount: num(quote.totalAmount),
        };
    // The same lines as a counter sale reads them: the choices as the quote stored them, found again by the sale itself.
    const storedLines = orderLines.map((line, index) => {
      const at = packageLines.findIndex((p) => p.index === index);
      const entry = at < 0 ? undefined : packageLines[at];
      return { productId: line.productId ?? '', quantity: num(line.quantity), ...(entry === undefined ? {} : { package: { picks: entry.stored, note: entry.note } }) };
    });
    return { orderLines, items, quotedItems, quotedTotals, storedLines };
  }

  /**
   * Makes the sales order, sales invoice or credit sale a quote becomes. The quote's own prices stand; the document then behaves as the
   * company's settings for its kind say (stock, credit, approval, when the tax invoice is made), as if staff had entered it.
   */
  async convertToOrder(userId: string, id: string, target: 'sales_order' | 'sales_invoice' | 'credit_sale' = 'sales_order') {
    let quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    if (quote.convertedOrderId) return getContainer().orders.getById(quote.convertedOrderId);
    const orderId = `ord_quote_${quote.id}`;
    const alreadyCreatedOrder = await getContainer().orders.getById(orderId);
    if (alreadyCreatedOrder) {
      await drizzleDb
        .update(salesQuotes)
        .set({
          status: 'converted',
          convertedOrderId: alreadyCreatedOrder.id,
          updatedAt: new Date(),
        })
        .where(eq(salesQuotes.id, id));
      await this.event(id, 'converted', userId, {
        orderId: alreadyCreatedOrder.id,
        orderNumber: alreadyCreatedOrder.orderNumber,
        recovered: true,
      });
      return alreadyCreatedOrder;
    }
    if (quote.status === 'converting') {
      if (Date.now() - quote.updatedAt.getTime() < 10 * 60 * 1000) {
        throw new Error(
          'This quote is already being converted. Refresh the quote in a few minutes.',
        );
      }
      await drizzleDb
        .update(salesQuotes)
        .set({ status: 'accepted', updatedAt: new Date() })
        .where(and(eq(salesQuotes.id, id), eq(salesQuotes.status, 'converting')));
      quote = (await this.get(id))!;
    }
    if (quote.status !== 'accepted')
      throw new Error('Only accepted quotes can be converted to orders.');
    if (quote.customerId === null) throw new Error('This document is not on a customer yet. Choose the customer, or the walk-in customer, when you convert it.');
    if (quote.validUntil && quote.validUntil < new Date())
      throw new Error('This quote has expired.');
    const address = quote.deliveryAddress;
    if (!address.street || !address.city || !address.countyOrState || !address.country) {
      throw new Error('Add a complete delivery address to the quote before converting it.');
    }
    const { items, quotedItems, quotedTotals } = await this.orderInputsOf(quote);
    const [claimed] = await drizzleDb
      .update(salesQuotes)
      .set({ status: 'converting', updatedAt: new Date() })
      .where(
        and(
          eq(salesQuotes.id, id),
          eq(salesQuotes.status, 'accepted'),
          sql`${salesQuotes.convertedOrderId} IS NULL`,
        ),
      )
      .returning({ id: salesQuotes.id });
    if (!claimed)
      throw new Error('The quote is already being processed. Refresh to see its latest status.');

    try {
      const result = await OrderWriteService.createOrder({
        orderId,
        // The order is numbered by the sales order series, once: its id is fixed, so a retried
        // conversion gets the same number back.
        // A quote only ever has a proforma; signing starts once it is a sales order (or, when chosen, a sales invoice).
        salesModule: target === 'sales_invoice' ? 'sales_invoice' : 'sales_order',
        // The order keeps the quote it came from, so it can show where it started.
        sourceQuoteId: id,
        // How a sales order behaves for the company (credit check, credit days, approval): the same as one entered by staff.
        selling: await this.sellingFor(target),
        // Staff placing it: approvals (if configured) are asked on their behalf.
        requestedBy: userId,
        userId: quote.customerId,
        // The sale is booked to the customer the quote is for, not to whoever the quote's email or phone happen to match.
        customerId: quote.customerId,
        branchId: quote.branchId,
        customerName: quote.customerName,
        customerEmail: quote.customerEmail ?? '',
        customerPhone: quote.customerPhone ?? '',
        shippingAddress: {
          street: address.street,
          city: address.city,
          countyOrState: address.countyOrState,
          postalCode: address.postalCode,
          country: address.country,
        },
        items,
        ...(quote.neededOn === null ? {} : { fulfilmentDate: quote.neededOn }),
        quotedItems,
        quotedTotals,
        currency: quote.currency,
        // A credit sale is on the customer's account; the others keep how the quote said they would pay.
        paymentMethod: target === 'credit_sale' ? 'on_account' : (quote.paymentMethod as PaymentProvider),
        // The quote's price stands. What its discounts used is recorded against the order.
        discountApplications:
          (quote.discounts as { applications?: RuleApplication[] } | null)?.applications ?? [],
        discountSummary: quote.discounts ?? undefined,
      });
      if (!result.success || !result.order)
        throw new Error(result.error || 'Could not convert quote to an order.');
      await drizzleDb
        .update(salesQuotes)
        .set({ status: 'converted', convertedOrderId: result.order.id, updatedAt: new Date() })
        .where(eq(salesQuotes.id, id));
      await this.event(id, 'converted', userId, {
        orderId: result.order.id,
        orderNumber: result.order.orderNumber,
        target,
      });
      return result.order;
    } catch (error) {
      await drizzleDb
        .update(salesQuotes)
        .set({ status: 'accepted', updatedAt: new Date() })
        .where(and(eq(salesQuotes.id, id), eq(salesQuotes.status, 'converting')));
      throw error;
    }
  }

  async send(userId: string, id: string, printing?: (quoteNumber: string) => Promise<PrintOptions>) {
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    if (quote.documentKind === 'proforma') throw new Error('A proforma invoice is emailed from the Proforma invoices screen, not as a quotation.');
    if (!['draft', 'approved'].includes(quote.status))
      throw new Error('Only draft or approved quotes can be sent.');
    if (quote.approvalStatus === 'pending')
      throw new Error('This quote needs approval before it can be sent.');
    if (quote.approvalStatus === 'rejected')
      throw new Error(
        'Approval for this quote was refused. Reopen it from My requests, change it, and send it for approval again.',
      );
    if (quote.approvalStatus === 'draft')
      throw new Error('Send this quote for approval again before it can be sent to the customer.');
    if (quote.validUntil && quote.validUntil < new Date())
      throw new Error('This quote has expired.');
    const [company, companySettings] = await Promise.all([
      getContainer().companySettings.getProfile(),
      getContainer().companySettings.ensureSeeded(),
    ]);
    // Who it is written to, copied, blind-copied and answered by is the company's own setting (Settings, Email routing); with none, it goes to the customer.
    const route = await getContainer().emailRoutes.resolve(companySettings.id, 'quote_sent', {
      customerEmail: quote.customerEmail,
      actorUserId: UUID_TEXT.test(userId) ? userId : null,
      ownerUserId: quote.createdBy !== null && UUID_TEXT.test(quote.createdBy) ? quote.createdBy : null,
    });
    if (!route.send) throw new Error(route.reason === 'This email is switched off.' ? 'Emailing quotes is switched off in Settings, Email routing.' : 'Add a customer email before sending this quote.');
    const token = randomBytes(32).toString('hex');
    const baseUrl =
      companySettings.publicBaseUrl?.replace(/\/$/, '') ||
      process.env.APP_URL?.replace(/\/$/, '') ||
      process.env.NEXTAUTH_URL?.replace(/\/$/, '') ||
      '';
    const acceptUrl = baseUrl ? `${baseUrl}/quote/${token}` : '';
    const contacts = await this.contactsOf(quote);
    const pdf = await this.renderPdf(quote, company, contacts, printing);
    const message = await composeEmail({
      key: 'quote_sent',
      vars: {
        tradingName: company.tradingName,
        quoteNumber: quote.quoteNumber,
        currency: quote.currency,
        total: num(quote.totalAmount).toFixed(2),
        validUntil: quote.validUntil === null ? '' : quote.validUntil.toLocaleDateString('en-GB', { timeZone: businessTimeZone() }),
        notes: has(quote.publicNotes) ? quote.publicNotes : '',
        contacts: contacts.join(', '),
        acceptUrl,
      },
      actionUrl: acceptUrl,
    });
    const sent = await getContainer().email.send({
      ...addressing(route),
      ...message,
      sender: { name: company.tradingName, address: company.email },
      attachments: [
        { filename: `${quote.quoteNumber}.pdf`, content: pdf, contentType: 'application/pdf' },
      ],
    });
    await drizzleDb
      .update(salesQuotes)
      .set({
        status: 'sent',
        sentAt: new Date(),
        sentBy: userId,
        shareTokenHash: tokenHash(token),
        updatedAt: new Date(),
      })
      .where(eq(salesQuotes.id, id));
    await this.event(id, 'sent', userId, {
      recipient: route.to.join(', '),
      ...(route.cc.length === 0 ? {} : { cc: route.cc.join(', ') }),
      ...(route.bcc.length === 0 ? {} : { bcc: route.bcc.join(', ') }),
      messageId: sent.messageId ?? null,
    });
    return this.get(id);
  }

  async generatePdf(id: string, printing?: (quoteNumber: string) => Promise<PrintOptions>) {
    const quote = await this.get(id);
    if (!quote) throw new Error('Quote not found.');
    const company = await getContainer().companySettings.getProfile();
    const pdf = await this.renderPdf(quote, company, await this.contactsOf(quote), printing);
    // A quote only has a proforma, which is never signed. It still goes through the signing
    // service so the log records that it was considered and why it was not signed. Not
    // awaited: the PDF must not wait on bookkeeping.
    void getContainer()
      .kraSigning.processQuoteProforma(quote.id)
      .catch((error: unknown) => console.error('[kra-signing] hook failed', error));
    return { filename: `${quote.quoteNumber}.pdf`, pdfBase64: pdf.toString('base64') };
  }

  /** The business emails the customer is told to write to: the company's choice for this kind of quote (Settings, Email routing), or the quote's own. */
  private async contactsOf(quote: { source: string; contactEmails: unknown; createdBy: string | null; customerEmail: string | null }): Promise<string[]> {
    return await getContainer().emailRoutes.quoteContacts((await getContainer().companySettings.ensureSeeded()).id, quote);
  }

  private async renderPdf(quote: SalesQuote, profile: CompanyProfile, contacts: string[], printing?: (quoteNumber: string) => Promise<PrintOptions>) {
    const company = contacts.length === 0 ? profile : { ...profile, email: contacts.join(', ') };
    const options = printing === undefined ? undefined : await printing(quote.quoteNumber);
    return getContainer().invoicePdf.generate({
      documentType: 'sales_quote',
      invoiceNumber: quote.quoteNumber,
      issuedAt: new Date().toISOString(),
      orderId: quote.id,
      orderNumber: quote.quoteNumber,
      currency: quote.currency,
      company,
      customer: {
        name: quote.customerName,
        email: quote.customerEmail ?? '',
        phone: quote.customerPhone ?? '',
        kraPin: null,
        shippingAddress: {
          street: quote.billingAddress.street ?? '',
          city: quote.billingAddress.city ?? '',
          countyOrState: quote.billingAddress.countyOrState ?? '',
          postalCode: quote.billingAddress.postalCode,
          country: quote.billingAddress.country ?? '',
        },
      },
      items: quotePdfItems(quote),
      subtotal: num(quote.subtotal),
      tax: num(quote.taxAmount),
      taxLabel: 'Tax',
      shippingFee: num(quote.shippingFee),
      totalAmount: num(quote.totalAmount),
      paymentMethod: quote.paymentMethod,
      paymentReference: null,
      paymentStatus: 'unpaid',
      customerReference: quote.customerReference,
      notes: quote.publicNotes,
      showBillingAddress: quote.showBillingAddress,
      billingInformation: quote.showBillingAddress
        ? {
            name: quote.customerName,
            email: quote.customerEmail,
            phone: quote.customerPhone,
            address: [
              quote.billingAddress.street,
              quote.billingAddress.city,
              quote.billingAddress.countyOrState,
              quote.billingAddress.postalCode,
              quote.billingAddress.country,
            ]
              .filter(Boolean)
              .join(', '),
          }
        : null,
      paymentDetails: quote.paymentDetails,
      paymentTerms: quote.paymentTerms,
      termsAndConditions: quote.termsAndConditions,
      validUntil: quote.validUntil?.toLocaleDateString('en-GB', { timeZone: businessTimeZone() }),
    }, options);
  }

  /**
   * The quote a shared link points to, in whatever state it is: open for an answer, answered, expired or no longer available. A link that
   * has been used must still open (a customer who has just accepted, or who opens the email again, is told what became of it, not shown
   * a missing page); only an address that is not a quote link at all is missing.
   */
  async getShared(token: string) {
    if (!/^[a-f0-9]{64}$/i.test(token)) return null;
    const [quote] = await drizzleDb
      .select()
      .from(salesQuotes)
      .where(eq(salesQuotes.shareTokenHash, tokenHash(token)))
      .limit(1);
    if (!quote) return null;
    let status = quote.status;
    if (status === 'sent' && quote.validUntil && quote.validUntil < new Date()) {
      await drizzleDb
        .update(salesQuotes)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(and(eq(salesQuotes.id, quote.id), eq(salesQuotes.status, 'sent')));
      await this.event(quote.id, 'expired', null, { reason: 'valid_until_elapsed' });
      status = 'expired';
    }
    const state = sharedStateOf(status);
    const rawLines = await drizzleDb
      .select({
        sectionId: salesQuoteLines.sectionId,
        sku: salesQuoteLines.sku,
        description: salesQuoteLines.description,
        quantity: salesQuoteLines.quantity,
        unitPrice: salesQuoteLines.unitPrice,
        discountPercent: salesQuoteLines.discountPercent,
        taxRate: salesQuoteLines.taxRate,
        isTaxInclusive: salesQuoteLines.isTaxInclusive,
        lineAmount: salesQuoteLines.lineAmount,
        unitCode: salesQuoteLines.unitCode,
        enteredQuantity: salesQuoteLines.enteredQuantity,
        enteredUnitPrice: salesQuoteLines.enteredUnitPrice,
      })
      .from(salesQuoteLines)
      .where(eq(salesQuoteLines.quoteId, quote.id))
      .orderBy(salesQuoteLines.lineNumber);
    const rawSections = await drizzleDb
      .select({
        id: salesQuoteSections.id,
        title: salesQuoteSections.title,
        description: salesQuoteSections.description,
        showLines: salesQuoteSections.showLines,
      })
      .from(salesQuoteSections)
      .where(eq(salesQuoteSections.quoteId, quote.id))
      .orderBy(salesQuoteSections.sectionNumber);
    const sections = rawSections;
    const lines = rawLines;
    const company = await getContainer().companySettings.getProfile();
    const contacts = await this.contactsOf(quote);
    return {
      quoteNumber: quote.quoteNumber,
      status,
      /** What the page shows: waiting for an answer, accepted, declined, expired, or no longer available. */
      state,
      respondedAt: ({ accepted: quote.acceptedAt, rejected: quote.rejectedAt } as Partial<Record<SharedQuoteState, Date | null>>)[state] ?? null,
      customerName: quote.customerName,
      showBillingAddress: quote.showBillingAddress,
      billingAddress: quote.billingAddress,
      currency: quote.currency,
      validUntil: quote.validUntil,
      customerReference: quote.customerReference,
      publicNotes: quote.publicNotes,
      paymentDetails: quote.paymentDetails,
      paymentTerms: quote.paymentTerms,
      termsAndConditions: quote.termsAndConditions,
      subtotal: quote.subtotal,
      taxAmount: quote.taxAmount,
      discountAmount: quote.discountAmount,
      shippingFee: quote.shippingFee,
      totalAmount: quote.totalAmount,
      lines,
      sections,
      company: {
        tradingName: company.tradingName,
        // The emails the company chose to show on this kind of quote (or this quote's own), as a list the page prints.
        email: contacts.length === 0 ? company.email : contacts.join(', '),
        phone: company.phone,
        logoUrl: company.logoUrl,
      },
    };
  }

  /**
   * After a quote is accepted: what the company chose happens (nothing, or a sales order, sales invoice or credit sale), and, when a
   * customer did it, the staff concerned are told how it went. A conversion that cannot be made never undoes the acceptance: the quote
   * stays accepted, the reason is in its history and in the notice, and a person converts it. Nothing here can fail the acceptance.
   */
  private async afterAcceptance(id: string, actor: string, options: { notify: boolean }): Promise<void> {
    const company = await getContainer().companySettings.ensureSeeded();
    const settings = await this.getAcceptance(company.id);
    let outcome: AcceptanceOutcome = { kind: 'waiting' };
    if (settings.onAcceptance !== 'notify') {
      const target = settings.onAcceptance;
      try {
        const order = await this.convertToOrder(actor, id, target);
        const docs = order === null ? null : await getContainer().orderDocuments.of(company.id, order.id);
        outcome = { kind: 'converted', target, number: order?.orderNumber ?? '', invoiceNumber: docs?.invoices.find((i) => i.type === 'tax_invoice')?.number ?? null, waitingForApproval: order?.approvalStatus === 'pending' };
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Order conversion failed';
        await this.event(id, 'order_conversion_failed', actor === 'customer_acceptance' ? null : actor, { error: reason, target });
        outcome = { kind: 'failed', target, reason };
      }
    }
    if (!options.notify) return;
    try {
      const quote = await this.get(id);
      if (!quote) return;
      const profile = await getContainer().companySettings.getProfile();
      const base = company.publicBaseUrl?.replace(/\/$/, '') ?? process.env.APP_URL?.replace(/\/$/, '') ?? process.env.NEXTAUTH_URL?.replace(/\/$/, '') ?? '';
      const results = await getContainer().quoteNotices.send({
        companyId: company.id,
        ownerUserId: quote.createdBy,
        senderUserId: quote.sentBy,
        customerEmail: quote.customerEmail,
        settings,
        sender: { name: profile.tradingName, address: profile.email },
        facts: { quoteNumber: quote.quoteNumber, customerName: quote.customerName, total: String(quote.totalAmount), currency: quote.currency, shop: profile.tradingName, path: '/admin/quotes', link: base === '' ? '' : `${base}/admin/quotes`, outcome },
      });
      await this.event(id, 'staff_notified', null, { channels: results });
    } catch (error) {
      console.error('[quotes] staff were not told that a quote was accepted', id, error);
      await this.event(id, 'staff_notified', null, { channels: [], error: 'The staff could not be told.' }).catch(() => undefined);
    }
  }

  async respondShared(token: string, accepted: boolean) {
    if (!/^[a-f0-9]{64}$/i.test(token)) throw new Error('This quote link is invalid.');
    const [quote] = await drizzleDb
      .select({ id: salesQuotes.id, validUntil: salesQuotes.validUntil })
      .from(salesQuotes)
      .where(and(eq(salesQuotes.shareTokenHash, tokenHash(token)), eq(salesQuotes.status, 'sent')))
      .limit(1);
    if (!quote)
      throw new Error('This quote link is no longer active. Contact the seller for assistance.');
    if (quote.validUntil && quote.validUntil < new Date()) {
      await drizzleDb
        .update(salesQuotes)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(eq(salesQuotes.id, quote.id));
      await this.event(quote.id, 'expired', null, { reason: 'customer_response_after_expiry' });
      throw new Error('This quote has expired. Contact the seller for an updated quote.');
    }
    const nextStatus = accepted ? 'accepted' : 'rejected';
    const [updated] = await drizzleDb
      .update(salesQuotes)
      .set({
        status: nextStatus,
        ...(accepted ? { acceptedAt: new Date() } : { rejectedAt: new Date() }),
        updatedAt: new Date(),
      })
      .where(and(eq(salesQuotes.id, quote.id), eq(salesQuotes.status, 'sent')))
      .returning({ id: salesQuotes.id });
    if (!updated) throw new Error('This quote has already received a response.');
    await this.event(quote.id, nextStatus, null, { source: 'customer_share_link' });
    if (accepted) await this.afterAcceptance(quote.id, 'customer_acceptance', { notify: true });
    return nextStatus;
  }

  private async event(
    quoteId: string,
    eventType: string,
    actorId: string | null,
    details: Record<string, unknown>,
  ) {
    await drizzleDb.insert(salesQuoteEvents).values({ quoteId, eventType, actorId, details });
    await broadcastRealtime('quote_event', { quoteId, type: eventType });
  }

  private async templateEvent(
    templateId: string,
    eventType: string,
    actorId: string | null,
    details: Record<string, unknown>,
  ) {
    await drizzleDb
      .insert(salesQuoteTemplateEvents)
      .values({ templateId, eventType, actorId, details });
  }

  /**
   * What the browser says about the currency and how the quote is paid is checked here: the
   * currency must be enabled, the method must be one we know, and paying on account is only for
   * a customer of this company with a credit account.
   */
  private async assertCurrencyAndPayment(
    companyId: string,
    input: Pick<QuoteInput, 'currency' | 'paymentMethod' | 'customerId'>,
  ) {
    const code = String(input.currency).trim().toUpperCase();
    const [currency] = await drizzleDb
      .select({ isEnabled: currencies.isEnabled })
      .from(currencies)
      .where(eq(currencies.code, code));
    if (currency?.isEnabled !== true) throw new Error('Choose an enabled currency.');
    if (!Object.hasOwn(PAYMENT_METHOD_LABELS, input.paymentMethod)) {
      throw new Error('Choose a valid payment method.');
    }
    if (input.paymentMethod === 'on_account') {
      const customerId = input.customerId ?? null;
      const [customer] =
        customerId === null
          ? []
          : await drizzleDb
              .select({ accountType: customers.accountType })
              .from(customers)
              .where(and(eq(customers.id, customerId), eq(customers.companyId, companyId)));
      if (customer?.accountType !== 'credit') {
        throw new Error('Paying on account needs a customer with a credit account.');
      }
    }
  }

  private assertPercent(value: number, label: string) {
    if (!Number.isFinite(value) || value < 0 || value > 100)
      throw new Error(`${label} must be between 0 and 100%.`);
  }
}
