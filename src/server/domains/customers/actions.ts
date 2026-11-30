'use server';

import { ReturnRequestError } from '@/server/domains/returns/return-request-service';
import { requirePermission } from '@/server/domains/access-control/guard';

import { auth } from '@/auth';
import { recoveryClaim, recoveryOptions, recoveryPayAgain, recoveryRefresh, recoveryStatus, type Recovery } from '@/server/domains/orders/payment-recovery';
import { getContainer } from '@/server/di/container';
import { StorefrontCustomerService } from '@/server/domains/customers/storefront-service';
import type { CustomerAddressRow } from '@/server/db/drizzle/schema';
import type { CustomerAccount, CustomerAddress, Order } from '@/types/index';
import type { CustomerAddressInput } from './master-service';
import { ownsOrder, readAddress, toCustomerOrder, type CustomerOrder, type OrderOwner } from '@/lib/storefront-account';
import { CUSTOMER_STATUS_WORDS, HEADLINE, collectionWords } from '@/lib/tracking-view';
import { customerVisitWords, type CustomerVisitState } from '@/lib/visit-customer';
import { resolvePublicBaseUrl } from '@/server/domains/auth/account-service';
import { businessTimeZone } from '@/server/kernel/numbering/business-date';

function mapAddress(row: CustomerAddressRow): CustomerAddress {
  return {
    id: row.id,
    label: row.label,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    street: row.street,
    city: row.city,
    countyOrState: row.countyOrState,
    postalCode: row.postalCode || undefined,
    country: row.country,
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    isDefault: row.isDefault,
  };
}

async function companyId(): Promise<string> {
  return (await getContainer().companySettings.ensureSeeded()).id;
}

function master() {
  return getContainer().customers;
}

function storefront() {
  return StorefrontCustomerService;
}

function firstNonEmpty(values: (string | null | undefined)[], fallback = ''): string {
  return values.find((v) => v != null && v !== '') ?? fallback;
}

/**
 * Resolve the signed-in storefront shopper to a trade customer card + address book.
 * Identity comes only from the Auth.js session — never from a client-supplied id —
 * so one shopper can never read or change another shopper's account.
 */
async function resolveLoggedInAccount(): Promise<{
  account: CustomerAccount;
  tradeCustomerId: string;
} | null> {
  const session = await auth();
  const email = session?.user.email.toLowerCase().trim() ?? '';
  if (session?.user.role !== 'customer' || email === '') {
    return null;
  }

  const cid = await companyId();
  const storeId = session.user.customerStoreId ?? undefined;
  let account = (storeId !== undefined ? await storefront().findById(storeId) : null) ?? null;
  account ??= await storefront().findByEmailOrPhone(email);
  account ??= await storefront().ensure({
    name: firstNonEmpty([session.user.name, email.split('@')[0]], 'Customer'),
    email,
    phone: session.user.phone ?? '0700000000',
  });

  const phone = firstNonEmpty([account.phone, session.user.phone]);
  const trade = await master().ensureStorefrontCustomer(cid, {
    name: firstNonEmpty([account.name, session.user.name, account.email]),
    email: firstNonEmpty([account.email, email]),
    phone: phone === '' ? null : phone,
  });
  const addressRows = await master().listAddresses(trade.id);
  const merged: CustomerAccount = {
    ...account,
    name: trade.name || account.name,
    email: trade.email || account.email,
    phone: trade.phone || account.phone,
    tradeCustomerId: trade.id,
    customerNumber: trade.number,
    buyerKraPin: trade.buyerKraPin,
    addresses: addressRows.map(mapAddress),
  };
  return { account: merged, tradeCustomerId: trade.id };
}

/** Same identifiers the UI may pass back: the store account id or the trade customer id. */
function isOwnAccount(
  resolved: { account: CustomerAccount; tradeCustomerId: string },
  customerId: string | undefined,
): boolean {
  return (
    customerId === undefined ||
    customerId === resolved.account.id ||
    customerId === resolved.tradeCustomerId
  );
}

async function requireOwnAccount(customerId?: string): Promise<{
  account: CustomerAccount;
  tradeCustomerId: string;
}> {
  const resolved = await resolveLoggedInAccount();
  if (!resolved) throw new Error('Sign in to manage your account.');
  if (!isOwnAccount(resolved, customerId)) {
    throw new Error('You can only manage your own account.');
  }
  return resolved;
}

