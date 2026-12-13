/** Pallets, cases and cages: scannable containers that hold named amounts of products and batches and move as one. */

export const HANDLING_KINDS = ['pallet', 'case', 'cage'] as const;
export type HandlingKind = (typeof HANDLING_KINDS)[number];
export const isHandlingKind = (v: unknown): v is HandlingKind => typeof v === 'string' && (HANDLING_KINDS as readonly string[]).includes(v);

export const HANDLING_KIND_WORDS: Record<HandlingKind, string> = { pallet: 'Pallet', case: 'Case', cage: 'Cage' };

const SCALE = 1000;
const milli = (n: number): number => Math.round(n * SCALE);

/** What a pallet's label carries, so a scan tells it from a bin's label. */
export const unitPayload = (code: string): string => `qsell:hu:${code}`;

/** The code a person scanned or typed, reduced to what identifies a handling unit: a label's text or the code itself. */
export function unitCodeOf(scanned: string): string {
  const t = scanned.trim();
  const m = /^qsell:hu:(.+)$/i.exec(t);
  return (m?.[1] ?? t).trim().toUpperCase();
}

/** Whether what was scanned is a pallet's label and not a bin's. */
export const isUnitScan = (scanned: string): boolean => /^qsell:hu:/i.test(scanned.trim()) || /^HU-\d+$/i.test(scanned.trim());

export interface UnitLine {
  id: string;
  quantity: number;
}

/**
 * Stock left a bin, so the lines of the pallets in it may no longer add up to what the bin holds. Returns how much to take off each
 * line (newest line first) so that together they are no more than `remaining`. Lines are given oldest first.
 */
export function shrinkPlan(lines: readonly UnitLine[], remaining: number): { id: string; to: number }[] {
  let excess = lines.reduce((n, l) => n + milli(l.quantity), 0) - milli(Math.max(0, remaining));
  const out: { id: string; to: number }[] = [];
  for (const l of [...lines].reverse()) {
    if (excess <= 0) break;
    const cut = Math.min(excess, milli(l.quantity));
    out.push({ id: l.id, to: (milli(l.quantity) - cut) / SCALE });
    excess -= cut;
  }
  return out;
}

/** Whether `wanted` more can be put on pallets in a bin: the pallets together never claim more than the bin holds. */
export function roomOnPallets(binHolds: number, alreadyOnPallets: number, wanted: number): { ok: true } | { ok: false; error: string; room: number } {
  const room = Math.max(0, milli(binHolds) - milli(alreadyOnPallets)) / SCALE;
  if (milli(wanted) <= milli(room)) return { ok: true };
  return { ok: false, room, error: room === 0 ? 'Everything of this in the bin is already on a pallet.' : `Only ${String(room)} of this in the bin is not already on a pallet.` };
}

export interface PackForm {
  productId: string;
  lotId: string;
  quantity: string;
}

export function checkPackLine(f: PackForm): { ok: true; quantity: number } | { ok: false; error: string } {
  if (f.productId.trim() === '') return { ok: false, error: 'Choose the product.' };
  const q = Number(f.quantity);
  if (f.quantity.trim() === '' || !Number.isFinite(q) || q <= 0 || Math.abs(q * SCALE - Math.round(q * SCALE)) > 1e-6) return { ok: false, error: 'Enter a quantity above zero, to at most three decimals.' };
  return { ok: true, quantity: q };
}

export const unitNoteOk = (note: string): boolean => note.length <= 200;
