/**
 * Put-away: choosing the bin, or bins, that arriving stock goes into. Pure: the caller reads the candidate bins from the database and
 * this decides, and says why. Design: docs/architecture/bins-and-putaway.md §4.9 and §10.
 *
 * A bin must pass the hard filters first (it is a live bin, stock is put away in it, it is not blocked, it is of the right storage
 * class, its mixing rule would hold, it has room). Rules are then tried in order; the first rule that finds a bin decides. Capacity
 * here is in units; limits by weight and volume are kept on the bin but not used yet.
 */

import type { BinRole, MixingRule, StorageClass } from '@/lib/bins';

export const PUTAWAY_METHODS = [
  'pick_face',
  'default_bin',
  'same_product_same_lot',
  'same_product',
  'empty_bin',
  'bulk_by_capacity',
  'nearest_to_dock',
  'fixed_bin',
] as const;
export type PutawayMethod = (typeof PUTAWAY_METHODS)[number];
export const isPutawayMethod = (v: unknown): v is PutawayMethod =>
  typeof v === 'string' && (PUTAWAY_METHODS as readonly string[]).includes(v);

export const PUTAWAY_METHOD_WORDS: Record<PutawayMethod, { label: string; hint: string }> = {
  pick_face: {
    label: 'The product’s pick face',
    hint: 'Fills its pick face up to the maximum, if it has room',
  },
  default_bin: {
    label: 'The product’s default or preferred bin',
    hint: 'The bin set for this product, if it has room',
  },
  same_product_same_lot: {
    label: 'A bin already holding this batch',
    hint: 'Keeps a batch together',
  },
  same_product: { label: 'A bin already holding this product', hint: 'Keeps a product together' },
  empty_bin: { label: 'An empty bin', hint: 'The best empty bin that suits the product' },
  bulk_by_capacity: {
    label: 'The bin that fits best',
    hint: 'The smallest bin that holds it all, or the roomiest ones in turn',
  },
  nearest_to_dock: {
    label: 'The bin nearest the dock',
    hint: 'The earliest place in the walking order, for fast sellers',
  },
  fixed_bin: { label: 'A bin named in the rule', hint: 'Always the same bin or bins' },
};

export const TIE_BREAKS = [
  'ranking',
  'pick_sequence',
  'fullest_first',
  'emptiest_first',
  'code',
] as const;
export type TieBreak = (typeof TIE_BREAKS)[number];
export const isTieBreak = (v: unknown): v is TieBreak =>
  typeof v === 'string' && (TIE_BREAKS as readonly string[]).includes(v);

export const DOCUMENT_KINDS = [
  'purchase_receipt',
  'customer_return',
  'transfer_in',
  'count',
  'other',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export interface PutawayBin {
  id: string;
  fullCode: string;
  path: string;
  pickSequence: number | null;
  ranking: number;
  isSystem: boolean;
  role: BinRole;
  storageClass: StorageClass;
  /** The bin's own rule, or the one its type gives. */
  mixing: MixingRule;
  allowsPutaway: boolean;
  blockInbound: boolean;
  /** Units the bin can hold, or null for no limit. */
  capacityUnits: number | null;
  /** Units of anything now in the bin. */
  usedUnits: number;
  /** What is in it now, one entry for each product and batch. */
  contents: readonly { productId: string; lotId: string | null; quantity: number }[];
}

export interface PutawayProduct {
  id: string;
  /** The class of bin it must go in, or null when any will do. */
  storageClass: StorageClass | null;
  velocity: 'A' | 'B' | 'C' | null;
  tracksLots: boolean;
}

export interface PutawayRule {
  id: string;
  name: string;
  conditions: {
    productIds?: readonly string[];
    storageClass?: StorageClass;
    velocity?: readonly ('A' | 'B' | 'C')[];
    documentKinds?: readonly DocumentKind[];
    tracksLots?: boolean;
  };
  method: PutawayMethod;
  target: {
    /** Only bins at or under this path (`A/03`). */
    pathPrefix?: string;
    roles?: readonly BinRole[];
    storageClass?: StorageClass;
    binIds?: readonly string[];
  };
  tieBreaks: readonly TieBreak[];
  constraints: { respectCapacity: boolean; respectClass: boolean; respectMixing: boolean };
}

export interface PutawayRequest {
  product: PutawayProduct;
  lotId: string | null;
  quantity: number;
  documentKind: DocumentKind;
  /** The product's own bins in this location. */
  pickFace: { binId: string; max: number; current: number } | null;
  defaultBinId: string | null;
  preferredBinId: string | null;
}

export interface PutawayPart {
  binId: string;
  fullCode: string;
  quantity: number;
  ruleId: string;
  ruleName: string;
  /** In words, for the person who asks why. */
  why: string;
}

export interface TraceLine {
  ruleId: string | null;
  ruleName: string;
  /** Whether the rule applied to this product and document at all. */
  applied: boolean;
  considered: number;
  /** Why it did not apply, or what it chose, in words. */
  note: string;
}

export interface PutawayResult {
  parts: PutawayPart[];
  /** What no rule found a place for; it stays in the receiving bin. */
  unplaced: number;
  trace: TraceLine[];
}

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);
const unmilli = (n: number): number => n / SCALE;
const FAR = Number.MAX_SAFE_INTEGER;