async function requireTradeCustomerId(customerId?: string): Promise<string> {
  return (await requireOwnAccount(customerId)).tradeCustomerId;
}

export async function listCustomersAction(): Promise<CustomerAccount[]> {
  await requirePermission('customers:read');
  return storefront().list();
}

export const fetchUserProfilesAction = listCustomersAction;

export async function getCustomerAccountAction(
  customerId?: string,
): Promise<{ customer: CustomerAccount | null; orders: Order[] }> {
  try {
    const resolved = await resolveLoggedInAccount();
    if (!resolved || !isOwnAccount(resolved, customerId)) {
      return { customer: null, orders: [] };
    }
    const orders = await getContainer().orders.listByUserId(resolved.account.id);
    const byEmail = resolved.account.email
      ? await getContainer().orders.listByUserId(resolved.account.email)
      : [];
    const merged = [...orders];
    for (const order of byEmail) {
      if (!merged.some((o) => o.id === order.id)) merged.push(order);
    }
    return { customer: resolved.account, orders: merged };
  } catch {
    return { customer: null, orders: [] };
  }
}

export async function updateCustomerProfileAction(
  customerId: string,
  updates: Partial<CustomerAccount>,
): Promise<CustomerAccount> {
  const { account: existingAccount } = await requireOwnAccount(customerId);
  const cid = await companyId();
  // The email is the sign-in identity; it is never changed from the storefront, and
  // accepting it here would let a shopper overwrite someone else's customer card.
  const email = existingAccount.email.toLowerCase().trim();
  if (!email) return existingAccount;

  const existing = await master().lookupByEmail(cid, email);
  const trade = existing
    ? await master().saveCustomer(cid, {
        id: existing.id,
        profileId: existing.profileId,
        name: updates.name?.trim() || existingAccount.name,
        email: existing.email,
        phone: updates.phone?.trim() || existingAccount.phone,
        street: existing.street,
        city: existing.city,
        countyOrState: existing.countyOrState,
        postalCode: existing.postalCode,
        country: existing.country,
        accountType: existing.accountType === 'credit' ? 'credit' : 'cash',
        creditLimit: Number(existing.creditLimit),
        paymentTermDays: existing.paymentTermDays,
        blocked: (existing.blocked as 'none' | 'ship' | 'invoice' | 'all') || 'none',
        transmitInvoicesToKra: existing.transmitInvoicesToKra,
        buyerKraPin:
          updates.buyerKraPin !== undefined ? updates.buyerKraPin : existing.buyerKraPin,
        dimensionCodes: existing.dimensionCodes,
        isActive: existing.isActive,
        notes: existing.notes,
      })
    : await master().ensureStorefrontCustomer(cid, {
        name: updates.name?.trim() || existingAccount.name,
        email,
        phone: updates.phone?.trim() || existingAccount.phone,
      });

  const addresses = await master().listAddresses(trade.id);
  return {
    ...existingAccount,
    name: trade.name,
    phone: trade.phone || existingAccount.phone,
    tradeCustomerId: trade.id,
    customerNumber: trade.number,
    buyerKraPin: trade.buyerKraPin,
    addresses: addresses.map(mapAddress),
  };
}

async function reloadAccount(tradeCustomerId: string, storeCustomerId?: string): Promise<CustomerAccount> {
  const cid = await companyId();
  const found = await master().getCustomer(cid, tradeCustomerId);
  if (!found) throw new Error('Customer not found.');
  const addresses = (await master().listAddresses(tradeCustomerId)).map(mapAddress);
  const memory =
    (storeCustomerId ? await storefront().findById(storeCustomerId) : null) ??
    (found.customer.email ? await storefront().findByEmailOrPhone(found.customer.email) : null);

  if (memory) {
    return {
      ...memory,
      name: found.customer.name,
      email: found.customer.email || memory.email,
      phone: found.customer.phone || memory.phone,
      tradeCustomerId: found.customer.id,
      customerNumber: found.customer.number,
      buyerKraPin: found.customer.buyerKraPin,
      addresses,
    };
  }

  return {
    id: found.customer.id,
    name: found.customer.name,
    email: found.customer.email || '',
    phone: found.customer.phone || '',
    tradeCustomerId: found.customer.id,
    customerNumber: found.customer.number,
    buyerKraPin: found.customer.buyerKraPin,
    role: 'customer',
    status: 'verified',
    addresses,
    paymentPreferences: {},
    totalOrders: 0,
    totalSpend: 0,
    createdAt: found.customer.createdAt.toISOString(),
    updatedAt: found.customer.updatedAt.toISOString(),
  };
}

