/**
 * Refilling a pick face from the reserve: when what is on the face (less what is held for picks, plus what is already on its way)
 * falls below the minimum, bring it up to the maximum from the reserve, the soonest-expiry stock first so older dates are never
 * buried behind newer ones. Pure. Design: docs/architecture/bins-and-putaway.md §11.6.
 */

import { isExpired } from '@/lib/lots';

export interface Face {
  onHand: number;
  allocated: number;
  /** Already on its way: what open refill jobs will bring. */
  inbound: number;
  min: number;
  max: number;
}

export interface ReserveRow {
  binId: string;
  lotId: string | null;
  onHand: number;
  allocated: number;
  unavailable: boolean;
  expiresOn: string | null;
  /** Walking order of the reserve bin, so a refill is picked in one walk. */
  pickSequence?: number | null;
  binCode?: string;
}

export interface RefillMove {
  binId: string;
  lotId: string | null;
  quantity: number;
  why: string;
}

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);
const unmilli = (n: number): number => n / SCALE;

/** What the face has to sell: on hand less held for picks, plus what is coming. */
export const faceLevel = (f: Pick<Face, 'onHand' | 'allocated' | 'inbound'>): number => unmilli(milli(f.onHand) - milli(f.allocated) + milli(f.inbound));

/** Whether the face is due: its level is below the minimum. A face with no minimum (0) is never refilled. */
export const needsRefill = (f: Face): boolean => f.min > 0 && milli(faceLevel(f)) < milli(f.min);

/**
 * The moves from the reserve that bring the face up to its maximum. Stock that cannot be sold or has passed its date is left alone.
 * With `wholePack` the quantity is rounded down to whole packs (the last pack is not split) as long as at least one pack is wanted.
 * `short` is what the reserve could not supply.
 */
export function planRefill(input: { face: Face; reserve: readonly ReserveRow[]; today: string; wholePack?: number | null }): { moves: RefillMove[]; short: number; wanted: number } {
  if (!needsRefill(input.face)) return { moves: [], short: 0, wanted: 0 };
  let wanted = milli(input.face.max) - milli(faceLevel(input.face));
  if (input.wholePack !== undefined && input.wholePack !== null && input.wholePack > 0) {
    const pack = milli(input.wholePack);
    const packs = Math.floor(wanted / pack);
    if (packs >= 1) wanted = packs * pack;
  }
  if (wanted <= 0) return { moves: [], short: 0, wanted: 0 };
  const rows = input.reserve
    .filter((r) => !r.unavailable && !isExpired(r.expiresOn, input.today) && milli(r.onHand) - milli(r.allocated) > 0)
    .sort((a, b) => {
      const x = a.expiresOn ?? '9999-12-31';
      const y = b.expiresOn ?? '9999-12-31';
      if (x !== y) return x < y ? -1 : 1;
      const sx = a.pickSequence ?? Number.MAX_SAFE_INTEGER;
      const sy = b.pickSequence ?? Number.MAX_SAFE_INTEGER;
      if (sx !== sy) return sx - sy;
      const byCode = (a.binCode ?? a.binId).localeCompare(b.binCode ?? b.binId);
      return byCode === 0 ? (a.lotId ?? '').localeCompare(b.lotId ?? '') : byCode;
    });
  const moves: RefillMove[] = [];
  let left = wanted;
  for (const r of rows) {
    if (left <= 0) break;
    const take = Math.min(left, milli(r.onHand) - milli(r.allocated));
    moves.push({ binId: r.binId, lotId: r.lotId, quantity: unmilli(take), why: r.expiresOn === null ? 'from the reserve' : `from the reserve, expires ${r.expiresOn}, soonest first` });
    left -= take;
  }
  return { moves, short: unmilli(Math.max(left, 0)), wanted: unmilli(wanted) };
}