/** Room left in a bin, in thousandths; very large when it has no limit. */
const roomOf = (b: PutawayBin): number =>
  b.capacityUnits === null ? FAR : Math.max(0, milli(b.capacityUnits) - milli(b.usedUnits));

function appliesTo(rule: PutawayRule, req: PutawayRequest): string | null {
  const c = rule.conditions;
  if (c.productIds !== undefined && !c.productIds.includes(req.product.id))
    return 'it is for other products';
  if (c.storageClass !== undefined && req.product.storageClass !== c.storageClass)
    return `it is for ${c.storageClass} products`;
  if (
    c.velocity !== undefined &&
    (req.product.velocity === null || !c.velocity.includes(req.product.velocity))
  )
    return 'it is for other sales speeds';
  if (c.documentKinds !== undefined && !c.documentKinds.includes(req.documentKind))
    return 'it is for other kinds of arrival';
  if (c.tracksLots !== undefined && c.tracksLots !== req.product.tracksLots)
    return c.tracksLots
      ? 'it is for products followed by batch'
      : 'it is for products not followed by batch';
  return null;
}

/** The bins that pass the hard filters for this product, with the room each has. */
function qualifying(
  bins: readonly PutawayBin[],
  rule: PutawayRule,
  req: PutawayRequest,
): { bin: PutawayBin; room: number }[] {
  const t = rule.target;
  const out: { bin: PutawayBin; room: number }[] = [];
  for (const bin of bins) {
    if (bin.isSystem || !bin.allowsPutaway || bin.blockInbound) continue;
    if (
      t.pathPrefix !== undefined &&
      bin.path !== t.pathPrefix &&
      !bin.path.startsWith(`${t.pathPrefix}/`)
    )
      continue;
    if (t.roles !== undefined && !t.roles.includes(bin.role)) continue;
    if (t.storageClass !== undefined && bin.storageClass !== t.storageClass) continue;
    if (t.binIds !== undefined && !t.binIds.includes(bin.id)) continue;
    if (
      rule.constraints.respectClass &&
      req.product.storageClass !== null &&
      bin.storageClass !== req.product.storageClass
    )
      continue;
    if (rule.constraints.respectMixing) {
      const others = bin.contents.filter((c) => c.quantity > 0);
      if (bin.mixing === 'one_product' && others.some((c) => c.productId !== req.product.id))
        continue;
      if (
        bin.mixing === 'one_lot' &&
        others.some((c) => c.productId !== req.product.id || c.lotId !== req.lotId)
      )
        continue;
    }
    const room = rule.constraints.respectCapacity ? roomOf(bin) : FAR;
    if (room <= 0) continue;
    out.push({ bin, room });
  }
  return out;
}

const holds = (bin: PutawayBin, req: PutawayRequest, sameLot: boolean): boolean =>
  bin.contents.some(
    (c) => c.productId === req.product.id && c.quantity > 0 && (!sameLot || c.lotId === req.lotId),
  );

/** Orders candidates by the rule's tie-breaks, then by code so the answer is the same every time. */
function ordered<T extends { bin: PutawayBin }>(
  list: readonly T[],
  tieBreaks: readonly TieBreak[],
): T[] {
  const rank = (k: TieBreak, x: PutawayBin, y: PutawayBin): number => {
    switch (k) {
      case 'ranking':
        return y.ranking - x.ranking;
      case 'pick_sequence':
        return (x.pickSequence ?? FAR) - (y.pickSequence ?? FAR);
      case 'fullest_first':
        return y.usedUnits - x.usedUnits;
      case 'emptiest_first':
        return x.usedUnits - y.usedUnits;
      case 'code':
        return x.fullCode.localeCompare(y.fullCode);
    }
  };
  const keys: readonly TieBreak[] = [...tieBreaks, 'code'];
  return [...list].sort((a, b) => keys.map((k) => rank(k, a.bin, b.bin)).find((n) => n !== 0) ?? 0);
}

