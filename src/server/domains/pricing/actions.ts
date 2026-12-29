'use server';

import { baseCurrencyOf } from '@/server/domains/currencies/base';
import { baseUnitCodes } from '@/server/domains/units/product-units';
import { has, required } from '@/lib/values';
import { readPriceLinesCsv } from '@/lib/price-lines-csv';
import { priceOfOneTyped } from '@/lib/unit-prices';
import { roundQty } from '@/lib/decimal';
import { effectiveStandardPrice } from '@/lib/standard-price';
import { readPriceLineFilter } from '@/lib/price-line-register';
import { listPriceLines, priceLineTotals, type PriceLineRow, type PriceLineTotals } from './price-line-register';
import { canPermission } from '@/server/domains/access-control/guard';
import { revalidatePath } from 'next/cache';
import { eq, inArray } from 'drizzle-orm';
import { drizzleDb } from '@/server/db/drizzle/client';
import {
  branches,
  currencies,
  customerGroups,
  customers,
  productUnits,
  products,
  unitsOfMeasure,
} from '@/server/db/drizzle/schema';
import { getContainer } from '@/server/di/container';
import { AccessDeniedError } from '@/server/domains/access-control/engine';
import { requirePermission } from '@/server/domains/access-control/guard';
import type { PermissionKey } from '@/server/domains/access-control/permissions';
import { ReasonError } from '@/server/kernel/reason-codes/service';
import { PricingConfigError, type Gated, type LineInput } from './config-service';
import { describeScopes, type RuleIssue } from './domain/rules';
import {
  CHANNELS,
  SALES_TYPES,
  type PriceListKind,
  type PriceListStatus,
  type PriceResult,
  type QuantityMode,
  type Scopes,
  type SpecificityWeights,
  type Tier,
} from './domain/types';
import { isMalformedId, NO_SUCH_RECORD } from '@/server/domains/settings/errors';

export type PricingResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string; issues?: RuleIssue[]; forbidden?: true };

interface Reason { code: string; text?: string }

/** Server action errors are masked in production, so failures come back as data. */
async function run<T>(
  permission: PermissionKey,
  fn: (ctx: {
    companyId: string;
    userId: string;
    actor: { type: 'user'; id: string };
  }) => Promise<T>,
): Promise<PricingResult<T>> {
  try {
    const userId = await requirePermission(permission);
    const company = await getContainer().companySettings.ensureSeeded();
    await getContainer().reasonCodes.ensureSystemReasons(company.id);
    return {
      ok: true,
      data: await fn({ companyId: company.id, userId, actor: { type: 'user', id: userId } }),
    };
  } catch (error: unknown) {
    if (error instanceof AccessDeniedError) {
      return { ok: false, error: 'You do not have permission to do that.', forbidden: true };
    }
    if (error instanceof PricingConfigError) {
      return { ok: false, error: error.message, code: error.code, issues: error.issues };
    }
    if (error instanceof ReasonError) {
      return { ok: false, error: error.message, code: error.code };
    }
    if (isMalformedId(error)) return NO_SUCH_RECORD;
    console.error('[pricing]', error);
    return { ok: false, error: 'Something went wrong. Please try again.' };
  }
}

const revalidate = () => revalidatePath('/admin/pricing', 'layout');
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const num = (v: string | null) => (v == null ? null : Number(v));

// ── Views ────────────────────────────────────────────────────────────────────

export interface PriceListView {
  id: string;
  code: string;
  name: string;
  description: string | null;
  kind: PriceListKind;
  currency: string;
  taxInclusive: boolean;
  quantityMode: QuantityMode;
  priority: number;
  validFrom: string;
  validTo: string | null;
  scopes: Scopes;
  scopeText: string;
  status: PriceListStatus;
  approvalStatus: string;
  version: number;
  lineCount: number;
  updatedAt: string;
}

type NameMap = Partial<Record<string, Record<string, string>>>;

/** Names for the customers, groups and branches that lists are limited to. */
const scopeNames = (lists: { scopes: Scopes }[]): Promise<NameMap> =>
  getContainer().pricingConfig.scopeNames(lists);

