/**
 * Which bins stock is taken from, by the company's removal rule: the seven methods of the design, the customer's shortest shelf
 * life, and the choice of one batch for a whole line. Pure: the database reads what is in the bins and this decides. Every take
 * carries its reason in words. Design: docs/architecture/bins-and-putaway.md §11.
 */

import { daysToExpiry, isExpired, parseDay } from '@/lib/lots';
import type { ResolverBin } from '@/lib/bins-resolver';

export const REMOVAL_METHODS = ['fefo', 'fifo', 'lifo', 'fewest_bins', 'pick_face_first', 'nearest', 'whole_pallet_first'] as const;
export type RemovalMethod = (typeof REMOVAL_METHODS)[number];
export const isRemovalMethod = (v: unknown): v is RemovalMethod => typeof v === 'string' && (REMOVAL_METHODS as readonly string[]).includes(v);

export const REMOVAL_METHOD_WORDS: Record<RemovalMethod, { label: string; hint: string }> = {
  fefo: { label: 'Soonest expiry first', hint: 'The batch that expires first goes first; stock with no date goes last.' },
  fifo: { label: 'Oldest stock first', hint: 'The stock that was received first goes first.' },
  lifo: { label: 'Newest stock first', hint: 'The stock that was received last goes first.' },
  fewest_bins: { label: 'Empty whole bins first', hint: 'Takes whole bins first so a bin is freed instead of many left part-full.' },
  pick_face_first: { label: 'Pick face first', hint: 'Takes from the fixed picking bin first, then from the reserve.' },
  nearest: { label: 'Nearest bin first', hint: 'Follows the walking order, so one walk covers the picks.' },
  whole_pallet_first: { label: 'Whole bulk packs first', hint: 'Takes whole cartons or pallets from the reserve first, then loose units.' },
};

/** What one bin row holds of one product and batch, as the removal needs to see it. */
export interface RemovalStock {
  binId: string;
  lotId: string | null;
  lotCode?: string | null;
  onHand: number;
  allocated: number;
  /** In a bin that is not for sale, or in a batch that is not good. */
  unavailable: boolean;
  /** `YYYY-MM-DD`, or null for stock with no date. */
  expiresOn: string | null;
  /** The day the batch was made, to know how much of its life is left; null when not known. */
  manufacturedOn?: string | null;
  /** When the stock first came in (a date or a full time, written so that text order is time order), for oldest first and newest first. */
  firstReceivedOn?: string | null;
  /** The product's fixed picking bin. */
  isPickFace?: boolean;
}

export interface RemovalRequest {
  method: RemovalMethod;
  quantity: number;
  stock: readonly RemovalStock[];
  bins: ReadonlyMap<string, ResolverBin>;
  /** Only stock that can be sold may go (a sale, a delivery, a transfer). Otherwise any bin may be taken from. */
  sellableOnly: boolean;
  /** Today in the business time zone, so stock past its date is left where it is. */
  today: string;
  /** A person chooses the bin afterwards, so the unassigned bin goes first. */
  systemFirst?: boolean;
  /** The shortest life the buyer will accept, in days left on the day of delivery. */
  minDaysLeft?: number | null;
  /** What the buyer asks of a batch's remaining life, as a share of its whole life or as days; the share is worked out for each batch. */
  shelfLife?: { percent: number | null; days: number | null } | null;
  /** The day the goods are to arrive, for the shelf-life test; today when empty. */
  deliveryOn?: string | null;
  /** The whole line has to come from one batch, because the customer will not take mixed batches. */
  oneLot?: boolean;
  /** The size of the bulk pack in the product's base unit, for whole-pack removal. */
  bulkPack?: number | null;
}

export interface RemovalTake {
  binId: string;
  lotId: string | null;
  quantity: number;
  why: string;
}

export interface RemovalResult {
  takes: RemovalTake[];
  /** What no usable stock could cover. */
  short: number;
  /** Of that, what would have been covered but for the buyer's shortest shelf life: a person may approve a shorter life. */
  shortForShelfLife: number;
}

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);
const unmilli = (n: number): number => n / SCALE;
const FAR = '9999-12-31';

const bySequence = (a: ResolverBin, b: ResolverBin): number => {
  const x = a.pickSequence ?? Number.MAX_SAFE_INTEGER;
  const y = b.pickSequence ?? Number.MAX_SAFE_INTEGER;
  return x === y ? a.fullCode.localeCompare(b.fullCode) : x - y;
};