export async function addCustomerAddressAction(
  customerId: string,
  addressData: Omit<CustomerAddress, 'id'>,
): Promise<{ address: CustomerAddress; customer: CustomerAccount }> {
  const tradeId = await requireTradeCustomerId(customerId);
  const row = await master().addAddress(tradeId, addressData);
  const customer = await reloadAccount(tradeId, customerId);
  return { address: mapAddress(row), customer };
}

export async function updateCustomerAddressAction(
  customerId: string,
  addressId: string,
  updates: Partial<CustomerAddress>,
): Promise<{ address: CustomerAddress; customer: CustomerAccount }> {
  const tradeId = await requireTradeCustomerId(customerId);
  const row = await master().updateAddress(tradeId, addressId, updates);
  const customer = await reloadAccount(tradeId, customerId);
  return { address: mapAddress(row), customer };
}

export async function deleteCustomerAddressAction(
  customerId: string,
  addressId: string,
): Promise<{ success: boolean; customer: CustomerAccount }> {
  const tradeId = await requireTradeCustomerId(customerId);
  await master().deleteAddress(tradeId, addressId);
  const customer = await reloadAccount(tradeId, customerId);
  return { success: true, customer };
}

export async function setDefaultAddressAction(
  customerId: string,
  addressId: string,
): Promise<CustomerAccount> {
  const tradeId = await requireTradeCustomerId(customerId);
  await master().setDefaultAddress(tradeId, addressId);
  return reloadAccount(tradeId, customerId);
}

export async function listCustomerOrdersAction(customerId?: string): Promise<Order[]> {
  const { account } = await requireOwnAccount(customerId);
  return getContainer().orders.listByUserId(account.id);
}

/** An answer the storefront screens read: failures come back as data (server-action errors are masked in production). */
export type AccountResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

const SIGN_IN = 'Sign in to see your account.';
const NEEDS_SIGN_IN = { ok: false, error: SIGN_IN, code: 'SIGN_IN' } as const;

async function ownerOf(): Promise<{ owner: OrderOwner; tradeCustomerId: string } | null> {
  const resolved = await resolveLoggedInAccount();
  if (!resolved) return null;
  const session = await auth();
  const email = resolved.account.email.toLowerCase().trim();
  return {
    tradeCustomerId: resolved.tradeCustomerId,
    owner: {
      ids: [resolved.account.id, session?.user.id ?? '', email, resolved.account.email].filter((id) => id !== ''),
      email,
      tradeCustomerId: resolved.tradeCustomerId,
    },
  };
}

/** One page of the signed-in shopper's own orders, newest first. Who they are comes from the session only. */
export async function myOrdersPageAction(input: {
  cursor?: string | null;
}): Promise<AccountResult<{ rows: CustomerOrder[]; nextCursor: string | null }>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const page = await getContainer().orders.pageForOwner({
      ids: mine.owner.ids,
      tradeCustomerId: mine.owner.tradeCustomerId,
      cursor: typeof input.cursor === 'string' ? input.cursor : null,
    });
    return { ok: true, data: { rows: page.rows.map(toCustomerOrder), nextCursor: page.nextCursor } };
  } catch (error) {
    console.error('[storefront] my orders', error);
    return { ok: false, error: 'Your orders could not be loaded. Please try again.' };
  }
}

/** One of the signed-in shopper's own orders; someone else's order is reported as not found, never as forbidden. */
export async function myOrderAction(id: string): Promise<AccountResult<CustomerOrder>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const order = typeof id === 'string' && id !== '' ? await getContainer().orders.getById(id) : null;
    if (!order || !ownsOrder(order, mine.owner)) return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
    return { ok: true, data: toCustomerOrder(order) };
  } catch (error) {
    console.error('[storefront] my order', error);
    return { ok: false, error: 'This order could not be loaded. Please try again.' };
  }
}