function toView(
  row: Awaited<ReturnType<ReturnType<typeof getContainer>['pricingConfig']['getList']>>,
  lineCount: number,
  names: NameMap,
): PriceListView {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    kind: row.kind,
    currency: row.currency,
    taxInclusive: row.taxInclusive,
    quantityMode: row.quantityMode,
    priority: row.priority,
    validFrom: row.validFrom.toISOString(),
    validTo: iso(row.validTo),
    scopes: row.scopes ?? {},
    scopeText: describeScopes(row.scopes ?? {}, names),
    status: row.status,
    approvalStatus: row.approvalStatus,
    version: row.version,
    lineCount,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listPriceListsAction(): Promise<PricingResult<PriceListView[]>> {
  return run('pricing:read', async ({ companyId }) => {
    const rows = await getContainer().pricingConfig.listLists(companyId);
    const names = await scopeNames(rows);
    return rows.map((r) => toView(r, r.lineCount, names));
  });
}

export interface PriceListDetail {
  list: PriceListView;
  /** What stops it going live, in words. Empty when it can. */
  issues: RuleIssue[];
  /** Names for the customers, groups and branches the list is limited to. */
  names: NameMap;
  timeline: {
    at: string;
    action: string;
    actor: string | null;
    reason: string | null;
    detail: string;
  }[];
}

const DETAIL_KEYS: Record<string, (o: Record<string, unknown>) => string> = {
  'pricing.prices_changed': (o) =>
    `${o.created ?? 0} added, ${o.replaced ?? 0} changed, ${o.unchanged ?? 0} already as given`,
  'pricing.prices_removed': (o) => `${o.removed ?? 0} removed`,
  'pricing.list_changed': (o) => Object.keys(o).join(', '),
  'pricing.group_members_changed': (o) => `${o.added ?? 0} added, ${o.removed ?? 0} removed`,
};

export async function getPriceListAction(id: string): Promise<PricingResult<PriceListDetail>> {
  return run('pricing:read', async ({ companyId }) => {
    const { pricingConfig } = getContainer();
    const row = await pricingConfig.getList(companyId, id);
    const [lists, issues, events] = await Promise.all([
      pricingConfig.listLists(companyId),
      row.status === 'retired'
        ? Promise.resolve([])
        : pricingConfig.activationIssues(companyId, id),
      pricingConfig.timeline(id),
    ]);
    const names = await scopeNames([row]);
    const count = lists.find((l) => l.id === id)?.lineCount ?? 0;
    return {
      list: toView(row, count, names),
      issues: row.status === 'active' ? [] : issues,
      names,
      timeline: events.map((e) => ({
        at: e.occurredAt.toISOString(),
        action: e.action,
        actor: e.actorId,
        reason: [e.reasonCode, e.reasonText].filter(Boolean).join(': ') || null,
        detail: DETAIL_KEYS[e.action]?.((e.outcome ?? {})) ?? '',
      })),
    };
  });
}

export interface PriceLineView {
  id: string;
  productId: string;
  name: string;
  sku: string;
  /** The unit the prices and the breaks are for. */
  unit: string;
  standardPrice: number | null;
  price: number;
  tiers: Tier[];
  floorPrice: number | null;
  lockedUntil: string | null;
  validFrom: string;
}

export async function listPriceLinesAction(
  id: string,
  opts: { search?: string; page?: number } = {},
): Promise<
  PricingResult<{ rows: PriceLineView[]; total: number; page: number; pageSize: number }>
> {
  return run('pricing:read', async ({ companyId }) => {
    const r = await getContainer().pricingConfig.listLines(companyId, id, {
      ...opts,
      pageSize: 50,
    });
    const unitOf = await baseUnitCodes(getContainer().db, r.rows.map((x) => x.line.productId));
    return {
      ...r,
      rows: r.rows.map(({ line, name, sku, standardPrice }) => ({
        id: line.id,
        productId: line.productId,
        name,
        sku,
        unit: unitOf.get(line.productId) ?? '',
        standardPrice: num(standardPrice),
        price: Number(line.price),
        tiers: (line.tiers ?? []).map((t) => ({
          fromQty: Number(t.fromQty),
          price: Number(t.price),
        })),
        floorPrice: num(line.floorPrice),
        lockedUntil: iso(line.lockedUntil),
        validFrom: line.validFrom.toISOString(),
      })),
    };
  });
}

export async function priceHistoryAction(
  id: string,
  productId: string,
): Promise<
  PricingResult<
    {
      validFrom: string;
      validTo: string | null;
      price: number;
      by: string;
      reason: string | null;
    }[]
  >
> {
  return run('pricing:read', async ({ companyId }) =>
    (await getContainer().pricingConfig.lineHistory(companyId, id, productId)).map((h) => ({
      validFrom: h.validFrom.toISOString(),
      validTo: iso(h.validTo),
      price: Number(h.price),
      by: h.createdBy,
      reason: h.reasonCode,
    })),
  );
}

// ── Reasons and lookups ──────────────────────────────────────────────────────

export interface PricingLookups {
  branches: { id: string; code: string; name: string }[];
  currencies: { code: string; name: string; isBase: boolean }[];
  groups: { id: string; code: string; name: string }[];
  channels: readonly string[];
  salesTypes: readonly string[];
  baseCurrency: string;
}

export async function getPricingLookupsAction(): Promise<PricingResult<PricingLookups>> {
  return run('pricing:read', async ({ companyId }) => {
    const { pricingConfig, branches: branchRepo } = getContainer();
    const [branchRows, currencyRows, groups, base] = await Promise.all([
      branchRepo.listByCompany(companyId),
      drizzleDb.select().from(currencies).where(eq(currencies.isEnabled, true)),
      pricingConfig.listGroups(companyId),
      baseCurrencyOf(drizzleDb, companyId),
    ]);
    return {
      branches: branchRows.map((b) => ({ id: b.id, code: b.code, name: b.name })),
      currencies: currencyRows.map((c) => ({
        code: c.code,
        name: c.name,
        isBase: c.code === base,
      })),
      groups: groups
        .filter((g) => g.isActive)
        .map((g) => ({ id: g.id, code: g.code, name: g.name })),
      channels: CHANNELS,
      salesTypes: SALES_TYPES,
      // Empty when the company has not marked a base currency: nothing is guessed on its behalf.
      baseCurrency: base ?? '',
    };
  });
}

export async function searchCustomersAction(
  q: string,
): Promise<PricingResult<{ id: string; number: string; name: string }[]>> {
  return run('pricing:read', ({ companyId }) =>
    getContainer().pricingConfig.searchCustomers(companyId, q),
  );
}

export async function searchProductsAction(
  q: string,
): Promise<PricingResult<{ id: string; name: string; sku: string; price: string | null }[]>> {
  return run('pricing:read', () => getContainer().pricingConfig.searchProducts(q));
}

// ── Price lists: changes ─────────────────────────────────────────────────────

export interface PriceListFormInput {
  code: string;
  name: string;
  description?: string | null;
  kind: PriceListKind;
  currency: string;
  taxInclusive: boolean;
  quantityMode: QuantityMode;
  priority: number;
  validFrom?: string | null;
  validTo?: string | null;
  scopes: Scopes;
}

const date = (v: string | null | undefined) => (v ? new Date(v) : null);

export async function createPriceListAction(
  input: PriceListFormInput,
  reason: Reason,
): Promise<PricingResult<{ id: string }>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const row = await getContainer().pricingConfig.createList(
      companyId,
      { ...input, validFrom: date(input.validFrom), validTo: date(input.validTo) },
      actor,
      reason,
    );
    revalidate();
    return { id: row.id };
  });
}

