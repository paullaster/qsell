import { cartonWeightWay } from './shop-units';
import { baseCurrencyOf, COMPANY_CURRENCY_MISSING } from '@/server/domains/currencies/base';
import { cartonLineWeightKg } from '@/lib/unit-prices';
import { isOfferedIn, notOfferedRefusal, offerTypeOfModule } from '@/lib/offered-in';
import { packageAsLineRefusal, packageOnlyRefusal } from '@/lib/package-only';
import { creditDaysFor, manualDiscountOffered, readSellingSettings, stockReleaseFor, type SellingSettings } from '@/server/domains/selling/selling-documents';
import type { RawPick } from '@/server/domains/pricing/domain/packages';
import type { PreparedPackage } from '@/server/domains/pricing/package-order-service';
import { quantityProblem } from '@/lib/unit-rules';
import type { CheckoutRefusal, StageSource } from '@/lib/order-stages';
import { OrderStages, type StageActor } from './stages';
import { basketQuantityProblems } from '@/lib/quantity-limits';
import { priceItemFor } from '@/server/domains/pricing/service';
import { randomUUID } from 'node:crypto';
import type { Order, OrderItem, PaymentProvider } from '@/types/index';
import { computeCheckoutTotals, exactTotals } from '@/lib/checkoutPricing';
import { getContainer } from '@/server/di/container';
import { CatalogService } from '@/server/domains/catalog/service';
import { isSalesChannel } from '@/lib/stock';
import { InventoryReservationService, ONLINE_PAYMENT_METHODS } from '@/server/domains/inventory/reservation-service';
import { broadcastRealtime } from '@/server/realtime';
import { businessDate } from '@/server/kernel/numbering/business-date';
import { refuseNamedBatches } from '@/server/domains/stock/sale-batches';
import { and, eq, inArray } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import { productPackages, productUnits, products as productsTable, unitsOfMeasure } from '@/server/db/drizzle/schema';
import { needsApprovalCheck } from './approval';
import type { PriceResult, PriceTrace, UnitFacts } from '@/server/domains/pricing/domain/types';
import type { GuardLine } from '@/server/domains/pricing/guard-service';
import type {
  GiftLine,
  PricedItem,
  RuleApplication,
} from '@/server/domains/pricing/discount-service';
import { readOptionalEmail } from '@/lib/guest-contact';
import { has, nth, orElse, required } from '@/lib/values';
import { expandKits, KitError } from '@/server/domains/pricing/kit-service';
import { packagingSelectionProblem } from '@/lib/packaging-suggestions';
import { inventoryStockLines } from '@/lib/inventory-kind';
import type { DeliveryMethod } from '@/lib/delivery-methods';
import type { AddressWords } from '@/lib/delivery-zones';
import type { GeoPoint } from '@/lib/geo';
import type { PlanResult } from '@/server/domains/delivery/plan';

/** What one line costs: the quote's own figure, else what the price lists gave, else the standard price. */
export function lineAmounts(
  quoted: { lineAmount: number; quantity: number } | undefined,
  priced: PriceResult | undefined,
  standardPrice: number | null | undefined,
  quantity: number,
): { unitPrice: number; total: number } {
  if (quoted !== undefined) {
    return {
      unitPrice: quoted.lineAmount / (quoted.quantity > 0 ? quoted.quantity : 1),
      total: quoted.lineAmount,
    };
  }
  if (priced !== undefined) {
    const total = priced.lineTotal ?? 0;
    return { unitPrice: total / (quantity > 0 ? quantity : 1), total };
  }
  const unitPrice = standardPrice ?? 0;
  return { unitPrice, total: unitPrice * quantity };
}

/** Who placed an order and from where, for its first event: a shopper at the shop, staff at the till, staff in the office. */
function placedBy(origin: string, customerId: string | null, requestedBy: string | null): { source: StageSource; actor: StageActor } {
  if (origin === 'ecommerce' && requestedBy === null) return { source: 'shop', actor: { type: 'customer', id: customerId } };
  return { source: origin === 'pos_cash_sale' ? 'pos' : 'staff', actor: { type: 'user', id: requestedBy } };
}

/** What the shopper is told when the database refused the order. */
const ORDER_NOT_SAVED = 'We could not place your order just now. Nothing has been charged. Please try again in a moment.';

/** What the shopper is told for a failed order: our own refusal as it is written, a database failure only in general words. */
/** A part's price trace names the made-up id of its package line; it should name the package product. */
function tracedToPackage(trace: PriceTrace | null | undefined, prepared: ReadonlyMap<number, PreparedPackage>): PriceTrace | null {
  if (trace?.kit === undefined) return trace ?? null;
  const line = [...prepared.values()].find((p) => p.kit.productId === trace.kit?.productId);
  return line === undefined ? trace : { ...trace, kit: { ...trace.kit, productId: line.productId, name: line.name } };
}

function refusalMessage(error: unknown, failure: string | null): string {
  if (failure !== null) return ORDER_NOT_SAVED;
  return error instanceof Error ? error.message : 'Customer or dimension assignment failed';
}

/** The whole of a database failure (its message and the reason the database gave), or null when the error is not one. */
function databaseFailure(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const cause = error.cause instanceof Error ? error.cause : null;
  const isDatabase = error.name === 'DrizzleQueryError' || error.message.startsWith('Failed query:') || (cause !== null && 'code' in cause && typeof cause.code === 'string');
  if (!isDatabase) return null;
  const reason = cause === null ? '' : ` | reason: ${cause.message}${'detail' in cause && typeof cause.detail === 'string' ? ` (${cause.detail})` : ''}${'constraint_name' in cause && typeof cause.constraint_name === 'string' ? ` [constraint ${cause.constraint_name}]` : ''}`;
  return `${error.message}${reason}`;
}

/** The short reason a failed order creation is recorded with, from what went wrong. */
function refusalCodeOf(message: string): CheckoutRefusal {
  if (/credit limit/i.test(message)) return 'credit_limit';
  if (/approval/i.test(message)) return 'approval_needed';
  return 'other';
}