/** Where an order's delivery stands, in the customer's words, for the order page. Never an address, a phone number or a code. */
export interface MyOrderTracking {
  headline: string;
  detail: string | null;
  kind: 'delivery' | 'collection';
  deliveries: { number: string; words: string; window: { start: string; end: string } | null; receivedBy: string | null }[];
  /** The page that follows the order and can be shared with whoever receives it; null when it has been turned off. */
  link: string | null;
  /** For an order to be collected: where, and the code to show at the counter. The code is the owner's own, only until the order is collected, and is never in the shareable page. */
  collection: { branchName: string; address: string; phone: string | null; code: string | null } | null;
}

/** How one of the signed-in shopper's own orders is getting to them (with the collection code, for their own order only); null for an order that has no delivery to follow. */
export async function myOrderTrackingAction(id: string): Promise<AccountResult<MyOrderTracking | null>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const c = getContainer();
    const order = typeof id === 'string' && id !== '' ? await c.orders.getById(id) : null;
    if (!order || !ownsOrder(order, mine.owner)) return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
    const company = await c.companySettings.ensureSeeded();
    const tracked = await c.trackedOrders.forOrder(company.id, order.id);
    if (tracked === null) return { ok: true, data: null };
    const token = await c.trackingLinks.tokenFor(company.id, order.id);
    const link = token === null ? null : `${resolvePublicBaseUrl(company.publicBaseUrl)}/track/${token}`;
    if (tracked.kind === 'collection') {
      const words = tracked.collection === null ? { headline: 'You will collect this order', detail: '' } : collectionWords(tracked.collection);
      const [view, code] = await Promise.all([c.orderCollections.view(company.id, order.id), c.orderCollections.codeFor(company.id, order.id)]);
      const where = view === null ? null : { branchName: view.branch.name, address: view.branch.address, phone: view.branch.phone, code };
      return { ok: true, data: { headline: words.headline, detail: words.detail === '' ? null : words.detail, kind: 'collection', deliveries: [], link, collection: where } };
    }
    return {
      ok: true,
      data: {
        headline: HEADLINE[tracked.state],
        detail: null,
        kind: 'delivery',
        deliveries: tracked.deliveries.map((d) => ({ number: d.number, words: CUSTOMER_STATUS_WORDS[d.status], window: d.window ?? null, receivedBy: d.receivedBy })),
        link,
        collection: null,
      },
    };
  } catch (error) {
    console.error('[storefront] my order tracking', error);
    return { ok: false, error: 'The delivery could not be checked just now.' };
  }
}

/** A visit of the shopper's own order as they may see it: when, where and how it stands. Never the crew, a phone number or a note. */
export interface MyVisit {
  state: CustomerVisitState;
  words: string;
  startsAt: string;
  endsAt: string;
  /** The business's timezone, in which the day and hours are written (the shop's, not the server's or the browser's). */
  timeZone: string;
  address: string;
  /** The visit's own id, for asking about it. */
  id: string;
  /** What the customer asked for, when they have, and whether they may ask now (a visit still to come, with no request waiting). */
  asked: { note: string; at: string } | null;
  canAsk: boolean;
}

/** The scheduled visits (an installation, a site job) of one of the signed-in shopper's own orders, soonest first. */
export async function myOrderVisitsAction(id: string): Promise<AccountResult<MyVisit[]>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const c = getContainer();
    const order = typeof id === 'string' && id !== '' ? await c.orders.getById(id) : null;
    if (!order || !ownsOrder(order, mine.owner)) return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
    const company = await c.companySettings.ensureSeeded();
    const visits = await c.orderVisits.forCustomer(company.id, order.id);
    return { ok: true, data: visits.map((v) => ({ ...customerVisitWords(v.status), startsAt: v.startsAt, endsAt: v.endsAt, timeZone: businessTimeZone(), address: v.address, id: v.id, asked: v.asked, canAsk: v.canAsk })) };
  } catch (error) {
    console.error('[storefront] my order visits', error);
    return { ok: false, error: 'The visit could not be checked just now.' };
  }
}