export async function updatePriceListAction(
  id: string,
  patch: Partial<Omit<PriceListFormInput, 'code' | 'currency' | 'kind'>>,
  reason: Reason,
): Promise<PricingResult<Gated<{ version: number }>>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const { validFrom, validTo, ...rest } = patch;
    const row = await getContainer().pricingConfig.updateListGated(
      companyId,
      id,
      {
        ...rest,
        ...(validFrom !== undefined ? { validFrom: date(validFrom) } : {}),
        ...(validTo !== undefined ? { validTo: date(validTo) } : {}),
      },
      actor,
      reason,
    );
    revalidate();
    return row;
  });
}

export async function activatePriceListAction(
  id: string,
  reason: Reason,
): Promise<
  PricingResult<
    | { status: PriceListStatus; pending: false }
    | { status: PriceListStatus; pending: true; message: string }
  >
> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    // Goes live now, or is held for the approvers when a workflow applies to price lists.
    const result = await getContainer().pricingConfig.requestActivation(
      companyId,
      id,
      actor,
      reason,
    );
    revalidate();
    revalidatePath('/admin/approvals', 'layout');
    return result.outcome === 'active'
      ? { status: 'active' as const, pending: false as const }
      : { status: 'draft' as const, pending: true as const, message: result.message };
  });
}

export async function retirePriceListAction(
  id: string,
  reason: Reason,
): Promise<PricingResult<{ status: PriceListStatus; pending: false }>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const row = await getContainer().pricingConfig.retire(companyId, id, actor, reason);
    revalidate();
    return { status: row.status, pending: false as const };
  });
}

export async function savePriceLinesAction(
  id: string,
  rows: {
    productId: string;
    price: number;
    tiers?: Tier[];
    floorPrice?: number | null;
    lockedUntil?: string | null;
  }[],
  reason: Reason,
  opts: { validFrom?: string | null; overrideLock?: boolean } = {},
): Promise<PricingResult<Gated<{ created: number; replaced: number; unchanged: number }>>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const result = await getContainer().pricingConfig.setLinesGated(
      companyId,
      id,
      rows.map<LineInput>((r) => ({ ...r, lockedUntil: date(r.lockedUntil) })),
      actor,
      reason,
      { validFrom: date(opts.validFrom) ?? undefined, overrideLock: opts.overrideLock },
    );
    revalidate();
    return result;
  });
}