/**
 * The days a batch needs left on delivery to satisfy a share of its life: the share of the days between making and expiry, rounded
 * up. Null when the batch has no dates to work it out from.
 */
export function daysNeededForShare(manufacturedOn: string | null | undefined, expiresOn: string | null, percent: number): number | null {
  if (manufacturedOn === null || manufacturedOn === undefined || expiresOn === null) return null;
  const made = parseDay(manufacturedOn);
  const ends = parseDay(expiresOn);
  if (made === null || ends === null || ends <= made) return null;
  const life = Math.round((ends - made) / 86_400_000);
  return Math.ceil((life * percent) / 100);
}

/** The shortest shelf life a customer asks for, in days, for a batch: the larger of the two ways they may state it. */
export function minDaysFor(customer: { percent: number | null; days: number | null }, batch: { manufacturedOn?: string | null; expiresOn: string | null }): number | null {
  const fromPercent = customer.percent === null ? null : daysNeededForShare(batch.manufacturedOn, batch.expiresOn, customer.percent);
  if (fromPercent === null) return customer.days;
  return customer.days === null ? fromPercent : Math.max(fromPercent, customer.days);
}

interface Candidate {
  s: RemovalStock;
  bin: ResolverBin;
  /** What can still be taken from this row; lowered as it is taken. */
  avail: number;
}

const expiryKey = (c: Candidate): string => c.s.expiresOn ?? FAR;
const receivedKey = (c: Candidate): string => c.s.firstReceivedOn ?? FAR;

const tieSeq = (a: Candidate, b: Candidate): number => {
  const seq = bySequence(a.bin, b.bin);
  return seq !== 0 ? seq : (a.s.lotId ?? '').localeCompare(b.s.lotId ?? '');
};

const fefoOrder = (a: Candidate, b: Candidate): number => {
  const x = expiryKey(a);
  const y = expiryKey(b);
  if (x !== y) return x < y ? -1 : 1;
  const r = receivedKey(a);
  const q = receivedKey(b);
  if (r !== q) return r < q ? -1 : 1;
  return tieSeq(a, b);
};

function baseOrder(method: RemovalMethod): (a: Candidate, b: Candidate) => number {
  switch (method) {
    case 'fefo':
    case 'whole_pallet_first':
    case 'fewest_bins':
      return fefoOrder;
    case 'fifo':
      return (a, b) => {
        const r = receivedKey(a);
        const q = receivedKey(b);
        if (r !== q) return r < q ? -1 : 1;
        const x = expiryKey(a);
        const y = expiryKey(b);
        if (x !== y) return x < y ? -1 : 1;
        return tieSeq(a, b);
      };
    case 'lifo':
      return (a, b) => {
        const r = a.s.firstReceivedOn ?? '';
        const q = b.s.firstReceivedOn ?? '';
        if (r !== q) return r > q ? -1 : 1;
        return tieSeq(a, b);
      };
    case 'pick_face_first':
      return (a, b) => {
        const fa = a.s.isPickFace === true ? 0 : 1;
        const fb = b.s.isPickFace === true ? 0 : 1;
        return fa !== fb ? fa - fb : fefoOrder(a, b);
      };
    case 'nearest':
      return tieSeq;
  }
}

function comparator(request: RemovalRequest): (a: Candidate, b: Candidate) => number {
  const system = (c: Candidate): number => (request.systemFirst === true && c.bin.isSystem ? 0 : 1);
  const base = baseOrder(request.method);
  return (a, b) => {
    const g = system(a) - system(b);
    return g !== 0 ? g : base(a, b);
  };
}

const wordsFor = (method: RemovalMethod, c: Candidate): string => {
  const where = c.bin.fullCode === 'UNASSIGNED' ? 'the unassigned bin' : c.bin.fullCode;
  const batch = c.s.lotCode === undefined || c.s.lotCode === null ? '' : `, batch ${c.s.lotCode}`;
  const dated = c.s.expiresOn === null ? '' : `, expires ${c.s.expiresOn}`;
  switch (method) {
    case 'fefo':
      return `${where}${batch}${dated}: soonest expiry`;
    case 'fifo':
      return `${where}${batch}: oldest stock`;
    case 'lifo':
      return `${where}${batch}: newest stock`;
    case 'fewest_bins':
      return `${where}${batch}: empties the bin`;
    case 'pick_face_first':
      return c.s.isPickFace === true ? `${where}${batch}: the pick face` : `${where}${batch}${dated}: the reserve, after the pick face`;
    case 'nearest':
      return `${where}${batch}: nearest in the walking order`;
    case 'whole_pallet_first':
      return `${where}${batch}${dated}: whole bulk packs first`;
  }
};