/** Gives each bin in turn as much of the quantity as it has room for. */
function spread(
  list: readonly { bin: PutawayBin; room: number }[],
  quantity: number,
): { bin: PutawayBin; take: number }[] {
  let need = milli(quantity);
  const out: { bin: PutawayBin; take: number }[] = [];
  for (const { bin, room } of list) {
    if (need <= 0) break;
    const take = Math.min(need, room);
    out.push({ bin, take });
    need -= take;
  }
  return out;
}

interface Choice {
  picks: { bin: PutawayBin; take: number }[];
  what: string;
}

function choose(
  rule: PutawayRule,
  req: PutawayRequest,
  bins: readonly PutawayBin[],
  need: number,
): Choice | null {
  const cands = qualifying(bins, rule, req);
  const byId = new Map(cands.map((c) => [c.bin.id, c]));
  const tie = rule.tieBreaks;
  switch (rule.method) {
    case 'pick_face': {
      const face = req.pickFace;
      const c = face === null ? undefined : byId.get(face.binId);
      if (face === null || c === undefined) return null;
      const room = Math.min(c.room, Math.max(0, milli(face.max) - milli(face.current)));
      return room <= 0
        ? null
        : {
            picks: [{ bin: c.bin, take: Math.min(need, room) }],
            what: `its pick face, ${String(unmilli(room))} of room under the maximum`,
          };
    }
    case 'default_bin': {
      for (const id of [req.defaultBinId, req.preferredBinId]) {
        const c = id === null ? undefined : byId.get(id);
        if (c !== undefined)
          return {
            picks: [{ bin: c.bin, take: Math.min(need, c.room) }],
            what: id === req.defaultBinId ? 'its default bin' : 'its preferred bin',
          };
      }
      return null;
    }
    case 'fixed_bin': {
      const first = ordered(
        cands.filter((c) => rule.target.binIds?.includes(c.bin.id) === true),
        tie,
      );
      const picks = spread(first, unmilli(need));
      return picks.length === 0 ? null : { picks, what: 'the bin named in the rule' };
    }
    case 'same_product_same_lot':
    case 'same_product': {
      const same = rule.method === 'same_product_same_lot';
      const picks = spread(
        ordered(
          cands.filter((c) => holds(c.bin, req, same)),
          tie,
        ),
        unmilli(need),
      );
      return picks.length === 0
        ? null
        : {
            picks,
            what: same ? 'a bin already holding this batch' : 'a bin already holding this product',
          };
    }
    case 'empty_bin': {
      const picks = spread(
        ordered(
          cands.filter((c) => c.bin.contents.every((x) => x.quantity <= 0)),
          tie,
        ),
        unmilli(need),
      );
      return picks.length === 0 ? null : { picks, what: 'an empty bin' };
    }
    case 'nearest_to_dock': {
      const picks = spread(ordered(cands, ['pick_sequence', ...tie]), unmilli(need));
      return picks.length === 0 ? null : { picks, what: 'the nearest bin to the dock with room' };
    }
    case 'bulk_by_capacity': {
      // The smallest bin that takes it all; otherwise the roomiest, one after another.
      const whole = ordered(
        cands.filter((c) => c.room >= need),
        tie,
      ).sort((a, b) => a.room - b.room);
      const first = whole[0];
      if (first !== undefined)
        return { picks: [{ bin: first.bin, take: need }], what: 'the bin that fits it best' };
      const picks = spread(
        ordered(cands, tie).sort((a, b) => b.room - a.room),
        unmilli(need),
      );
      return picks.length === 0 ? null : { picks, what: 'the roomiest bins, one after another' };
    }
  }
}

/**
 * Where arriving stock goes. Rules are tried in order and the first that finds a bin decides, with one exception: a rule that finds
 * room for only part of the quantity passes the rest to the next rule, so a pick face that is nearly full tops up and the remainder
 * goes to reserve storage. What no rule places is returned as `unplaced`.
 */