/** The carton prices (prices of one of an item's own units) in force on a list. */
export async function unitPriceLinesAction(id: string) {
  return run('pricing:read', async ({ companyId }) => await getContainer().pricingConfig.unitLines(companyId, id));
}

/** Sets the price of one carton (or other unit) of an item on a list. On a list in force it may need approval, as a piece price does. */
export async function saveUnitPriceLineAction(
  id: string,
  row: { productId: string; unitId: string; price: number; tiers?: Tier[]; floorPrice?: number | null },
  reason: Reason,
): Promise<PricingResult<Gated<{ changed: boolean }>>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const result = await getContainer().pricingConfig.setUnitLineGated(companyId, id, row, actor, reason);
    revalidate();
    return result;
  });
}

export async function removeUnitPriceLineAction(id: string, productId: string, unitId: string, reason: Reason): Promise<PricingResult<Gated<{ removed: boolean }>>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const result = await getContainer().pricingConfig.removeUnitLineGated(companyId, id, productId, unitId, actor, reason);
    revalidate();
    return result;
  });
}

export async function removePriceLinesAction(
  id: string,
  productIds: string[],
  reason: Reason,
  opts: { overrideLock?: boolean } = {},
): Promise<PricingResult<Gated<{ removed: number }>>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const result = await getContainer().pricingConfig.removeLinesGated(
      companyId,
      id,
      productIds,
      actor,
      reason,
      opts,
    );
    revalidate();
    return result;
  });
}

/**
 * Reads a pasted or uploaded file of `sku, price, floor price, breaks, unit` ("50:90;100:85") and sets those prices. A row with a unit
 * (its code, like CT) is the price of one of that unit of the item, and its breaks count that unit; a row without one prices the
 * item's base unit. Either every row is valid and all are applied, or none are and each bad row is named.
 */
export async function importPriceLinesAction(
  id: string,
  csv: string,
  reason: Reason,
  opts: { validFrom?: string | null; overrideLock?: boolean } = {},
): Promise<PricingResult<Gated<{ created: number; replaced: number; unchanged: number; unitPrices: number }>>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const { rows: parsed, issues } = readPriceLinesCsv(csv);
    if (parsed.length === 0 && issues.length === 0)
      throw new PricingConfigError('INVALID', 'The file has no prices in it.');
    const skus = [...new Set(parsed.map((p) => p.sku))];
    const found = skus.length > 0
      ? await drizzleDb
          .select({ id: products.id, sku: products.sku })
          .from(products)
          .where(inArray(products.sku, skus))
      : [];
    const bySku = new Map(found.map((p) => [p.sku.toLowerCase(), p.id]));
    for (const p of parsed) {
      if (!bySku.has(p.sku.toLowerCase()))
        issues.push({
          path: `row ${p.row}`,
          message: `Row ${p.row}: no product has the SKU "${p.sku}".`,
        });
    }
    // A row with a unit must name one of that item's own units (not its base unit, which the row without a unit prices).
    const idOf = (p: (typeof parsed)[number]): string => required(bySku.get(p.sku.toLowerCase()), `the product ${p.sku}`);
    const unitRows = parsed.filter((p) => p.unit !== '' && bySku.has(p.sku.toLowerCase()));
    const unitsOf = unitRows.length === 0 ? [] : await getContainer().units.packagingForProducts([...new Set(unitRows.map(idOf))]);
    const unitIdOf = (p: (typeof parsed)[number]): string | null => unitsOf.find((u) => u.productId === idOf(p) && u.unitCode.toLowerCase() === p.unit.toLowerCase())?.unitId ?? null;
    for (const p of unitRows) {
      if (unitIdOf(p) === null)
        issues.push({ path: `row ${p.row}`, message: `Row ${p.row}: ${p.sku} has no unit ${p.unit}. Use the code of one of its own units, not its base unit.` });
    }
    if (issues.length > 0) {
      throw new PricingConfigError(
        'INVALID',
        `${issues.length} row${issues.length === 1 ? '' : 's'} could not be read. Nothing was changed.`,
        issues.slice(0, 20),
      );
    }
    const config = getContainer().pricingConfig;
    const baseRows = parsed.filter((p) => p.unit === '');
    const base =
      baseRows.length === 0
        ? ({ pending: false as const, created: 0, replaced: 0, unchanged: 0 })
        : await config.setLinesGated(
            companyId,
            id,
            baseRows.map((p) => ({ productId: idOf(p), price: p.price, floorPrice: p.floor, tiers: p.tiers })),
            actor,
            reason,
            { validFrom: date(opts.validFrom) ?? undefined, overrideLock: opts.overrideLock },
          );
    // The carton prices, one at a time through the same gate; the last row for an item and unit wins.
    const lastFor = new Map<string, (typeof parsed)[number]>();
    for (const p of unitRows) lastFor.set(`${idOf(p)}:${unitIdOf(p) ?? ''}`, p);
    let unitPrices = 0;
    const waiting: string[] = base.pending ? [base.message] : [];
    for (const p of lastFor.values()) {
      const done = await config.setUnitLineGated(companyId, id, { productId: idOf(p), unitId: required(unitIdOf(p), 'the unit'), price: p.price, floorPrice: p.floor, tiers: p.tiers }, actor, reason);
      if (done.pending) waiting.push(done.message);
      else if (done.changed) unitPrices += 1;
    }
    revalidate();
    if (waiting.length > 0) return { pending: true as const, message: [...new Set(waiting)].join(' ') };
    return { pending: false as const, created: base.pending ? 0 : base.created, replaced: base.pending ? 0 : base.replaced, unchanged: base.pending ? 0 : base.unchanged, unitPrices };
  });
}