export const OrderWriteService = {
  async createOrder(raw: {
    userId?: string | null;
    branchId?: string | null;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    /** The customer's own record, when the buyer is signed in: the price lists meant for them apply. */
    customerId?: string | null;
    /** When the shopper started this checkout, for the order's timeline. */
    checkoutStartedAt?: Date | null;
    /** The number the customer pays from, when it is not the contact number. */
    paymentPhone?: string | null;
    buyerKraPin?: string | null;
    shippingAddress: {
      street: string;
      city: string;
      countyOrState: string;
      postalCode?: string;
      country: string;
    };
    items: { productId: string; quantity: number; /** The batch asked for, by id, for a product followed by batch (checked here: it is this product's, good, unexpired and in stock). */ lotId?: string | null; /** The line is in one of the item's own units (a carton): `quantity` is still in the base unit (what the stock moves), `count` is how many of the unit were asked for, and the writer works out the rest itself (the size of the unit, its price, the exact total). */ unit?: { id: string; count: number }; /** A price typed at the counter for one unit, by someone who may change prices (the caller checks that): it replaces the price list's, within the floors and that person's limit. */ priceOverride?: number; /** A discount typed at the counter (a percentage, or an amount off each unit), by someone who may discount (the caller checks that); the writer checks the company allows it for the branch, then holds the result to the floors and that person's limit. */ manualDiscount?: { kind: 'percent' | 'amount'; value: number }; /** A configurable package: the choices made (ids and counts only), and `quantity` is the servings. */ package?: { picks: RawPick[]; note?: string; groupId?: string } }[];
    quotedItems?: {
      productId: string;
      quantity: number;
      productName: string;
      sku: string;
      lineAmount: number;
      taxRate: number;
      isTaxInclusive: boolean;
      /** Why the quote priced it as it did; carried onto the order line. */
      priceTrace?: PriceTrace | null;
      /** A free gift the quote added, carried across as it was. */
      isGift?: boolean;
      /** The unit the quote line was typed in, carried across as it was. */
      unitId?: string | null;
      unitCode?: string | null;
      enteredQuantity?: number | null;
      qtyPerUnit?: string | null;
      enteredUnitPrice?: number | null;
    }[];
    quotedTotals?: { subtotal: number; tax: number; shippingFee: number; totalAmount: number };
    /**
     * To have the order delivered: how, and where to (a map pin, a written address, or both). The branch that processes it and the
     * charge are decided here on the server, never taken from the caller; the charge becomes the order's shipping fee.
     */
    delivery?: {
      method: DeliveryMethod;
      /** For collection from a branch: the branch the customer chose. It is checked here: it must offer collection and hold the goods. */
      pickupBranchId?: string | null;
      pin?: GeoPoint | null;
      address?: AddressWords;
      /** Who receives it, when that is not the buyer. */
      recipient?: { name: string; phone: string } | null;
      /** Anything the rider should know (the gate, the floor). */
      notes?: string | null;
      /** What delivery cost on the screen the shopper saw (tax included). If the charge worked out now is different, the order is refused so nobody pays an amount they were not shown. */
      expectedCharge?: number | null;
      /** The delivery time the shopper chose. Checked against the slot's rules here; kept with the order and booked when its delivery is made. */
      slot?: { slotId: string; day: string } | null;
    };
    orderId?: string;
    orderNumber?: string;
    /** The date the order is for (`YYYY-MM-DD`) when it has no delivery slot (a staff order, a collection): package rules of notice, days and daily limits count against it. */
    fulfilmentDate?: string;
    /** Left out, the order is in the company's currency (rule 29). */
    currency?: string;
    paymentMethod: PaymentProvider;
    /**
     * The invoicing module this sale belongs to. Defaults to the store. A sale on account is
     * always a credit sale, whatever channel it came through.
     */
    salesModule?: 'ecommerce' | 'sales_order' | 'pos_cash_sale' | 'sales_invoice';
    /**
     * How this kind of sale behaves for the company (Settings, Selling documents): the credit check, what happens over the limit,
     * credit days, approval and discounts. Left out, the order behaves as it always has (the shop, and callers that predate the settings).
     */
    selling?: SellingSettings;
    /** The quote this order is made from; kept on the order so it can show where it came from. */
    sourceQuoteId?: string;
    /** Issue this order's stock from this one place only (a sale made from a van), whatever its channel. */
    fromLocationId?: string;
    /** The till shift a counter sale is rung up in, and the screen's key for this attempt (a retry finds the order made instead of making another). */
    shiftId?: string;
    idempotencyKey?: string;
    /** Looks at the priced order before anything is held or saved: a message refuses it (a counter sale whose payment does not cover the total). */
    checkTotal?: (totals: { subtotal: number; tax: number; totalAmount: number }) => string | null;
    /** Prices the order and stops there: nothing is held, saved or sent. For a screen that shows the total as lines are added. */
    previewOnly?: boolean;
    /** The sale was rung up already (offline at the counter), so where a product is offered is not asked again: the sale is kept and flagged instead. */
    skipOfferedCheck?: boolean;
    /** Hold this one document's stock until it is paid, where its kind allows it (the staff member switched it on). */
    holdUntilPaid?: boolean;
    /**
     * The staff member placing the order. Orders on the sales-order and credit channels are sent
     * for approval when a workflow says so; without one (a shop checkout) they never are.
     */
    requestedBy?: string;
    /**
     * False when the buyer's identity is not proven (a shop guest who typed an email): a registered customer's card is then left as
     * it is, and a credit account cannot be used. Left out for staff and other callers, which are trusted.
     */
    identityVerified?: boolean;
    /** Coupon codes the customer gave. A code that cannot be used refuses the order, saying why. */
    couponCodes?: string[];
    /**
     * For an order made from a quote: the discounts the quote already applied. Their use is
     * recorded with the order; nothing is repriced.
     */
    discountApplications?: RuleApplication[];
    discountSummary?: Record<string, unknown>;
    /** Flat fields (globalDimension1Code) or { global, shortcut } projection */
    dimensionFields?:
      | Record<string, string | null | undefined>
      | {
          global: Record<string, string>;
          shortcut: Record<string, string>;
        };
  }): Promise<{ success: boolean; order?: Order; error?: string; /** Why it was refused, for the checkout attempt's record. */ code?: CheckoutRefusal; /** What a `previewOnly` call priced. */ preview?: { subtotal: number; tax: number; totalAmount: number; lines: { productId: string; quantity: number; unitPrice: number; lineTotal: number; /** Set for a line in a unit (a carton): how many, and what one comes to. */ unit?: { code: string; count: number; unitPrice: number } }[] } }> {
    // A shopper may leave the email out; whatever is given is checked here, not trusted from the browser.
    const contact = readOptionalEmail(raw.customerEmail);
    if (!contact.ok) return { success: false, error: contact.error, code: 'invalid_input' };
    const company = await getContainer().companySettings.ensureSeeded();
    const currency = has(raw.currency) ? raw.currency.trim().toUpperCase() : await baseCurrencyOf(getContainer().db, company.id);
    if (currency === null) return { success: false, error: COMPANY_CURRENCY_MISSING, code: 'other' };
    const params = { ...raw, customerEmail: contact.email, currency };
    // A credit account is charged only for a buyer who has proven who they are (the shop passes `false` for anyone not signed in as
    // that customer; staff and other trusted callers leave it out).
    if (params.paymentMethod === 'on_account' && params.identityVerified === false) {
      return { success: false, error: 'On account is for customers who are signed in with their account email. Please sign in, or choose another way to pay.', code: 'credit_limit' };
    }
    const orderItems: OrderItem[] = [];
    const pricedLines: {
      productId: string;
      quantity: number;
      unitPrice: number;
      taxRate: number;
      isTaxInclusive: boolean;
    }[] = [];

    const catalogProducts = new Map(
      (await CatalogService.getProductsByIds(params.items.map((i) => i.productId))).map((p) => [
        p.id,
        p,
      ]),
    );
    // A line in a unit of the item (a carton): the unit's size and price are read here, never taken from the caller, and the quantity must be
    // exactly the count times the size, so what the stock moves and what the customer is charged cannot disagree.
    const unitFacts = new Map<number, UnitFacts & { count: number }>();
    {
      const asked = params.items.flatMap((item, index) => (item.unit === undefined ? [] : [{ item, index, unit: item.unit }]));
      if (asked.length > 0) {
        const rows = await drizzleDb
          .select({ productId: productUnits.productId, unitId: productUnits.unitId, qty: productUnits.qtyPerBase, price: productUnits.price, code: unitsOfMeasure.code })
          .from(productUnits)
          .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
          .where(inArray(productUnits.productId, asked.map((a) => a.item.productId)));
        for (const { item, index, unit } of asked) {
          const name = catalogProducts.get(item.productId)?.name ?? item.productId;
          const row = rows.find((r) => r.productId === item.productId && r.unitId === unit.id);
          if (row === undefined) return { success: false, error: `"${name}" is not sold in that unit. Choose one of its own units.`, code: 'invalid_quantity' };
          if (item.package !== undefined) return { success: false, error: `"${name}" is a package and is sold in servings, not in units.`, code: 'invalid_quantity' };
          const size = Number(row.qty);
          if (!(unit.count > 0) || Math.abs(unit.count * size - item.quantity) > 1e-6) return { success: false, error: `The quantity of "${name}" does not match the number of ${row.code} asked for.`, code: 'invalid_quantity' };
          unitFacts.set(index, { id: row.unitId, code: row.code, qtyPerBase: size, price: row.price === null ? null : Number(row.price), count: unit.count });
        }
      }
    }
    if ((params.salesModule ?? 'ecommerce') === 'ecommerce') {
      const goods = params.items.flatMap((item) => {
        const product = catalogProducts.get(item.productId);
        return product !== undefined && product.isCheckoutPackaging !== true
          ? [{ productId: item.productId, quantity: item.quantity }]
          : [];
      });
      const selectedPackaging = params.items.flatMap((item) => {
        const product = catalogProducts.get(item.productId);
        return product?.isCheckoutPackaging === true ? [{ productId: item.productId, quantity: item.quantity }] : [];
      });
      if (selectedPackaging.length > 0) {
        const fitRows = await CatalogService.packagingFitsForProducts(goods.map((item) => item.productId));
        const problem = packagingSelectionProblem(goods, selectedPackaging, fitRows.map((fit) => ({
          productId: fit.productId,
          packagingProductId: fit.row.id,
          capacity: Number(fit.capacity),
        })));
        if (problem !== null) return { success: false, error: problem.message, code: problem.code };
      }
    }
    const quotedItems = new Map((params.quotedItems ?? []).map((item) => [item.productId, item]));
    // A package line is matched to its quoted line by position (two lines of one package have different choices and prices).
    const quotedFor = (item: { productId: string; package?: unknown }, index: number) => (item.package === undefined ? quotedItems.get(item.productId) : params.quotedItems?.[index]);

    // A quantity is counted in the product's unit: 2 pieces, 2.5 kg, never 2.5 pieces.
    for (const item of params.items) {
      const prod = catalogProducts.get(item.productId);
      if (prod === undefined) continue;
      const what = `Quantity of "${prod.name}"`;
      const problem =
        item.quantity > 0
          ? quantityProblem(item.quantity, prod.baseUnitDecimals, prod.baseUnitName, what)
          : `${what} must be above zero.`;
      if (problem !== null) return { success: false, error: problem, code: 'invalid_quantity' };
    }

    // The least and most of an item that may be bought are checked for every channel, over the whole document.
    const limitProblems = basketQuantityProblems(
      params.items.flatMap((item) => {
        const prod = catalogProducts.get(item.productId);
        return prod === undefined ? [] : [{ productId: item.productId, quantity: item.quantity, item: prod }];
      }),
    );
    if (limitProblems.length > 0) return { success: false, error: limitProblems.join(' '), code: 'quantity_limit' };

    // Every channel is priced by the pricing engine, the web shop included: what a shopper is shown is priced the same way, so
    // what they see is what they are charged. Discounts and coupons still apply to the staff channels only.
    const channel =
      params.paymentMethod === 'on_account' ? 'credit_sale' : (params.salesModule ?? 'ecommerce');
    const engine = new Map<number, PriceResult>();
    let saleCompanyId: string;
    let saleCustomerId: string | null;
    {
      const { companySettings, pricing } = getContainer();
      const company = await companySettings.ensureSeeded();
      // Prices follow the customer the order carries by id. An email typed on an order never finds a customer or unlocks their prices.
      const known = params.customerId ?? null;
      saleCompanyId = company.id;
      saleCustomerId = known;
      const toPrice: number[] = [];
      params.items.forEach((item, i) => {
        const prod = catalogProducts.get(item.productId);
        if (prod !== undefined && prod.isSellable && quotedFor(item, i) === undefined)
          toPrice.push(i);
      });
      const priced = await pricing.priceLines(
        company.id,
        {
          customerId: known,
          branchId: params.branchId ?? null,
          salesType: channel === 'credit_sale' ? 'credit' : 'cash',
          channel,
        },
        toPrice.map((i) => {
          const item = nth(params.items, i);
          const prod = required(catalogProducts.get(item.productId), 'the product');
          const u = unitFacts.get(i);
          return priceItemFor(prod, item.quantity, u === undefined ? undefined : { id: u.id, code: u.code, qtyPerBase: u.qtyPerBase, price: u.price });
        }),
      );
      toPrice.forEach((i, n) => engine.set(i, nth(priced, n)));
    }

    // Package lines: checked against the package as it is now (choices, stock, who may order, notice, closing time, days), then priced
    // as the base plus what the choices add. The browser's word is only ids and counts.
    const preparedPackages = new Map<number, PreparedPackage>();
    const packageContext = { companyId: saleCompanyId, customerGroupId: await getContainer().pricing.groupFor(saleCompanyId, saleCustomerId), signedIn: saleCustomerId !== null, forDate: params.delivery?.slot?.day ?? params.fulfilmentDate ?? null, now: new Date(), staff: (params.salesModule ?? 'ecommerce') !== 'ecommerce' };
    {
      const wanted = params.items.flatMap((item, index) => (item.package === undefined ? [] : [{ index, productId: item.productId, picks: item.package.picks, servings: item.quantity, ...(item.package.note === undefined ? {} : { note: item.package.note }) }]));
      if (wanted.length > 0) {
        const prepared = await getContainer().packageOrders.prepare(packageContext, wanted);
        if (!prepared.ok) return { success: false, error: prepared.error, code: prepared.code === 'out_of_stock' ? 'stock_short' : prepared.code };
        for (const line of prepared.lines) preparedPackages.set(line.index, line);
      }
    }

    /** Lines whose price was typed at the counter: no promotion is added to them, and they are held to the floors and the person's limit. */
    const changedPrices: { itemIndex: number; productId: string; label: string; quantity: number; taxRate: number; inclusive: boolean; listUnit: number; typed: number; floor: number | null; note: string | null; counter: { kind: 'percent' | 'amount'; value: number; before: number; perUnit: number } | null }[] = [];
    /** What the counter's own discounts come to over the whole order. */
    let manualTotal = 0;
    /** The order lines that are in a unit (a carton), so what one unit came to is worked out again once discounts have been taken. */
    const unitLines: number[] = [];

    /** Lines the price lists priced: discounts apply to them, then they are checked against floors. */
    const guarded: {
      itemIndex: number;
      productId: string;
      label: string;
      quantity: number;
      taxRate: number;
      inclusive: boolean;
      priced: PriceResult;
    }[] = [];

    // A configurable package is built from choices; as a plain line it would sell its base price with no parts (one query for all lines).
    const packagedIds = new Set(
      (await drizzleDb
        .select({ productId: productPackages.productId })
        .from(productPackages)
        .where(and(inArray(productPackages.productId, params.items.map((i) => i.productId)), eq(productPackages.isActive, true)))).map((r) => r.productId),
    );

    // A line may ask for a batch. The ask is a claim: the batch must be this product's, good, unexpired and in stock to sell.
    {
      const asked = params.items.flatMap((i) => (i.lotId === undefined || i.lotId === null || i.lotId === '' ? [] : [{ productId: i.productId, lotId: i.lotId, quantity: i.quantity }]));
      const refusal = await refuseNamedBatches(drizzleDb, saleCompanyId, asked, businessDate(), (params.salesModule ?? 'ecommerce') === 'ecommerce' ? 'shop' : 'staff');
      if (refusal !== null) return { success: false, error: refusal, code: 'invalid_input' };
    }

    for (const [index, item] of params.items.entries()) {
      const prod = catalogProducts.get(item.productId);
      if (prod && packagedIds.has(item.productId) && item.package === undefined) {
        return { success: false, error: packageAsLineRefusal(prod.name), code: 'not_for_sale' };
      }
      if (!prod) {
        return { success: false, error: `Product ID ${item.productId} does not exist.`, code: 'not_found' };
      }
      // A package-only product is sold by its package, never as a line of its own (also not from a quote or by staff).
      if (prod.soldOnlyInPackages === true) {
        return { success: false, error: packageOnlyRefusal(prod.name), code: 'not_for_sale' };
      }
      // Where it is offered: a staff document refuses a product that is not offered in it (an order made from a quote was checked when the quote was).
      const offerType = offerTypeOfModule(params.salesModule, params.paymentMethod === 'on_account');
      if (offerType !== null && params.sourceQuoteId === undefined && params.skipOfferedCheck !== true && !isOfferedIn(prod.offeredIn, offerType)) {
        return { success: false, error: notOfferedRefusal(prod.name, offerType), code: 'not_for_sale' };
      }
      const quoted = quotedFor(item, index);
      if (!prod.isSellable && !quoted) {
        return { success: false, error: `${prod.name} is not sellable and cannot be ordered.`, code: 'not_for_sale' };
      }
      // The web shop sells only what it shows; a staff order or a quote may still sell a product that is kept off the shop.
      if ((params.salesModule ?? 'ecommerce') === 'ecommerce' && !prod.showOnWebShop && !quoted) {
        return { success: false, error: `${prod.name} is not sold in the web shop.`, code: 'not_for_sale' };
      }
      const priced = engine.get(index);
      if (priced && priced.unitPrice == null) {
        return {
          success: false,
          error: `${prod.name} cannot be priced. ${priced.trace.steps.at(-1) ?? ''}`.trim(),
          code: 'cannot_be_priced',
        };
      }
      if (
        !quoted &&
        !priced &&
        (prod.price == null || !Number.isFinite(prod.price) || prod.price <= 0)
      ) {
        return { success: false, error: `${prod.name} has no valid selling price.`, code: 'cannot_be_priced' };
      }
      const base = lineAmounts(
        quoted,
        priced,
        prod.price,
        item.quantity,
      );
      // A line in a unit (a carton): prices and discounts are worked out for one carton, as the person sees them, and the stock still moves in base units.
      const inUnit = quoted === undefined ? unitFacts.get(index) : undefined;
      const scale = inUnit?.qtyPerBase ?? 1;
      const count = inUnit?.count ?? item.quantity;
      // A package serving costs the base price plus what the choices add (or the choices' own prices, added up).
      const chosen = quoted === undefined ? preparedPackages.get(index) : undefined;
      const servingPrice = chosen === undefined ? base.unitPrice : Math.round(((chosen.summedPerServing ?? base.unitPrice + (chosen.addedPerServing ?? 0)) + Number.EPSILON) * 100) / 100;
      const listUnit = inUnit === undefined ? servingPrice : base.total / count;
      // A price typed at the counter by someone who may change prices stands in for the price list's; it is then held to the floors and to that person's limit below.
      const typedPrice = chosen === undefined && quoted === undefined && priced !== undefined ? item.priceOverride : undefined;
      // A discount typed at the counter comes off the price in force (the typed one, else the list's), where the company allows it for this branch.
      const manual = chosen === undefined && quoted === undefined && priced !== undefined ? item.manualDiscount : undefined;
      let typed = typedPrice;
      let discountNote: string | null = null;
      let counter: { kind: 'percent' | 'amount'; value: number; before: number; perUnit: number } | null = null;
      if (manual !== undefined) {
        if (!manualDiscountOffered(params.selling ?? readSellingSettings('pos_cash_sale', null), params.branchId ?? null)) return { success: false, error: 'A discount cannot be offered here. Remove it and try again.', code: 'invalid_input' };
        const start = typedPrice ?? listUnit;
        const off = manual.kind === 'percent' ? Math.round((start * manual.value) / 100 * 100) / 100 : manual.value;
        if (off >= start) return { success: false, error: `The discount on ${prod.name} is as much as the price. Give a smaller discount.`, code: 'invalid_input' };
        typed = Math.round((start - off + Number.EPSILON) * 100) / 100;
        manualTotal += Math.round(off * count * 100) / 100;
        counter = { kind: manual.kind, value: manual.value, before: start, perUnit: off };
        discountNote = `Discount of ${manual.kind === 'percent' ? `${String(manual.value)}%` : manual.value.toFixed(2)} given at the counter: ${start.toFixed(2)} to ${typed.toFixed(2)}.`;
      }
      // What one unit sold comes to, kept per base unit in the order line (a carton at 1,300 is 108.3333 a piece; the total below stays exact).
      const unitPrice = (typed ?? listUnit) / scale;
      const itemTotal = chosen === undefined && typed === undefined ? base.total : Math.round(((typed ?? listUnit) * count + Number.EPSILON) * 100) / 100;
      if (typed !== undefined && priced) {
        changedPrices.push({ itemIndex: orderItems.length, productId: prod.id, label: prod.name, quantity: item.quantity, taxRate: Math.max(0, prod.taxRate ?? 0), inclusive: prod.isTaxInclusive !== false, listUnit: listUnit / scale, typed: typed / scale, floor: priced.trace.floorPrice ?? null, note: discountNote, counter });
      }
      if (inUnit !== undefined) unitLines.push(orderItems.length);
      // Promotions and coupons apply to every channel's price-list lines, the shop's included (price floors stay with the staff channels).
      if (priced && !quoted && typed === undefined) {
        guarded.push({
          itemIndex: orderItems.length,
          productId: prod.id,
          label: prod.name,
          quantity: item.quantity,
          taxRate: Math.max(0, prod.taxRate ?? 0),
          inclusive: prod.isTaxInclusive !== false,
          priced,
        });
      }
      orderItems.push({
        productId: prod.id,
        productName: quoted?.productName ?? prod.name,
        sku: quoted?.sku ?? prod.sku,
        quantity: item.quantity,
        unitPrice,
        totalPrice: itemTotal,
        imageUrl: prod.imageUrl,
        priceTrace: quoted ? (quoted.priceTrace ?? null) : (priced?.trace ?? null),
        isGift: quoted?.isGift,
        // The unit a line was typed in; a line made from the product alone is in its base unit.
        unitId: quoted?.unitId ?? inUnit?.id ?? prod.baseUnitId,
        unitCode: quoted?.unitCode ?? inUnit?.code ?? prod.baseUnitCode,
        enteredQuantity: quoted?.enteredQuantity ?? (inUnit === undefined ? null : count),
        qtyPerUnit: quoted?.qtyPerUnit ?? (inUnit === undefined ? null : String(scale)),
        enteredUnitPrice: quoted?.enteredUnitPrice ?? (inUnit === undefined ? null : Math.round((itemTotal / count + Number.EPSILON) * 100) / 100),
        lotId: item.lotId ?? null,
      });
      pricedLines.push({
        productId: prod.id,
        quantity: item.quantity,
        unitPrice,
        taxRate: quoted?.taxRate ?? prod.taxRate ?? 0,
        isTaxInclusive: quoted?.isTaxInclusive ?? prod.isTaxInclusive !== false,
      });
    }

    // Discounts: line rules, then order rules on what the lines now come to, then coupons. They
    // never take a line below its floor. The explanation of each line records what happened.
    let discountApplications: RuleApplication[] = [...(params.discountApplications ?? [])];
    let discountSummary: Record<string, unknown> | null = params.discountSummary ?? null;
    let gifts: GiftLine[] = [];
    if (params.selling?.discounts === 'not_allowed' && (params.couponCodes ?? []).length > 0) {
      return { success: false, error: 'Coupons are not accepted on this kind of sale.', code: 'coupon_refused' };
    }
    if (guarded.length > 0 && has(saleCompanyId) && params.selling?.discounts !== 'not_allowed') {
      const { discounts } = getContainer();
      const items: PricedItem[] = guarded.map((g) => ({
        productId: g.productId,
        quantity: g.quantity,
        unitPrice: nth(orderItems, g.itemIndex).unitPrice,
        lineTotal: nth(orderItems, g.itemIndex).totalPrice,
        taxRate: g.taxRate,
        lineTaxInclusive: g.inclusive,
        explicitFloorUnit: g.priced.trace.floorPrice ?? null,
        trace: g.priced.trace,
      }));
      const basket = await discounts.evaluate(
        saleCompanyId,
        {
          customerId: saleCustomerId,
          branchId: params.branchId ?? null,
          salesType: channel === 'credit_sale' ? 'credit' : 'cash',
          channel,
          paymentMethod: params.paymentMethod,
        },
        items,
        { couponCodes: params.couponCodes },
      );
      if (basket.couponProblems.length > 0) {
        const bad = nth(basket.couponProblems, 0);
        return { success: false, error: `Coupon ${bad.code}: ${bad.reason}`, code: 'coupon_refused' };
      }
      guarded.forEach((g, n) => {
        const b = nth(basket.lines, n);
        const item = nth(orderItems, g.itemIndex);
        if (b.lineDiscount + b.orderDiscount > 0) {
          item.unitPrice = b.unitPriceAfter;
          item.totalPrice = b.lineTotalAfter;
          nth(pricedLines, g.itemIndex).unitPrice = b.unitPriceAfter;
        }
        if (item.priceTrace && (b.trace.applied.length > 0 || b.trace.considered.length > 0))
          item.priceTrace = { ...item.priceTrace, discounts: b.trace };
      });
      discountApplications = [...discountApplications, ...basket.applications];
      gifts = basket.gifts;
      if (basket.totalDiscount > 0 || gifts.length > 0)
        discountSummary = {
          total: basket.totalDiscount,
          applications: basket.applications,
          couponCodes: (params.couponCodes ?? []).map((c) => c.trim().toUpperCase()),
          order: basket.orderApplied,
          gifts: gifts.map((g) => ({
            code: g.code,
            productId: g.productId,
            name: g.productName,
            quantity: g.quantity,
            value: g.value,
          })),
        };
    }

    for (const at of unitLines) {
      const line = nth(orderItems, at);
      if (line.enteredQuantity != null && line.enteredQuantity > 0) line.enteredUnitPrice = Math.round((line.totalPrice / line.enteredQuantity + Number.EPSILON) * 100) / 100;
    }

    // Price floors. A sale below a floor needs approval (or is refused outright by a "refuse"
    // floor). A till sale cannot wait for anyone, so it is refused. Measured after discounts.
    let floorBreach: { text: string; shortfallPercent: number } | null = null;
    if (guarded.length > 0 && channel !== 'ecommerce') {
      const { companySettings: cs, priceGuard } = getContainer();
      const companyForGuard = await cs.ensureSeeded();
      const guardLines: GuardLine[] = guarded.map((g) => {
        const toNet = (v: number) => (g.inclusive && g.taxRate > 0 ? v / (1 + g.taxRate / 100) : v);
        return {
          productId: g.productId,
          label: g.label,
          quantity: g.quantity,
          netUnit: toNet(nth(orderItems, g.itemIndex).unitPrice),
          explicitFloorNet:
            g.priced.trace.floorPrice != null ? toNet(g.priced.trace.floorPrice) : null,
        };
      });
      const verdict = await priceGuard.assess(
        companyForGuard.id,
        params.requestedBy ?? null,
        guardLines,
      );
      guarded.forEach((g, n) => {
        const item = nth(orderItems, g.itemIndex);
        if (item.priceTrace) item.priceTrace = { ...item.priceTrace, guard: nth(verdict.lines, n) };
      });
      if (verdict.blocked.length > 0) return { success: false, error: nth(verdict.blocked, 0), code: 'approval_needed' };
      if (verdict.belowFloor) {
        const first = required(
          guarded.find((_, n) => nth(verdict.lines, n).belowFloor),
          'the line below its floor',
        );
        const text = `${first.label} is priced below its floor.`;
        if (!needsApprovalCheck(channel, params.requestedBy))
          return {
            success: false,
            error: `${text} A sale at the till cannot wait for approval: change the price list, or sell it as a sales order.`,
            code: 'approval_needed',
          };
        floorBreach = { text, shortfallPercent: verdict.largestShortfallPercent };
      }
    }

    // A price typed at the counter: never under a floor, never further below list than this person is allowed (a till cannot wait for approval).
    if (changedPrices.length > 0) {
      const { companySettings: cs, priceGuard } = getContainer();
      const toNet = (c: (typeof changedPrices)[number], v: number) => (c.inclusive && c.taxRate > 0 ? v / (1 + c.taxRate / 100) : v);
      const verdict = await priceGuard.assess((await cs.ensureSeeded()).id, params.requestedBy ?? null, changedPrices.map((c) => ({ productId: c.productId, label: c.label, quantity: c.quantity, netUnit: toNet(c, c.typed), listNetUnit: toNet(c, c.listUnit), explicitFloorNet: c.floor != null ? toNet(c, c.floor) : null })));
      const names = changedPrices.map((c) => c.label);
      const lowest = (flags: boolean[]) => names.filter((_, n) => flags[n] === true).join(', ');
      if (verdict.belowFloor) return { success: false, error: `The price of ${lowest(verdict.lines.map((l) => l.belowFloor))} is below its floor. Charge at least the floor price.`, code: 'approval_needed' };
      if (verdict.overOverrideLimit) return { success: false, error: `The price of ${lowest(verdict.lines.map((l) => l.overOverrideLimit))} is lower than you may sell it for (at most ${String(verdict.overrideLimitPercent)}% below the list price).`, code: 'approval_needed' };
      changedPrices.forEach((c, n) => {
        const line = nth(orderItems, c.itemIndex);
        line.priceTrace = line.priceTrace === null || line.priceTrace === undefined ? line.priceTrace : { ...line.priceTrace, ...(c.counter === null ? {} : { counterDiscount: c.counter }), steps: [...line.priceTrace.steps, c.note ?? `Price changed at the counter from ${c.listUnit.toFixed(2)} to ${c.typed.toFixed(2)}.`], guard: nth(verdict.lines, n) };
      });
    }

    if (manualTotal > 0) discountSummary = { ...(discountSummary ?? {}), manualTotal };

    // Free gifts a promotion has earned join the order at no charge (stock is held for them too).
    for (const g of gifts) {
      orderItems.push({
        productId: g.productId,
        productName: `${g.productName} (free gift)`,
        sku: g.sku,
        quantity: g.quantity,
        unitPrice: 0,
        totalPrice: 0,
        imageUrl: g.imageUrl,
        isGift: true,
        priceTrace: {
          engineVersion: 1,
          at: new Date().toISOString(),
          inputs: { productId: g.productId, quantity: g.quantity, currency: params.currency },
          candidates: [],
          steps: [`A free gift from ${g.ruleName} (${g.code}), worth ${g.value.toFixed(2)}.`],
          source: 'none',
          unitPrice: 0,
          lineTotal: 0,
        },
      });
      pricedLines.push({
        productId: g.productId,
        quantity: g.quantity,
        unitPrice: 0,
        taxRate: 0,
        isTaxInclusive: true,
      });
    }

    // A kit is sold as one line but becomes one line per component: stock leaves per component,
    // each carries its own tax rate, and a partial return credits the right amount.
    const kitDefs = await getContainer().kits.forProducts(
      (await getContainer().companySettings.ensureSeeded()).id,
      orderItems.map((i) => i.productId),
      // Read fresh: a sale must never use a kit another server has just changed.
      { fresh: true },
    );
    // What each package line came to, before it is split into parts (its record keeps this).
    const packageTotals = [...preparedPackages.values()].map((line, n) => ({ lineNo: n + 1, servingPrice: nth(orderItems, line.index).unitPrice, lineTotal: nth(orderItems, line.index).totalPrice }));
    // The price floor on the choice actually made: what the chosen parts cost against what the line came to after discounts.
    for (const line of preparedPackages.values()) {
      const priced = nth(pricedLines, line.index);
      const total = nth(orderItems, line.index).totalPrice;
      const net = priced.isTaxInclusive && priced.taxRate > 0 ? total / (1 + priced.taxRate / 100) : total;
      if (net + 0.005 < line.costPerServing * line.servings) {
        return { success: false, error: `${line.name} with these choices would sell for less than its parts cost. Please change a choice.`, code: 'approval_needed' };
      }
    }
    // A package line is a kit of its own choices (under a made-up id, so two lines of one package never meet).
    const sellKits = new Map(kitDefs);
    for (const line of preparedPackages.values()) sellKits.set(line.kit.productId, line.kit);
    if (sellKits.size > 0) {
      const soldKit = orderItems.some((i) => kitDefs.has(i.productId)) || preparedPackages.size > 0;
      try {
        const expansion = expandKits(
          orderItems.map((item, i) => ({
            ...item,
            productId: preparedPackages.get(i)?.kit.productId ?? item.productId,
            taxRate: nth(pricedLines, i).taxRate,
            isTaxInclusive: nth(pricedLines, i).isTaxInclusive,
          })),
          sellKits,
          params.currency,
        );
        orderItems.splice(
          0,
          orderItems.length,
          ...expansion.lines.map((l) => ({
            productId: l.productId,
            productName: l.productName,
            sku: l.sku,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            totalPrice: l.totalPrice,
            imageUrl: l.imageUrl,
            priceTrace: tracedToPackage(l.priceTrace, preparedPackages),
            isGift: l.isGift,
            lotId: l.lotId ?? null,
          })),
        );
        pricedLines.splice(
          0,
          pricedLines.length,
          ...expansion.lines.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
            unitPrice: l.quantity > 0 ? l.totalPrice / l.quantity : 0,
            taxRate: l.taxRate,
            isTaxInclusive: l.isTaxInclusive,
          })),
        );
      } catch (error) {
        if (error instanceof KitError) return { success: false, error: error.message, code: 'kit_error' };
        throw error;
      }
      // A quote's totals stand, but its kit lines are split by the kit as it is now. If the kit has changed since, the parts no
      // longer add up to what was quoted: refuse, so the quote is made again, rather than book parts that disagree with the total.
      if (soldKit && params.quotedTotals !== undefined) {
        // To the cent, as the quote works it out (the order's own totals are rounded to whole shillings, which would differ by up to 50 cents).
        const again = exactTotals(pricedLines);
        if (Math.abs(again.subtotal - params.quotedTotals.subtotal) > 0.05 || Math.abs(again.tax - params.quotedTotals.tax) > 0.05) {
          return { success: false, error: 'A kit in this quote has changed since it was quoted, so its parts no longer add up to the quoted total. Please make the quote again.', code: 'kit_error' };
        }
      }
    }
    // Stock is held only for inventory-managed lines; service/non-inventory lines remain commercial order lines.
    const stockProductIds = [...new Set(orderItems.map((item) => item.productId))];
    const stockProductKinds = stockProductIds.length === 0 ? [] : await drizzleDb
      .select({ id: productsTable.id, inventoryKind: productsTable.inventoryKind })
      .from(productsTable)
      .where(inArray(productsTable.id, stockProductIds));
    if (stockProductKinds.length !== stockProductIds.length) {
      return { success: false, error: 'A product in your order could not be found.', code: 'not_found' };
    }
    const inventoryKindsById = new Map(stockProductKinds.map((product) => [product.id, product.inventoryKind]));
    const stockItems = inventoryStockLines(
      orderItems.map(({ productId, quantity }) => ({ productId, quantity })),
      inventoryKindsById,
    );

    const goodsTotals = params.quotedTotals ?? computeCheckoutTotals(pricedLines);
    const { subtotal, tax } = goodsTotals;
    const deliveryChannel = params.paymentMethod === 'on_account' ? 'credit_sale' : (params.salesModule ?? 'ecommerce');
    let delivered: Extract<PlanResult, { ok: true }> | null = null;
    if (params.delivery !== undefined) {
      const { deliveryPlans, pricing, companySettings: settings } = getContainer();
      const companyId = (await settings.ensureSeeded()).id;
      const weights = await drizzleDb
        .select({ id: productsTable.id, weight: productsTable.weight, inventoryKind: productsTable.inventoryKind })
        .from(productsTable)
        .where(inArray(productsTable.id, [...new Set(orderItems.map((i) => i.productId))]));
      const weightOf = new Map(weights.map((w) => [w.id, { weightKg: Number(w.weight ?? 0), inventoryKind: w.inventoryKind }]));
      // A line in a carton weighs the carton's own weight when the company works weights that way and the unit has one written.
      const cartons = orderItems.filter((i) => i.enteredQuantity != null && i.unitId != null && i.qtyPerUnit != null);
      const unitWeightRows = cartons.length === 0 ? [] : await drizzleDb.select({ productId: productUnits.productId, unitId: productUnits.unitId, weight: productUnits.weightKg }).from(productUnits).where(inArray(productUnits.productId, [...new Set(cartons.map((i) => i.productId))]));
      const way = await cartonWeightWay(companyId);
      const planned = await deliveryPlans.plan(companyId, {
        at: new Date(),
        currency: params.currency,
        channel: isSalesChannel(deliveryChannel) ? deliveryChannel : 'ecommerce',
        method: params.delivery.method,
        ...(params.delivery.pickupBranchId === undefined ? {} : { pickupBranchId: params.delivery.pickupBranchId }),
        lines: stockItems,
        customerId: params.customerId ?? null,
        customerGroupId: await pricing.groupFor(companyId, params.customerId),
        salesType: params.paymentMethod === 'on_account' ? 'credit' : 'cash',
        country: params.shippingAddress.country,
        ...(params.delivery.address === undefined ? {} : { address: params.delivery.address }),
        pin: params.delivery.pin ?? null,
        weightKg: orderItems.reduce((kg, item) => {
          const facts = weightOf.get(item.productId);
          if (facts?.inventoryKind === 'service') return kg;
          if (item.enteredQuantity != null && item.qtyPerUnit != null) {
            const written = unitWeightRows.find((r) => r.productId === item.productId && r.unitId === item.unitId)?.weight;
            return kg + cartonLineWeightKg(way, Number(item.enteredQuantity), Number(item.qtyPerUnit), written == null ? null : Number(written), facts?.weightKg ?? 0);
          }
          return kg + (facts?.weightKg ?? 0) * item.quantity;
        }, 0),
        orderValue: subtotal + tax,
      });
      if (!planned.ok) return { success: false, error: planned.message, code: 'delivery_unavailable' };
      const expected = params.delivery.expectedCharge;
      if (expected !== undefined && expected !== null && Math.abs(expected - planned.quote.split.gross) > 0.005) {
        return { success: false, error: `The delivery charge is now ${planned.quote.split.gross.toFixed(2)} and not the ${expected.toFixed(2)} you were shown. Please look at your order again before you pay.`, code: 'delivery_changed' };
      }
      // The delivery time the shopper chose is looked at now, so a slot that has filled since they saw it is refused while they can still pick another.
      if (params.delivery.slot !== undefined && params.delivery.slot !== null && params.delivery.method !== 'pickup') {
        const refusal = await getContainer().deliverySlots.checkRequest(companyId, { branchId: planned.branch.id, basket: { method: params.delivery.method, zone: planned.quote.zone === null ? null : { id: planned.quote.zone.id, name: planned.quote.zone.name }, lines: orderItems.map((i) => ({ productId: i.productId, quantity: i.quantity })) }, slotId: params.delivery.slot.slotId, day: params.delivery.slot.day });
        if (refusal !== null) return { success: false, error: refusal, code: 'slot_unavailable' };
      }
      delivered = planned;
    }
    // An order to be collected is addressed to the branch, as the server knows it; the customer's own address is not touched.
    const orderAddress =
      delivered?.pickup === undefined
        ? params.shippingAddress
        : { street: `Collect at ${delivered.pickup.name}${delivered.pickup.street === null || delivered.pickup.street.trim() === '' ? '' : `, ${delivered.pickup.street.trim()}`}`, city: orElse(delivered.pickup.city?.trim(), delivered.pickup.name), countyOrState: delivered.pickup.county?.trim() ?? '', country: orElse(params.shippingAddress.country, '') };
    // A delivered order is charged what the quote said; any other keeps the shipping its caller worked out.
    const shippingFee = delivered?.quote.split.net ?? goodsTotals.shippingFee;
    // Tax on the charge joins the order's tax, so the books, the invoice and the total all agree.
    const deliveryTax = delivered?.quote.split.tax ?? 0;
    const orderTax = Math.round((tax + deliveryTax) * 100) / 100;
    const totalAmount = delivered === null ? goodsTotals.totalAmount : Math.round((subtotal + orderTax + shippingFee) * 100) / 100;
    // Pay on delivery is for orders the shop's own rider takes, within the company's limit: checked here, on the priced order, before anything is held.
    if (params.paymentMethod === 'pay_on_delivery') {
      const { doorPayments, companySettings: settingsForDoor } = getContainer();
      const refusal = await doorPayments.checkPayOnDelivery((await settingsForDoor.ensureSeeded()).id, { deliveryMethod: params.delivery?.method ?? null, currency: params.currency, total: totalAmount });
      if (refusal !== null) return { success: false, error: refusal, code: 'pay_on_delivery' };
    }
    if (params.checkTotal !== undefined) {
      const refusal = params.checkTotal({ subtotal, tax: orderTax, totalAmount });
      if (refusal !== null) return { success: false, error: refusal, code: 'invalid_input' };
    }
    if (params.previewOnly === true) return { success: true, preview: { subtotal, tax: orderTax, totalAmount, lines: orderItems.map((i) => ({ productId: i.productId, quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.totalPrice, ...(i.qtyPerUnit != null && i.enteredQuantity != null && i.unitCode != null && i.enteredUnitPrice != null ? { unit: { code: i.unitCode, count: i.enteredQuantity, unitPrice: i.enteredUnitPrice } } : {}) })) } };
    // The branch that processes a delivered order is the one chosen for it; stock is held from it first.
    const branchId = delivered?.branch.id ?? params.branchId;
    const orderId =
      // Unguessable: the id is the only key for a guest's invoice download.
      params.orderId ?? `ord_${randomUUID()}`;
    // The order number comes from the number series, assigned inside the transaction that saves
    // the order. A caller may still pass an explicit one (a typed-in number).
    const explicitOrderNumber = params.orderNumber;

    const salesModule = params.paymentMethod === 'on_account' ? 'credit_sale' : (params.salesModule ?? 'ecommerce');
    const reservation = await InventoryReservationService.reserveForOrder(
      stockItems,
      orderId,
      params.customerEmail,
      {
        channel: isSalesChannel(salesModule) ? salesModule : 'ecommerce',
        branchId: branchId ?? null,
        ...(params.fromLocationId === undefined ? {} : { fromLocationId: params.fromLocationId }),
        // A shopper paying now holds stock only for the hold time. A kind of sale the company's settings govern keeps its own stock as it chose (until issued, or until paid).
        payNow: params.selling === undefined && (ONLINE_PAYMENT_METHODS as readonly string[]).includes(params.paymentMethod),
      },
    );
    if (!reservation.success) {
      return { success: false, error: reservation.error, code: 'stock_short' };
    }

    // Customer persistence is handled by customers.prepareSale() below, which
    // resolves-or-creates the trade customer in Postgres along with the
    // delivery address. The old code kept a second, parallel CustomerAccount
    // Map here purely so db.getCustomerOrders() could find the order; that map
    // is gone, and order history is read from the orders table instead.
    let resolvedUserId = orElse(params.userId, '');

    const order: Order = {
      id: orderId,
      ...(params.sourceQuoteId === undefined ? {} : { sourceQuoteId: params.sourceQuoteId }),
      ...(params.shiftId === undefined ? {} : { shiftId: params.shiftId }),
      ...(params.idempotencyKey === undefined ? {} : { idempotencyKey: params.idempotencyKey }),
      orderNumber: explicitOrderNumber ?? '',
      userId: resolvedUserId,
      customerName: params.customerName,
      customerEmail: params.customerEmail,
      customerPhone: params.customerPhone,
      paymentPhone: params.paymentPhone ?? null,
      shippingAddress: orderAddress,
      items: orderItems,
      subtotal,
      tax: orderTax,
      shippingFee,
      totalAmount,
      currency: params.currency,
      status: 'pending',
      paymentStatus: 'unpaid',
      paymentMethod: params.paymentMethod,
      salesModule:
        params.paymentMethod === 'on_account' ? 'credit_sale' : (params.salesModule ?? 'ecommerce'),
      dimensionSetId: null,
      dimensionCodes: { global: {}, shortcut: {} },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      discounts: discountSummary,
    };

    const gated = needsApprovalCheck(order.salesModule, params.requestedBy) && params.selling?.approval !== 'never';
    const creditOff = params.selling?.creditCheck === 'off';

    try {
      const { companySettings, dimensionSets, customers, customerCreditSettings, finance } = getContainer();
      const company = await companySettings.ensureSeeded();
      const creditSettings = await customerCreditSettings.get(company.id);
      const allowOverCreditLimit = creditSettings.allowOverCreditLimit;
      const onAccount = params.paymentMethod === 'on_account';
      const tradeCustomer = await customers.prepareSale({
        companyId: company.id,
        customerId: params.customerId,
        name: params.customerName,
        email: params.customerEmail,
        phone: params.customerPhone,
        address: params.shippingAddress,
        buyerKraPin: params.buyerKraPin,
        amount: totalAmount,
        onAccount,
        // Over the limit is let through to approval only when the kind of sale asks for approval; with the credit check off it is not looked at.
        allowOverLimit: creditOff || allowOverCreditLimit || (gated && params.selling?.overLimit !== 'refuse'),
        updateExisting: params.identityVerified !== false || has(params.requestedBy),
      });
      if (params.selling?.noAccount === 'refuse' && tradeCustomer.accountType !== 'credit') {
        throw new Error(`${tradeCustomer.name} has no credit account, and this kind of sale is only for customers who do.`);
      }
      const netOwedCents =
        tradeCustomer.accountType === 'credit' ? await finance.customerLedger.netOwedCents(company.id, tradeCustomer.id) : 0;
      const overLimit =
        !creditOff &&
        tradeCustomer.accountType === 'credit' &&
        netOwedCents + Math.round(totalAmount * 100) > Math.round(Number(tradeCustomer.creditLimit) * 100);
      // The stricter check also stops a customer who has an invoice overdue by more than the days the company chose.
      const overdue =
        params.selling?.creditCheck === 'limit_and_overdue' &&
        tradeCustomer.accountType === 'credit' &&
        (await customers.hasOverdueInvoice(tradeCustomer.id, params.selling.overdueDays));
      const overCreditLimit = overLimit || overdue;
      const overCreditWords = overdue && !overLimit ? `${tradeCustomer.name} has an invoice overdue by more than ${String(params.selling?.overdueDays ?? 0)} days.` : `${tradeCustomer.name} would exceed the credit limit of ${Number(tradeCustomer.creditLimit).toLocaleString()}.`;
      if (params.holdUntilPaid === true && params.selling?.allowHoldUntilPaid !== true) throw new Error('This kind of sale cannot be held until it is paid.');
      // When the stock is issued is decided now and kept with the order, so a later change of the settings leaves it alone.
      if (params.selling !== undefined) {
        order.invoiceWhenApproved = params.selling.invoice === 'with_document' && params.selling.invoiceAfterApproval;
        order.stockRelease = stockReleaseFor(params.selling, { holdUntilPaid: params.holdUntilPaid === true, hasCreditAccount: tradeCustomer.accountType === 'credit' });
      }
      // A kind of sale that refuses over the limit never asks for approval: it is refused here, before anything is requested.
      if (!allowOverCreditLimit && overCreditLimit && params.selling?.overLimit === 'refuse') throw new Error(overCreditWords);
      // The trade customer is the durable identity for this order.
      if (!has(resolvedUserId)) resolvedUserId = tradeCustomer.id;
      const callerDimensions = params.dimensionFields;
      const hasCallerDimensions = (() => {
        if (!callerDimensions) return false;
        if ('global' in callerDimensions && 'shortcut' in callerDimensions) {
          const projection = callerDimensions as {
            global: Record<string, string>;
            shortcut: Record<string, string>;
          };
          return (
            Object.keys(projection.global).length + Object.keys(projection.shortcut).length > 0
          );
        }
        return Object.values(callerDimensions).some((value) => Boolean(value));
      })();
      const assignment = await dimensionSets.resolveAssignment(
        company.id,
        hasCallerDimensions ? required(callerDimensions) : tradeCustomer.dimensionCodes,
      );
      order.dimensionSetId = assignment.dimensionSetId;
      order.dimensionCodes = assignment.dimensionCodes;
      order.tradeCustomerId = tradeCustomer.id;
      order.customerAccountType = tradeCustomer.accountType as 'cash' | 'credit';
      order.transmitInvoicesToKra = tradeCustomer.transmitInvoicesToKra;
      // Whether it is signed is decided when its tax invoice is issued, by the signing
      // service, which then owns this status. 'pending' only means "not decided yet".
      order.kraTransmissionStatus = 'pending';

      const {
        orders: orderRepo,
        numbering,
        approvals,
        discounts: discountService,
        rebates,
        loyalty,
      } = getContainer();
      // What each unit cost today is kept with the sale, so its margin can be read years later.
      const costs = await drizzleDb
        .select({ id: productsTable.id, cost: productsTable.costPrice })
        .from(productsTable)
        .where(inArray(productsTable.id, [...new Set(orderItems.map((i) => i.productId))]));
      const costOf = new Map(costs.map((c) => [c.id, Number(c.cost)]));
      for (const item of orderItems) item.unitCost = costOf.get(item.productId) ?? null;
      await orderRepo.create(
        order,
        branchId,
        has(explicitOrderNumber)
          ? undefined
          : async (tx) =>
              (
                await numbering.assign(
                  'sales_order',
                  {
                    companyId: company.id,
                    branchId: branchId ?? null,
                    date: businessDate(),
                    document: { kind: 'sales_order', id: order.id },
                  },
                  tx,
                )
              ).number,
        async (tx, saved) => {
          if (delivered !== null && params.delivery !== undefined) {
            const actor = { type: 'user' as const, id: params.requestedBy ?? params.customerId ?? null };
            await getContainer().orderDeliveries.record(tx, { companyId: company.id, orderId: saved.id, method: params.delivery.method, plan: delivered, currency: params.currency, recipient: params.delivery.recipient ?? null, notes: params.delivery.notes ?? null, actor });
            if (params.delivery.slot !== undefined && params.delivery.slot !== null && params.delivery.method !== 'pickup') await getContainer().deliverySlots.recordRequest(tx, company.id, saved.id, params.delivery.slot, actor);
            // An order collected from a branch gets its code in the same transaction, so there is never one without the other.
            if (params.delivery.method === 'pickup') await getContainer().orderCollections.issue(tx, { companyId: company.id, orderId: saved.id, branchId: delivered.branch.id, actor });
            await OrderStages.moveIn(tx, saved.id, 'charge_quoted', 'succeeded', {
              ...placedBy(params.salesModule ?? 'ecommerce', params.customerId ?? null, params.requestedBy ?? null),
              ref: { type: 'delivery_quote', id: saved.id },
              message: delivered.choice.words,
              detail: { charge: delivered.quote.split.gross, tax: delivered.quote.split.tax, policy: delivered.quote.policy === null ? null : `${delivered.quote.policy.code} v${String(delivered.quote.policy.version)}`, branch: delivered.branch.code },
            });
          }
          // The exact selections of package lines, in the same transaction (this also takes the day's limit).
          if (preparedPackages.size > 0) {
            const lines = [...preparedPackages.values()];
            await getContainer().packageOrders.record(tx, packageContext, saved.id, lines);
            await getContainer().packageOrders.priceInstances(tx, saved.id, packageTotals);
            // A group order's organiser has now paid for it (placed it): the group is tied to this order. Only the organiser's own group counts.
            const groupIds = [...new Set(params.items.flatMap((item) => (item.package?.groupId === undefined ? [] : [item.package.groupId])))];
            if (groupIds.length > 0 && saleCustomerId !== null) await getContainer().packageGroups.tieToOrder(tx, { companyId: company.id, customerId: saleCustomerId, groupIds, orderId: saved.id, orderNumber: saved.orderNumber });
          }
          // What the discounts used is recorded in the same transaction as the order.
          if (discountApplications.length > 0)
            await discountService.commit(
              tx,
              company.id,
              { type: 'order', id: saved.id, customerId: tradeCustomer.id },
              discountApplications,
            );
          // What the order is worth to the customer's rebates and loyalty points, likewise.
          const net = pricedLines.map((l) => {
            const total = l.unitPrice * l.quantity;
            return {
              productId: l.productId,
              net: l.isTaxInclusive ? total / (1 + Math.max(0, l.taxRate) / 100) : total,
            };
          });
          await rebates.accrueOrder(
            tx,
            { companyId: company.id, customerId: tradeCustomer.id, branchId },
            saved.id,
            net,
          );
          await loyalty.earnOrder(tx, {
            companyId: company.id,
            customerId: tradeCustomer.id,
            orderId: saved.id,
            spend: subtotal,
          });
          if (!gated) return;
          const outcome = await approvals.submit(
            {
              companyId: company.id,
              trigger: 'sales_order.submitted',
              documentId: saved.id,
              branchId: branchId ?? null,
              requestedBy: required(params.requestedBy, 'the staff member placing the order'),
              amount: totalAmount,
              snapshot: {
                salesModule: order.salesModule,
                belowFloor: floorBreach !== null,
                floorShortfallPercent: floorBreach?.shortfallPercent ?? 0,
                customer: {
                  id: tradeCustomer.id,
                  accountType: tradeCustomer.accountType,
                  overCreditLimit,
                  isBlocked: tradeCustomer.blocked !== 'none',
                },
              },
            },
            tx,
          );
          if (outcome.required && !outcome.released) {
            await OrderStages.moveIn(tx, saved.id, 'approval_requested', 'entered', { source: 'staff', actor: { type: 'user', id: params.requestedBy ?? null }, ref: { type: 'approval_request', id: saved.id } });
            order.approvalStatus = 'pending';
          } else if (floorBreach && !outcome.required) {
            // Below a floor and no approval workflow covers it: that is what the floor is for.
            throw new Error(
              `${floorBreach.text} It needs approval, but no approval workflow covers it. Ask an administrator to set one up for orders below their price floor.`,
            );
          } else if (!allowOverCreditLimit && overCreditLimit) {
            // Over the limit and nothing releases it: that is exactly what the limit is for.
            throw new Error(overCreditWords);
          }
        },
        // Who placed it and from where is the first event of the order's timeline; a shop checkout carries the time the shopper started it.
        {
          ...placedBy(params.salesModule ?? 'ecommerce', params.customerId ?? null, params.requestedBy ?? null),
          startedAt: params.checkoutStartedAt ?? null,
        },
      );
      await customers.postInvoice({
        customer: tradeCustomer,
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: totalAmount,
        currency: order.currency,
        paidLater: params.salesModule === 'sales_order' || params.salesModule === 'sales_invoice',
        ...(params.selling === undefined ? {} : { dueInDays: creditDaysFor(params.selling, tradeCustomer.paymentTermDays) }),
      });
    } catch (err) {
      // The order was not created, so the stock set aside for it must not stay reserved.
      await InventoryReservationService.releaseOrder(
        orderId,
        'order creation failed',
        'system',
        stockItems,
      ).catch((releaseError: unknown) =>
        console.error('[orders] could not release reservation', releaseError),
      );
      // A refusal we wrote (credit limit, approval, a floor) is told as it is. A failure of the database is never: its text holds the
      // query and its values. It is logged in full for the people who run the system, and the shopper is told something they can act on.
      const failure = databaseFailure(err);
      if (failure !== null) console.error('[orders] the order could not be saved', failure);
      const message = refusalMessage(err, failure);
      return {
        success: false,
        error: message,
        code: refusalCodeOf(message),
      };
    }

    // The stock was set aside before the order existed; now the order's own timeline says so, and where.
    if (stockItems.length > 0) await InventoryReservationService.recordReserved(orderId, stockItems);

    // Stock that is to leave when the document is issued does so now; one waiting for approval is issued when it is approved, and one
    // held until paid when it is paid. A failure here never undoes the order: the stock stays reserved and can be issued by hand.
    if (order.stockRelease === 'on_issue' && order.approvalStatus !== 'pending') {
      await InventoryReservationService.fulfilOrder(order.id).catch((error: unknown) => console.error('[orders] could not issue the stock', order.id, error));
    }
    // A document whose invoice is made with it gets its tax invoice now (not while it waits for approval); signing never holds it up.
    if (params.selling?.invoice === 'with_document' && order.approvalStatus !== 'pending') {
      await getContainer().invoices.generatePdf(order.id, 'tax_invoice').catch((error: unknown) => console.error('[orders] the invoice was not made', order.id, error));
    }

    void broadcastRealtime('order_event', { type: 'order_created', order });

    return { success: true, order };
  },
};