export function suggestPutaway(
  req: PutawayRequest,
  bins: readonly PutawayBin[],
  rules: readonly PutawayRule[],
): PutawayResult {
  const parts: PutawayPart[] = [];
  const trace: TraceLine[] = [];
  const taken = new Map<string, number>();
  let need = milli(req.quantity);
  for (const rule of rules) {
    if (need <= 0) break;
    const skip = appliesTo(rule, req);
    if (skip !== null) {
      trace.push({
        ruleId: rule.id,
        ruleName: rule.name,
        applied: false,
        considered: 0,
        note: `Skipped: ${skip}.`,
      });
      continue;
    }
    // Bins already given some of this arrival have less room for the next rule.
    const view = bins.map((b) =>
      taken.has(b.id)
        ? {
            ...b,
            usedUnits: b.usedUnits + unmilli(taken.get(b.id) ?? 0),
            contents: [
              ...b.contents,
              {
                productId: req.product.id,
                lotId: req.lotId,
                quantity: unmilli(taken.get(b.id) ?? 0),
              },
            ],
          }
        : b,
    );
    const found = choose(rule, req, view, need);
    if (found === null) {
      trace.push({
        ruleId: rule.id,
        ruleName: rule.name,
        applied: true,
        considered: qualifying(view, rule, req).length,
        note: 'No bin found.',
      });
      continue;
    }
    for (const { bin, take } of found.picks) {
      if (take <= 0) continue;
      parts.push({
        binId: bin.id,
        fullCode: bin.fullCode,
        quantity: unmilli(take),
        ruleId: rule.id,
        ruleName: rule.name,
        why: `${bin.fullCode}: ${found.what}`,
      });
      taken.set(bin.id, (taken.get(bin.id) ?? 0) + take);
      need -= take;
    }
    trace.push({
      ruleId: rule.id,
      ruleName: rule.name,
      applied: true,
      considered: qualifying(view, rule, req).length,
      note: `Chose ${found.picks.map((p) => p.bin.fullCode).join(', ')}: ${found.what}.`,
    });
  }
  return { parts, unplaced: unmilli(Math.max(need, 0)), trace };
}

/** The rules a company gets before it writes any (design §10.3). */
export const DEFAULT_PUTAWAY_RULES: readonly Omit<PutawayRule, 'id'>[] = [
  {
    name: 'Pick face with room',
    conditions: {},
    method: 'pick_face',
    target: {},
    tieBreaks: ['ranking', 'pick_sequence'],
    constraints: { respectCapacity: true, respectClass: true, respectMixing: true },
  },
  {
    name: 'Same product and batch',
    conditions: {},
    method: 'same_product_same_lot',
    target: {},
    tieBreaks: ['ranking', 'pick_sequence'],
    constraints: { respectCapacity: true, respectClass: true, respectMixing: true },
  },
  {
    name: 'Empty bin that suits it',
    conditions: {},
    method: 'empty_bin',
    target: {},
    tieBreaks: ['ranking', 'pick_sequence'],
    constraints: { respectCapacity: true, respectClass: true, respectMixing: true },
  },
];

export interface PutawayRuleInput {
  name?: unknown;
  method?: unknown;
  sequence?: unknown;
  locationId?: unknown;
  conditions?: unknown;
  target?: unknown;
  tieBreaks?: unknown;
  respectCapacity?: unknown;
  respectClass?: unknown;
  respectMixing?: unknown;
  constraintReason?: unknown;
}

export interface CheckedPutawayRule {
  name: string;
  method: PutawayMethod;
  sequence: number;
  conditions: PutawayRule['conditions'];
  target: PutawayRule['target'];
  tieBreaks: TieBreak[];
  respectCapacity: boolean;
  respectClass: boolean;
  respectMixing: boolean;
  constraintReason: string | null;
}

const asObject = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v) : null;
const STORAGE = ['ambient', 'chilled', 'frozen', 'secure', 'hazard'];
const ROLES = [
  'storage',
  'pick_face',
  'bulk',
  'receiving',
  'dispatch',
  'quarantine',
  'damaged',
  'returns',
  'floor_stack',
  'van_shelf',
];
const PATH = /^[A-Za-z0-9_]{1,12}(\/[A-Za-z0-9_]{1,12}){0,4}$/;

const flag = (v: unknown): boolean | null => {
  if (v === undefined) return true;
  return typeof v === 'boolean' ? v : null;
};