// ── Customer groups ──────────────────────────────────────────────────────────

export interface CustomerGroupView {
  id: string;
  code: string;
  name: string;
  description: string | null;
  priority: number;
  isActive: boolean;
  memberCount: number;
}

export async function listCustomerGroupsAction(): Promise<PricingResult<CustomerGroupView[]>> {
  return run('pricing:read', async ({ companyId }) =>
    (await getContainer().pricingConfig.listGroups(companyId)).map((g) => ({
      id: g.id,
      code: g.code,
      name: g.name,
      description: g.description,
      priority: g.priority,
      isActive: g.isActive,
      memberCount: g.memberCount,
    })),
  );
}

export async function saveCustomerGroupAction(
  input: {
    id?: string;
    code: string;
    name: string;
    description?: string | null;
    priority: number;
    isActive: boolean;
  },
  reason: Reason,
): Promise<PricingResult<{ id: string }>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const row = await getContainer().pricingConfig.saveGroup(companyId, input, actor, reason);
    revalidate();
    return { id: row.id };
  });
}

export async function customerGroupMembersAction(
  groupId: string,
  search?: string,
): Promise<
  PricingResult<{ id: string; number: string; name: string; email: string | null }[]>
> {
  return run('pricing:read', ({ companyId }) =>
    getContainer().pricingConfig.groupMembers(companyId, groupId, search),
  );
}

export interface CustomerGroupOfCustomer {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  pricesSales: boolean;
}

/** The groups one customer is in, for the customer card. */
export async function customerGroupsOfAction(customerId: string): Promise<PricingResult<CustomerGroupOfCustomer[]>> {
  return run('pricing:read', async ({ companyId }) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) return [];
    const rows = await getContainer().pricingConfig.groupsOfCustomer(companyId, customerId);
    return rows.map((g) => ({ id: g.id, code: g.code, name: g.name, isActive: g.isActive, pricesSales: g.pricesSales }));
  });
}

export async function changeGroupMembersAction(
  groupId: string,
  change: { add?: string[]; remove?: string[] },
  reason: Reason,
): Promise<PricingResult<{ added: number; removed: number }>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const r = await getContainer().pricingConfig.changeMembers(
      companyId,
      groupId,
      change,
      actor,
      reason,
    );
    revalidate();
    return r;
  });
}

// ── Rules (weights) ──────────────────────────────────────────────────────────

export async function getWeightsAction(): Promise<PricingResult<SpecificityWeights>> {
  return run('pricing:read', ({ companyId }) => getContainer().pricingConfig.getWeights(companyId));
}

export async function setWeightsAction(
  patch: Partial<SpecificityWeights>,
  reason: Reason,
): Promise<PricingResult<SpecificityWeights>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    const r = await getContainer().pricingConfig.setWeights(companyId, patch, actor, reason);
    revalidate();
    return r;
  });
}

export async function resetWeightsAction(
  reason: Reason,
): Promise<PricingResult<SpecificityWeights>> {
  return run('pricing:manage', async ({ companyId, actor }) => {
    await getContainer().pricingConfig.resetWeights(companyId, actor, reason);
    revalidate();
    return getContainer().pricingConfig.getWeights(companyId);
  });
}

// ── Price check (the simulator) ──────────────────────────────────────────────

export interface PriceCheckInput {
  productId: string;
  /** In the item's base unit, or in `unitId` when one is given. */
  quantity: number;
  /** One of the item's own units (a carton): `quantity` then counts it. */
  unitId?: string | null;
  customerId?: string | null;
  branchId?: string | null;
  salesType?: string | null;
  channel?: string | null;
  route?: string | null;
  country?: string | null;
  currency?: string | null;
  /** ISO date-time; defaults to now. */
  at?: string | null;
}