/** The signed-in shopper asks for another time for a visit of their own order, in their words. Answers with their visits as they now stand. */
export async function requestVisitTimeAction(orderId: string, visitId: string, note: string): Promise<AccountResult<MyVisit[]>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const c = getContainer();
    const order = typeof orderId === 'string' && orderId !== '' ? await c.orders.getById(orderId) : null;
    if (!order || !ownsOrder(order, mine.owner)) return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
    const company = await c.companySettings.ensureSeeded();
    const asked = await c.orderVisits.requestChange(company.id, order.id, typeof visitId === 'string' ? visitId : '', note, mine.owner.ids[0] ?? 'customer');
    if (!asked.ok) return { ok: false, error: asked.error };
    return await myOrderVisitsAction(order.id);
  } catch (error) {
    console.error('[storefront] request visit time', error);
    return { ok: false, error: 'Your request could not be sent just now. Please try again.' };
  }
}

/** The signed-in shopper's address book. */
export async function myAddressesAction(): Promise<AccountResult<CustomerAddress[]>> {
  try {
    const resolved = await resolveLoggedInAccount();
    if (!resolved) return NEEDS_SIGN_IN;
    return { ok: true, data: resolved.account.addresses };
  } catch (error) {
    console.error('[storefront] my addresses', error);
    return { ok: false, error: 'Your addresses could not be loaded. Please try again.' };
  }
}

async function changeAddresses(change: (tradeCustomerId: string) => Promise<void>): Promise<AccountResult<CustomerAddress[]>> {
  try {
    const resolved = await resolveLoggedInAccount();
    if (!resolved) return NEEDS_SIGN_IN;
    await change(resolved.tradeCustomerId);
    return { ok: true, data: (await master().listAddresses(resolved.tradeCustomerId)).map(mapAddress) };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/^(Address|Customer) not found\.$/.test(message)) return { ok: false, error: 'That address no longer exists.' };
    if (message === 'A customer must keep at least one address.') {
      return { ok: false, error: 'Keep at least one address. Add another one before removing this one.' };
    }
    console.error('[storefront] address change', error);
    return { ok: false, error: 'The address could not be saved. Please try again.' };
  }
}

/** Adds an address to the signed-in shopper's book, or changes one of theirs when `id` is given. Validated here, not in the browser. */
export async function saveMyAddressAction(input: { id?: string | null; address: unknown }): Promise<AccountResult<CustomerAddress[]>> {
  const read = readAddress(input.address);
  if (!read.ok) return { ok: false, error: read.error };
  const { postalCode, ...rest } = read.address;
  const fields = { ...rest, postalCode: postalCode === '' ? null : postalCode };
  const id = typeof input.id === 'string' && input.id !== '' ? input.id : null;
  return changeAddresses(async (tradeCustomerId) => {
    if (id === null) await master().addAddress(tradeCustomerId, fields);
    else await master().updateAddress(tradeCustomerId, id, fields);
  });
}

export async function removeMyAddressAction(id: string): Promise<AccountResult<CustomerAddress[]>> {
  return changeAddresses((tradeCustomerId) => master().deleteAddress(tradeCustomerId, id));
}

export async function makeMyAddressDefaultAction(id: string): Promise<AccountResult<CustomerAddress[]>> {
  return changeAddresses(async (tradeCustomerId) => {
    await master().setDefaultAddress(tradeCustomerId, id);
  });
}

/**
 * The signed-in shopper's own order, for finishing its payment. Someone else's order, and one that does not exist, are both "not
 * found". What follows never changes the order itself: only how it is paid.
 */
async function ownOrderToPay(id: unknown): Promise<{ ok: true; order: Order } | { ok: false; error: string; code?: string }> {
  const mine = await ownerOf();
  if (!mine) return NEEDS_SIGN_IN;
  const order = typeof id === 'string' && id !== '' && id.length <= 100 ? await getContainer().orders.getById(id) : null;
  if (!order || !ownsOrder(order, mine.owner)) return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
  return { ok: true, order };
}

async function withOwnOrder<T>(id: unknown, run: (order: Order) => Promise<Recovery<T>>): Promise<AccountResult<T>> {
  try {
    const found = await ownOrderToPay(id);
    if (!found.ok) return found;
    return await run(found.order);
  } catch (error) {
    console.error('[storefront] finishing a payment', error);
    return { ok: false, error: 'This could not be done just now. Please try again.' };
  }
}

/** What can be done about an order that is waiting for its payment, and the ways to pay that the shop offers. */
export async function myOrderPayOptionsAction(id: string) {
  return await withOwnOrder(id, recoveryOptions);
}