/** Checks a put-away rule as typed. Switching off a safeguard needs a reason, which is kept. */
export function checkPutawayRule(
  input: PutawayRuleInput,
): { ok: true; rule: CheckedPutawayRule } | { ok: false; error: string } {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name === '' || name.length > 80)
    return { ok: false, error: 'Give the rule a name of up to 80 characters.' };
  if (!isPutawayMethod(input.method))
    return { ok: false, error: 'Choose how the rule picks a bin.' };
  const sequenceRaw =
    input.sequence === undefined || input.sequence === '' ? 100 : Number(input.sequence);
  if (!Number.isInteger(sequenceRaw) || sequenceRaw < 1 || sequenceRaw > 9999)
    return {
      ok: false,
      error: 'The order is a whole number from 1 to 9999; rules run from the lowest.',
    };

  const c = asObject(input.conditions);
  const conditions: PutawayRule['conditions'] = {};
  if (c.productIds !== undefined) {
    const ids = strings(c.productIds);
    if (ids === null || ids.length > 50 || ids.some((x) => x.trim() === '' || x.length > 100))
      return {
        ok: false,
        error: 'Choose up to 50 products for the rule, or none to cover every product.',
      };
    if (ids.length > 0) conditions.productIds = [...new Set(ids)];
  }
  if (c.storageClass !== undefined && c.storageClass !== '' && c.storageClass !== null) {
    if (typeof c.storageClass !== 'string' || !STORAGE.includes(c.storageClass))
      return { ok: false, error: 'Choose the storage class the products need from the list.' };
    conditions.storageClass = c.storageClass as StorageClass;
  }
  if (c.velocity !== undefined) {
    const v = strings(c.velocity);
    if (v === null || v.some((x) => x !== 'A' && x !== 'B' && x !== 'C'))
      return { ok: false, error: 'Sales speed is A, B or C.' };
    if (v.length > 0) conditions.velocity = [...new Set(v)] as ('A' | 'B' | 'C')[];
  }
  if (c.documentKinds !== undefined) {
    const d = strings(c.documentKinds);
    if (d === null || d.some((x) => !(DOCUMENT_KINDS as readonly string[]).includes(x)))
      return { ok: false, error: 'Choose the kinds of arrival from the list.' };
    if (d.length > 0) conditions.documentKinds = [...new Set(d)] as DocumentKind[];
  }
  if (c.tracksLots !== undefined && c.tracksLots !== null && c.tracksLots !== '') {
    if (typeof c.tracksLots !== 'boolean')
      return { ok: false, error: 'Say whether the rule is for products followed by batch.' };
    conditions.tracksLots = c.tracksLots;
  }

  const t = asObject(input.target);
  const target: PutawayRule['target'] = {};
  if (typeof t.pathPrefix === 'string' && t.pathPrefix.trim() !== '') {
    if (!PATH.test(t.pathPrefix.trim()))
      return {
        ok: false,
        error:
          'The part of the layout is written like A or A/03, with the parts joined by a slash.',
      };
    target.pathPrefix = t.pathPrefix.trim();
  }
  if (t.roles !== undefined) {
    const r = strings(t.roles);
    if (r === null || r.some((x) => !ROLES.includes(x)))
      return { ok: false, error: 'Choose the kinds of bin from the list.' };
    if (r.length > 0) target.roles = [...new Set(r)] as BinRole[];
  }
  if (t.storageClass !== undefined && t.storageClass !== '' && t.storageClass !== null) {
    if (typeof t.storageClass !== 'string' || !STORAGE.includes(t.storageClass))
      return { ok: false, error: 'Choose the storage class of the bins from the list.' };
    target.storageClass = t.storageClass as StorageClass;
  }
  if (t.binIds !== undefined) {
    const b = strings(t.binIds);
    if (b === null || b.length > 20) return { ok: false, error: 'Name up to 20 bins.' };
    if (b.length > 0) target.binIds = [...new Set(b)];
  }
  if (input.method === 'fixed_bin' && (target.binIds === undefined || target.binIds.length === 0))
    return { ok: false, error: 'A rule for a named bin needs at least one bin.' };

  let tieBreaks: TieBreak[] = ['ranking', 'pick_sequence'];
  if (input.tieBreaks !== undefined) {
    const tb = strings(input.tieBreaks);
    if (tb === null || tb.length > 5 || !tb.every(isTieBreak))
      return { ok: false, error: 'Choose how to break a tie from the list.' };
    if (tb.length > 0) tieBreaks = [...new Set(tb)] as TieBreak[];
  }

  const respectCapacity = flag(input.respectCapacity);
  const respectClass = flag(input.respectClass);
  const respectMixing = flag(input.respectMixing);
  if (respectCapacity === null || respectClass === null || respectMixing === null)
    return { ok: false, error: 'The safeguards are on or off.' };
  const reason =
    typeof input.constraintReason === 'string' ? input.constraintReason.trim().slice(0, 200) : '';
  const off = !(respectCapacity && respectClass && respectMixing);
  if (off && reason === '')
    return {
      ok: false,
      error:
        'Say why a safeguard is switched off. Capacity, storage class and mixing protect stock and stop a bin being overfilled.',
    };

  return {
    ok: true,
    rule: {
      name,
      method: input.method,
      sequence: sequenceRaw,
      conditions,
      target,
      tieBreaks,
      respectCapacity,
      respectClass,
      respectMixing,
      constraintReason: off ? reason : null,
    },
  };
}