export interface PriceCheckResult {
  /** Set when the check was made in a unit of the item (a carton): `count` of them, each holding `size` of the base unit, and what one comes to. */
  unit?: { code: string; count: number; size: number; unitPrice: number | null };
  product: { id: string; name: string; sku: string; standardPrice: number | null };
  result: PriceResult;
  /** The winning group of the customer, if any, by name. */
  groupName: string | null;
}

/** Runs the real engine without saving anything: the answer is the answer an order would get. */
export async function checkPriceAction(
  input: PriceCheckInput,
): Promise<PricingResult<PriceCheckResult>> {
  return run('pricing:read', async ({ companyId }) => {
    const { pricing } = getContainer();
    const [p] = await drizzleDb
      .select()
      .from(products)
      .where(eq(products.id, input.productId))
      .limit(1);
    if (!p || p.deletedAt)
      throw new PricingConfigError('NOT_FOUND', 'That product does not exist.');
    const inclusive = p.isTaxInclusive !== false;
    const sale = {
      customerId: input.customerId || null,
      branchId: input.branchId || null,
      salesType: input.salesType || null,
      channel: input.channel || null,
      route: input.route || null,
      country: input.country || null,
      currency: input.currency || null,
      at: input.at ? new Date(input.at) : undefined,
    };
    // In a unit of the item (a carton): the quantity counts that unit, and the engine is asked in the base unit with the unit's price.
    const count = Number(input.quantity);
    const unitRow = has(input.unitId) && input.unitId !== p.baseUnitId ? (await getContainer().units.packagingOf(p.id)).find((u) => u.unitId === input.unitId) : undefined;
    if (has(input.unitId) && input.unitId !== p.baseUnitId && unitRow === undefined)
      throw new PricingConfigError('INVALID', 'That unit is not one of this item\u2019s units.');
    const size = unitRow === undefined ? 1 : Number(unitRow.qtyPerBase);
    const [result] = await pricing.priceLines(companyId, sale, [
      {
        productId: p.id,
        quantity: count * size,
        standardPrice: p.price == null ? null : Number(p.price),
        taxRate: p.taxRate == null ? 0 : Number(p.taxRate),
        lineTaxInclusive: inclusive,
        standardTaxInclusive: inclusive,
        ...(unitRow === undefined ? {} : { unit: { id: unitRow.unitId, code: unitRow.unitCode, qtyPerBase: size, price: unitRow.price === null ? null : Number(unitRow.price) } }),
      },
    ]);
    const groupId = result!.trace.inputs.customerGroupId;
    const groupName = groupId
      ? ((
          await drizzleDb
            .select({ name: customerGroups.name })
            .from(customerGroups)
            .where(eq(customerGroups.id, groupId))
            .limit(1)
        )[0]?.name ?? null)
      : null;
    return {
      ...(unitRow === undefined ? {} : { unit: { code: unitRow.unitCode, count, size, unitPrice: result?.lineTotal == null || !(count > 0) ? null : Math.round((result.lineTotal / count) * 1e4) / 1e4 } }),
      product: {
        id: p.id,
        name: p.name,
        sku: p.sku,
        standardPrice: p.price == null ? null : Number(p.price),
      },
      result: result!,
      groupName,
    };
  });
}

/**
 * Prices the lines of a quote being typed, so the screen shows the price the save will use. Needs
 * only the right to write quotes; saving still prices on the server.
 */
