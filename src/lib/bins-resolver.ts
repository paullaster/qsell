/**
 * Which bin stock goes into, and which bins it comes out of, in Track mode: the rules that need no database. Every answer carries
 * the reason in words so a person can see why the system chose it. Design: docs/architecture/bins-and-putaway.md §10, §11.
 */

import type { BinRole } from '@/lib/bins';
import type { StockMovementType } from '@/lib/stock';
import { isExpired } from '@/lib/lots';

export interface ResolverBin {
  id: string;
  fullCode: string;
  pickSequence: number | null;
  isSystem: boolean;
  role: BinRole;
  blockInbound: boolean;
  blockOutbound: boolean;
}

export interface StockInBin {
  binId: string;
  lotId: string | null;
  onHand: number;
  allocated: number;
  /** In a bin that is not for sale, or in a lot that is not ok. */
  unavailable: boolean;
  /** `YYYY-MM-DD`, or null for stock with no date. */
  expiresOn: string | null;
}

export interface Take {
  binId: string;
  lotId: string | null;
  quantity: number;
}

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);
const unmilli = (n: number): number => n / SCALE;

/** Movements that take stock out for a sale or a transfer: only what can be sold may go. The rest may take from any bin. */
export const SELLABLE_ONLY_TYPES: readonly StockMovementType[] = ['sale_issue', 'transfer_out'];

const bySequence = (a: ResolverBin, b: ResolverBin): number => {
  const x = a.pickSequence ?? Number.MAX_SAFE_INTEGER;
  const y = b.pickSequence ?? Number.MAX_SAFE_INTEGER;
  return x === y ? a.fullCode.localeCompare(b.fullCode) : x - y;
};

/**
 * The bin that stock arriving goes into: the product's default bin, then its preferred bin, then its category's bin, then (for goods coming back from a
 * customer) a returns bin, then a receiving bin, and last the unassigned bin, which is always there. A bin that is blocked for
 * putting stock in is never chosen.
 */
export function chooseReceiptBin(input: {
  type: StockMovementType;
  bins: readonly ResolverBin[];
  defaultBinId: string | null;
  preferredBinId: string | null;
  /** The bin set for the product's category, the step after the product's own. */
  categoryBinId?: string | null;
}): { binId: string; why: string } | null {
  const open = input.bins.filter((b) => !b.blockInbound).sort(bySequence);
  const find = (id: string | null) => (id === null ? undefined : open.find((b) => b.id === id));
  const first = (role: BinRole) => open.find((b) => b.role === role && !b.isSystem);
  const picks: [{ id: string; fullCode: string } | undefined, string][] = [
    [
      input.type === 'sale_return' ? first('returns') : undefined,
      'a returned item goes to the returns bin',
    ],
    [find(input.defaultBinId), "the product's default bin"],
    [find(input.preferredBinId), "the product's preferred bin"],
    [find(input.categoryBinId ?? null), "the category's bin"],
    [first('receiving'), 'the receiving bin'],
    [open.find((b) => b.isSystem), 'no better place was set, so the unassigned bin'],
  ];
  for (const [bin, why] of picks)
    if (bin !== undefined) return { binId: bin.id, why: `${bin.fullCode}: ${why}` };
  return null;
}

/**
 * Which bins stock is taken from. Stock with the soonest expiry goes first, then the bin earliest in the walking order. A bin
 * blocked for taking stock out is skipped; for a sale or a transfer so is stock that cannot be sold. With `systemFirst` (a person
 * chooses the bin afterwards) the unassigned bin goes first. `short` is what could not be found.
 */
export function planIssue(input: {
  quantity: number;
  stock: readonly StockInBin[];
  bins: ReadonlyMap<string, ResolverBin>;
  type: StockMovementType;
  systemFirst: boolean;
  /** Today in the business time zone. For a sale or a transfer, stock past its expiry date is left where it is. */
  today?: string;
}): { takes: Take[]; short: number } {
  const sellableOnly = SELLABLE_ONLY_TYPES.includes(input.type);
  const usable = input.stock.flatMap((s) => {
    const bin = input.bins.get(s.binId);
    if (bin === undefined || bin.blockOutbound) return [];
    if (sellableOnly && s.unavailable) return [];
    if (sellableOnly && input.today !== undefined && isExpired(s.expiresOn, input.today)) return [];
    return milli(s.onHand) - milli(s.allocated) > 0 ? [{ s, bin }] : [];
  });
  const rank = ({ s, bin }: { s: StockInBin; bin: ResolverBin }): [number, string] => [
    input.systemFirst && bin.isSystem ? 0 : 1,
    s.expiresOn ?? '9999-12-31',
  ];
  usable.sort((a, b) => {
    const [ga, ea] = rank(a);
    const [gb, eb] = rank(b);
    if (ga !== gb) return ga - gb;
    if (ea !== eb) return ea < eb ? -1 : 1;
    const seq = bySequence(a.bin, b.bin);
    return seq !== 0 ? seq : (a.s.lotId ?? '').localeCompare(b.s.lotId ?? '');
  });
  let need = milli(input.quantity);
  const takes: Take[] = [];
  for (const { s } of usable) {
    if (need <= 0) break;
    const take = Math.min(need, milli(s.onHand) - milli(s.allocated));
    takes.push({ binId: s.binId, lotId: s.lotId, quantity: unmilli(take) });
    need -= take;
  }
  return { takes, short: unmilli(Math.max(need, 0)) };
}

/** Whether a list of bins given by a caller adds up to the movement, to the thousandth. */
export function addsUpTo(quantity: number, takes: readonly { quantity: number }[]): boolean {
  return takes.reduce((sum, t) => sum + milli(t.quantity), 0) === milli(Math.abs(quantity));
}
