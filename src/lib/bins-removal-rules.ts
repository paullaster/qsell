/**
 * Removal rules as data: when each applies and which method it uses. Checked as typed, matched in order, the first match wins, and
 * what no rule matches gets the default for the product (soonest expiry for dated stock, oldest first for batches, the nearest bin
 * otherwise). Pure. Design: docs/architecture/bins-and-putaway.md §4.9 and §11.1.
 */

import { isRemovalMethod, type RemovalMethod } from '@/lib/bins-removal';
import type { TrackingKind } from '@/lib/lots';

export interface RemovalConditions {
  productIds?: readonly string[];
  categoryIds?: readonly string[];
  tracking?: readonly TrackingKind[];
  channels?: readonly string[];
  customerIds?: readonly string[];
}

export interface RemovalRule {
  id: string;
  name: string;
  conditions: RemovalConditions;
  method: RemovalMethod;
  /** The whole line has to come from one batch. */
  oneLot: boolean;
}

/** What is known about the line being taken out, to see which rule applies. */
export interface RemovalContext {
  productId: string;
  categoryId: string | null;
  tracking: TrackingKind;
  channel?: string | null;
  customerId?: string | null;
}

export const defaultRemovalMethod = (tracking: TrackingKind): RemovalMethod => {
  if (tracking === 'lot_expiry') return 'fefo';
  if (tracking === 'lot') return 'fifo';
  return 'nearest';
};

export function matchesRemoval(rule: Pick<RemovalRule, 'conditions'>, ctx: RemovalContext): boolean {
  const c = rule.conditions;
  if (c.productIds !== undefined && !c.productIds.includes(ctx.productId)) return false;
  if (c.categoryIds !== undefined && (ctx.categoryId === null || !c.categoryIds.includes(ctx.categoryId))) return false;
  if (c.tracking !== undefined && !c.tracking.includes(ctx.tracking)) return false;
  if (c.channels !== undefined && (ctx.channel === undefined || ctx.channel === null || !c.channels.includes(ctx.channel))) return false;
  if (c.customerIds !== undefined && (ctx.customerId === undefined || ctx.customerId === null || !c.customerIds.includes(ctx.customerId))) return false;
  return true;
}

/** The method and the batch restriction for a line: the first rule in the given order that matches, or the product's default. */
export function chooseRemoval(rules: readonly RemovalRule[], ctx: RemovalContext): { method: RemovalMethod; oneLot: boolean; ruleId: string | null; why: string } {
  const hit = rules.find((r) => matchesRemoval(r, ctx));
  if (hit !== undefined) return { method: hit.method, oneLot: hit.oneLot, ruleId: hit.id, why: `rule "${hit.name}"` };
  return { method: defaultRemovalMethod(ctx.tracking), oneLot: false, ruleId: null, why: 'the default for this product' };
}

export interface RemovalRuleInput {
  name?: unknown;
  method?: unknown;
  sequence?: unknown;
  locationId?: unknown;
  conditions?: unknown;
  oneLot?: unknown;
}

export interface CheckedRemovalRule {
  name: string;
  method: RemovalMethod;
  sequence: number;
  conditions: RemovalConditions;
  oneLot: boolean;
}

const asObject = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strings = (v: unknown, max: number): string[] | null => (Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= 100) ? (v as string[]) : null);
const TRACKING: readonly TrackingKind[] = ['none', 'lot', 'lot_expiry'];
const CHANNELS = ['ecommerce', 'sales_order', 'pos_cash_sale', 'sales_invoice', 'credit_sale', 'van', 'transfer'];

export function checkRemovalRule(input: RemovalRuleInput): { ok: true; rule: CheckedRemovalRule } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name === '' || name.length > 80) return { ok: false, error: 'Give the rule a name of up to 80 characters.' };
  if (!isRemovalMethod(input.method)) return { ok: false, error: 'Choose which stock goes first.' };
  const sequence = input.sequence === undefined || input.sequence === '' ? 100 : Number(input.sequence);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9999) return { ok: false, error: 'The order is a whole number from 1 to 9999; rules run from the lowest.' };
  if (input.oneLot !== undefined && typeof input.oneLot !== 'boolean') return { ok: false, error: 'Say whether a line must come from one batch.' };

  const c = asObject(input.conditions);
  const conditions: { -readonly [K in keyof RemovalConditions]: RemovalConditions[K] } = {};
  for (const key of ['productIds', 'categoryIds', 'customerIds'] as const) {
    if (c[key] === undefined) continue;
    const list = strings(c[key], 50);
    if (list === null) return { ok: false, error: 'Choose up to 50 products, categories or customers, or none to cover all.' };
    if (list.length > 0) conditions[key] = [...new Set(list)];
  }
  if (c.tracking !== undefined) {
    const list = strings(c.tracking, 3);
    if (list === null || list.some((x) => !(TRACKING as readonly string[]).includes(x))) return { ok: false, error: 'Choose how the products are followed from the list.' };
    if (list.length > 0) conditions.tracking = [...new Set(list)] as TrackingKind[];
  }
  if (c.channels !== undefined) {
    const list = strings(c.channels, 10);
    if (list === null || list.some((x) => !CHANNELS.includes(x))) return { ok: false, error: 'Choose the channels from the list.' };
    if (list.length > 0) conditions.channels = [...new Set(list)];
  }
  return { ok: true, rule: { name, method: input.method, sequence, conditions, oneLot: input.oneLot === true } };
}