export async function previewQuotePricesAction(input: {
  customerId?: string | null;
  paymentMethod?: string | null;
  /** `quantity` is in the line's own unit (`unitId`, one of the product's units; the base unit when left out). */
  lines: { productId: string; quantity: number; unitId?: string | null }[];
}): Promise<PricingResult<{ unitPrice: number | null; trace: PriceResult['trace'] }[]>> {
  return run('quotes:create', async ({ companyId }) => {
    const { pricing, branches: branchRepo } = getContainer();
    if (input.lines.length === 0) return [];
    if (input.lines.length > 200)
      throw new PricingConfigError('TOO_MANY', 'Too many lines to price at once.');
    const rows = await drizzleDb
      .select()
      .from(products)
      .where(
        inArray(
          products.id,
          input.lines.map((l) => l.productId),
        ),
      );
    const byId = new Map(rows.map((p) => [p.id, p]));
    const branch = await branchRepo.getDefault(companyId);
    // Priced in each product's base unit; the answer is given back per the unit the line was typed in.
    const factors = await getContainer().unitWriter.lineFactors(input.lines, (id) => byId.get(id)?.baseUnitId);
    const factorOf = new Map(input.lines.map((l, i) => [l, factors[i] ?? 1]));
    const lines = input.lines
      .filter((l) => byId.has(l.productId) && l.quantity > 0)
      .map((l) => ({ ...l, source: l, quantity: roundQty(l.quantity * (factorOf.get(l) ?? 1)) }));
    // A line in a unit (a carton) is priced by the unit's own price when there is one, as the save will price it.
    const inUnits = lines.filter((l) => (factorOf.get(l.source) ?? 1) !== 1 && has(l.unitId));
    const unitRows = inUnits.length === 0 ? [] : await getContainer().units.packagingForProducts([...new Set(inUnits.map((l) => l.productId))]);
    const unitFacts = new Map(unitRows.map((r) => [`${r.productId}:${r.unitId}`, { id: r.unitId, code: r.unitCode, qtyPerBase: Number(r.qtyPerBase), price: r.price === null ? null : Number(r.price) }]));
    const results = await pricing.priceLines(
      companyId,
      {
        customerId: input.customerId || null,
        branchId: branch?.id ?? null,
        salesType: input.paymentMethod === 'on_account' ? 'credit' : 'cash',
        channel: 'sales_order',
      },
      lines.map((l) => {
        const p = byId.get(l.productId)!;
        const inclusive = p.isTaxInclusive !== false;
        const unit = has(l.unitId) ? unitFacts.get(`${l.productId}:${l.unitId}`) : undefined;
        return {
          productId: l.productId,
          quantity: l.quantity,
          standardPrice: p.price == null ? null : Number(p.price),
          taxRate: p.taxRate == null ? 0 : Number(p.taxRate),
          lineTaxInclusive: inclusive,
          standardTaxInclusive: inclusive,
          ...(unit === undefined ? {} : { unit }),
        };
      }),
    );
    // Line discounts apply on top of the list price, so the editor shows what the save will use.
    const priced = lines.flatMap((l, i) => {
      const r = results[i]!;
      const p = byId.get(l.productId)!;
      return r.unitPrice == null || r.lineTotal == null
        ? []
        : [
            {
              at: i,
              item: {
                productId: l.productId,
                quantity: l.quantity,
                unitPrice: r.unitPrice,
                lineTotal: r.lineTotal,
                taxRate: p.taxRate == null ? 0 : Number(p.taxRate),
                lineTaxInclusive: p.isTaxInclusive !== false,
                explicitFloorUnit: r.trace.floorPrice ?? null,
                trace: r.trace,
              },
            },
          ];
    });
    const basket = await getContainer().discounts.evaluate(
      companyId,
      {
        customerId: input.customerId || null,
        branchId: branch?.id ?? null,
        salesType: input.paymentMethod === 'on_account' ? 'credit' : 'cash',
        channel: 'sales_order',
        paymentMethod: input.paymentMethod ?? null,
      },
      priced.map((x) => x.item),
      { stages: { order: false } },
    );
    const discounted = new Map(priced.map((x, n) => [x.at, basket.lines[n]!]));
    for (const [i, b] of discounted)
      if (b.lineDiscount > 0 || b.trace.considered.length > 0)
        results[i] = {
          unitPrice: b.unitPriceAfter,
          lineTotal: b.lineTotalAfter,
          trace: { ...results[i]!.trace, discounts: b.trace },
        };
    // Answers line for line, in the order asked.
    const answered = new Map(
      lines.flatMap((l, i) => {
        const r = results[i];
        return r === undefined ? [] : [[l.source, r] as const];
      }),
    );
    return input.lines.map((l) => {
      const r = answered.get(l);
      return r
        ? { unitPrice: r.unitPrice === null ? null : priceOfOneTyped({ unitPrice: r.unitPrice, lineTotal: r.lineTotal, discounted: r.trace.discounts !== undefined }, l.quantity, factorOf.get(l) ?? 1), trace: r.trace }
        : {
            unitPrice: null,
            trace: { ...emptyTrace(l.productId), steps: ['This line cannot be priced.'] },
          };
    });
  });
}

function emptyTrace(productId: string): PriceResult['trace'] {
  return {
    engineVersion: 1,
    at: new Date().toISOString(),
    inputs: { productId, quantity: 0, currency: '' },
    candidates: [],
    steps: [],
    source: 'none',
    unitPrice: null,
    lineTotal: null,
  };
}