function takeFrom(sorted: readonly Candidate[], need: number, method: RemovalMethod, bulkPack: number | null): { takes: RemovalTake[]; left: number } {
  const takes: RemovalTake[] = [];
  // How much has been taken from each row so far, so what is left of it can be told without changing the rows themselves.
  const spend = new Map<Candidate, number>();
  const room = (c: Candidate): number => c.avail - (spend.get(c) ?? 0);
  let left = need;
  const add = (c: Candidate, q: number): void => {
    if (q <= 0) return;
    takes.push({ binId: c.s.binId, lotId: c.s.lotId, quantity: unmilli(q), why: wordsFor(method, c) });
    left -= q;
    spend.set(c, (spend.get(c) ?? 0) + q);
  };
  if (method === 'fewest_bins') {
    // Whole bins first (largest first, so the most is cleared by the fewest takes), then the rest in soonest-expiry order.
    const whole = sorted.filter((c) => room(c) <= left).sort((a, b) => room(b) - room(a));
    for (const c of whole) if (left > 0 && room(c) <= left) add(c, room(c));
  }
  if (method === 'whole_pallet_first' && bulkPack !== null && bulkPack > 0) {
    const pack = milli(bulkPack);
    for (const c of sorted) {
      if (left < pack) break;
      const packs = Math.min(Math.floor(left / pack), Math.floor(room(c) / pack));
      if (packs > 0) add(c, packs * pack);
    }
  }
  for (const c of sorted) {
    if (left <= 0) break;
    if (room(c) > 0) add(c, Math.min(left, room(c)));
  }
  return { takes, left };
}

/**
 * The bins and batches a quantity is taken from. Stock that cannot be used (a blocked bin, stock not for sale, a batch past its date,
 * a batch with too little life left for this buyer) is never taken. With `oneLot`, a single batch that covers the whole quantity is
 * chosen when there is one; when none does, the line is short rather than mixed.
 */
export function planRemoval(request: RemovalRequest): RemovalResult {
  const deliveryOn = request.deliveryOn ?? request.today;
  const usable: Candidate[] = [];
  const tooYoung: Candidate[] = [];
  for (const s of request.stock) {
    const bin = request.bins.get(s.binId);
    if (bin === undefined || bin.blockOutbound) continue;
    if (request.sellableOnly && s.unavailable) continue;
    if (request.sellableOnly && isExpired(s.expiresOn, request.today)) continue;
    const avail = milli(s.onHand) - milli(s.allocated);
    if (avail <= 0) continue;
    const c: Candidate = { s, bin, avail };
    const need = request.shelfLife === undefined || request.shelfLife === null ? (request.minDaysLeft ?? null) : minDaysFor(request.shelfLife, s);
    if (need !== null && s.expiresOn !== null) {
      const left = daysToExpiry(s.expiresOn, deliveryOn);
      if (left === null || left < need) {
        tooYoung.push(c);
        continue;
      }
    }
    usable.push(c);
  }
  const compare = comparator(request);
  usable.sort(compare);
  tooYoung.sort(compare);
  const want = milli(request.quantity);

  let pool = usable;
  if (request.oneLot === true) {
    // The first batch, in the rule's order, that covers the whole quantity by itself.
    const lots = new Map<string, Candidate[]>();
    for (const c of usable) lots.set(c.s.lotId ?? '', [...(lots.get(c.s.lotId ?? '') ?? []), c]);
    const covering = [...lots.values()].find((rows) => rows.reduce((n, r) => n + r.avail, 0) >= want);
    pool = covering ?? [];
  }
  const { takes, left } = takeFrom(pool, want, request.method, request.bulkPack ?? null);
  const shortMilli = Math.max(left, 0);
  let forShelfLife = 0;
  if (shortMilli > 0 && tooYoung.length > 0) {
    forShelfLife = Math.min(shortMilli, tooYoung.reduce((n, c) => n + c.avail, 0));
  }
  return { takes, short: unmilli(shortMilli), shortForShelfLife: unmilli(forShelfLife) };
}