/** Reads again the payments that were started for this order and never heard back from. */
export async function myOrderRefreshPaymentAction(id: string) {
  return await withOwnOrder(id, recoveryRefresh);
}

/** "I have already paid": the way they paid and the provider's transaction code; the provider is asked about it. */
export async function myOrderClaimPaymentAction(input: { orderId: string; method: string; code: string }) {
  const i = typeof input === 'object' ? input : { orderId: '', method: '', code: '' };
  return await withOwnOrder(i.orderId, (order) => recoveryClaim(order, i.method, i.code));
}

/** Where a claim the shopper made has got to. */
export async function myOrderClaimStatusAction(input: { orderId: string; attemptId: string }) {
  const i = typeof input === 'object' ? input : { orderId: '', attemptId: '' };
  return await withOwnOrder(i.orderId, (order) => recoveryStatus(order, i.attemptId));
}

/** "Pay again": a new payment for what is still due, by any way of paying the shop offers. */
export async function myOrderPayAgainAction(input: { orderId: string; method: string; paymentPhone?: string }) {
  const i = typeof input === 'object' ? input : { orderId: '', method: '', paymentPhone: '' };
  return await withOwnOrder(i.orderId, (order) => recoveryPayAgain(order, i.method, i.paymentPhone));
}



/** The shopper's own order: what they may ask to send back and the requests they have made. Someone else's order is reported as not found. */
export async function myReturnFormAction(orderId: string): Promise<AccountResult<Awaited<ReturnType<ReturnType<typeof getContainer>['returnRequests']['formFor']>>>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const order = typeof orderId === 'string' && orderId !== '' ? await getContainer().orders.getById(orderId) : null;
    if (!order || !ownsOrder(order, mine.owner)) return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
    return { ok: true, data: await getContainer().returnRequests.formFor(order.id) };
  } catch (error) {
    console.error('[storefront] return form', error);
    return { ok: false, error: 'Returns could not be loaded. Please try again.' };
  }
}

/** The shopper asks to send goods back from their own order. What can be returned is decided on the server, not by what the page sent. */
export async function requestReturnAction(input: { orderId: string; lines: { productId: string; quantity: number }[]; reason: string; note: string }): Promise<AccountResult<{ id: string }>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const order = typeof input.orderId === 'string' && input.orderId !== '' ? await getContainer().orders.getById(input.orderId) : null;
    if (!order || !ownsOrder(order, mine.owner)) return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
    const asked: unknown[] = Array.isArray(input.lines) ? input.lines : [];
    const lines = asked.slice(0, 100).map((raw) => {
      const l = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
      return { productId: typeof l.productId === 'string' ? l.productId.slice(0, 100) : '', quantity: Number(l.quantity) };
    });
    const company = await getContainer().companySettings.ensureSeeded();
    const made = await getContainer().returnRequests.create(company.id, mine.owner.ids[0] ?? mine.owner.email, { orderId: order.id, lines, reason: input.reason, note: typeof input.note === 'string' ? input.note.slice(0, 500) : '' });
    return { ok: true, data: made };
  } catch (error) {
    if (error instanceof ReturnRequestError) return { ok: false, error: error.message };
    console.error('[storefront] return request', error);
    return { ok: false, error: 'Your request could not be sent. Please try again.' };
  }
}

/** The shopper takes their request back while the shop has not answered it. */
export async function withdrawReturnRequestAction(orderId: string, requestId: string): Promise<AccountResult<null>> {
  try {
    const mine = await ownerOf();
    if (!mine) return NEEDS_SIGN_IN;
    const order = typeof orderId === 'string' && orderId !== '' ? await getContainer().orders.getById(orderId) : null;
    if (!order || !ownsOrder(order, mine.owner) || typeof requestId !== 'string') return { ok: false, error: 'This order was not found.', code: 'ORDER_NOT_FOUND' };
    const known = await getContainer().returnRequests.ofOrder(order.id);
    if (!known.some((r) => r.id === requestId)) return { ok: false, error: 'This request was not found.' };
    await getContainer().returnRequests.withdraw(mine.owner.ids[0] ?? mine.owner.email, requestId);
    return { ok: true, data: null };
  } catch (error) {
    if (error instanceof ReturnRequestError) return { ok: false, error: error.message };
    console.error('[storefront] withdraw return request', error);
    return { ok: false, error: 'Your request could not be withdrawn. Please try again.' };
  }
}