/** What the price editor needs to know about one item: the units it is kept in, the standard price, and what the list already says. */
export interface PriceItemFacts {
  productId: string;
  name: string;
  sku: string;
  baseUnit: { code: string; name: string };
  /** The standard price of one of the item's own unit; null when none is set. */
  standardPrice: number | null;
  units: {
    /** Empty for the item's own unit. */
    unitId: string;
    code: string;
    name: string;
    /** How many of the item's own unit one of this holds (1 for the own unit). */
    perBase: number;
    /** The price set on the item for one of this unit, when there is one; the standard price times `perBase` otherwise. */
    standardPrice: number | null;
    standardIsSet: boolean;
    /** What this list already says for the unit, if anything. */
    line: { price: number; tiers: Tier[]; floorPrice: number | null; lockedUntil: string | null } | null;
  }[];
}

export async function priceItemFactsAction(listId: string, productId: string): Promise<PricingResult<PriceItemFacts>> {
  return run('pricing:read', async ({ companyId }) => {
    if (typeof productId !== 'string' || productId === '' || productId.length > 100) throw new PricingConfigError('INVALID', 'Choose the item first.');
    const c = getContainer();
    const [item] = await drizzleDb
      .select({ id: products.id, name: products.name, sku: products.sku, price: products.price, standardPrice: products.standardPrice, unitCode: unitsOfMeasure.code, unitName: unitsOfMeasure.name })
      .from(products)
      .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, products.baseUnitId))
      .where(eq(products.id, productId));
    if (item === undefined) throw new PricingConfigError('INVALID', 'That item could not be found.');
    const others = await drizzleDb
      .select({ unitId: productUnits.unitId, code: unitsOfMeasure.code, name: unitsOfMeasure.name, per: productUnits.qtyPerBase, price: productUnits.price })
      .from(productUnits)
      .innerJoin(unitsOfMeasure, eq(unitsOfMeasure.id, productUnits.unitId))
      .where(eq(productUnits.productId, productId));
    const standard = effectiveStandardPrice({ price: num(item.price), standardPrice: num(item.standardPrice) });
    const baseLines = await c.pricingConfig.listLines(companyId, listId, { search: item.sku, page: 1, pageSize: 5 });
    const baseLine = baseLines.rows.find((r) => r.line.productId === productId)?.line ?? null;
    const unitLines = (await c.pricingConfig.unitLines(companyId, listId)).filter((l) => l.productId === productId);
    const tiers = (t: { fromQty: unknown; price: unknown }[] | null | undefined): Tier[] => (t ?? []).map((x) => ({ fromQty: Number(x.fromQty), price: Number(x.price) }));
    return {
      productId: item.id,
      name: item.name,
      sku: item.sku,
      baseUnit: { code: item.unitCode, name: item.unitName },
      standardPrice: standard,
      units: [
        {
          unitId: '',
          code: item.unitCode,
          name: item.unitName,
          perBase: 1,
          standardPrice: standard,
          standardIsSet: standard !== null,
          line: baseLine === null ? null : { price: Number(baseLine.price), tiers: tiers(baseLine.tiers), floorPrice: num(baseLine.floorPrice), lockedUntil: iso(baseLine.lockedUntil) },
        },
        ...others
          .filter((o) => o.code !== item.unitCode)
          .map((o) => {
            const per = Number(o.per);
            const set = num(o.price);
            const line = unitLines.find((l) => l.unitId === o.unitId);
            return {
              unitId: o.unitId,
              code: o.code,
              name: o.name,
              perBase: per,
              standardPrice: set ?? (standard === null ? null : Math.round(standard * per * 100) / 100),
              standardIsSet: set !== null,
              line: line === undefined ? null : { price: line.price, tiers: line.tiers, floorPrice: line.floorPrice, lockedUntil: null },
            };
          }),
      ],
    };
  });
}

const objectOfInput = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/** A page of the prices in a list, piece prices and carton prices together, for what was asked. The request is untrusted and read again here. */
export async function priceLineRegisterAction(listId: string, input: unknown): Promise<PricingResult<{ rows: PriceLineRow[]; nextCursor: string | null; exportFiles: boolean }>> {
  return run('pricing:read', async ({ companyId }) => {
    await getContainer().pricingConfig.getList(companyId, listId);
    const raw = objectOfInput(input);
    const cursor = typeof raw.cursor === 'string' && raw.cursor.length > 0 ? raw.cursor.slice(0, 600) : null;
    const page = await listPriceLines(drizzleDb, listId, readPriceLineFilter(raw), cursor);
    return { rows: page.rows, nextCursor: page.next, exportFiles: await canPermission('reports:export') };
  });
}

/** The figures over everything a request for the prices in a list matches. */
export async function priceLineTotalsAction(listId: string, input: unknown): Promise<PricingResult<PriceLineTotals>> {
  return run('pricing:read', async ({ companyId }) => {
    await getContainer().pricingConfig.getList(companyId, listId);
    return await priceLineTotals(drizzleDb, listId, readPriceLineFilter(objectOfInput(input)));
  });
}
