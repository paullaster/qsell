import type { StampRangeForm } from '@/lib/excise-stamps';
import { checkLot, type LotInput, type TrackingKind } from '@/lib/lots';

/** Rules for received goods notes (design doc §10). Pure: shared by the form and the server. */

export const RGN_STATUS: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'sky' | 'gray' }> = {
  draft: { label: 'Draft', tone: 'gray' },
  awaiting_approval: { label: 'Waiting for a second person', tone: 'amber' },
  posted: { label: 'Posted', tone: 'green' },
  reversed: { label: 'Reversed', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'gray' },
};

export type RefusedDisposition = 'return' | 'dispose';

export const DISPOSITION_WORDS: Record<RefusedDisposition, { label: string; goes: string }> = {
  return: { label: 'The vendor takes them back', goes: 'go back to the vendor' },
  dispose: { label: 'We destroy them and claim', goes: 'are destroyed here, and the vendor is claimed from' },
};

/** The reasons a company starts with. It can change the names and what happens, stop any, and add its own. */
export const STARTER_REJECT_REASONS: readonly { code: string; name: string; disposition: RefusedDisposition }[] = [
  { code: 'damaged', name: 'Damaged', disposition: 'dispose' },
  { code: 'wrong_item', name: 'Not what was ordered', disposition: 'return' },
  { code: 'poor_quality', name: 'Poor quality', disposition: 'return' },
  { code: 'expired', name: 'Expired or too near expiry', disposition: 'return' },
  { code: 'short_shelf_life', name: 'Not to specification', disposition: 'return' },
  { code: 'other', name: 'Another reason', disposition: 'return' },
];

/** The same list in the shape the old screens read. */
export const REJECT_REASONS = STARTER_REJECT_REASONS.map((r) => ({ id: r.code, label: r.name }));

export const isDisposition = (v: unknown): v is RefusedDisposition => v === 'return' || v === 'dispose';

export interface ReceivingRuleRow {
  vendorId: string | null;
  categoryId: string | null;
  overPercent: number | null;
  minShelfLifeDays: number | null;
}

/**
 * The figures that apply to one delivery line: the rule for this vendor and this category together, else the vendor's, else the
 * category's, else the company's. A rule that leaves a figure blank leaves it to the next one down.
 */
export function resolveRule(rules: readonly ReceivingRuleRow[], vendorId: string, categoryId: string | null, company: { overPercent: number; minShelfLifeDays: number }): { overPercent: number; minShelfLifeDays: number } {
  const order = [
    rules.find((r) => r.vendorId === vendorId && r.categoryId !== null && r.categoryId === categoryId),
    rules.find((r) => r.vendorId === vendorId && r.categoryId === null),
    rules.find((r) => r.vendorId === null && r.categoryId !== null && r.categoryId === categoryId),
  ];
  return {
    overPercent: order.find((r) => r?.overPercent != null)?.overPercent ?? company.overPercent,
    minShelfLifeDays: order.find((r) => r?.minShelfLifeDays != null)?.minShelfLifeDays ?? company.minShelfLifeDays,
  };
}

export interface RgnHeaderForm {
  receivedDate: string;
  deliveryNoteNo: string;
  vehicle: string;
  notes: string;
  /** Chilled goods: the temperature on arrival (degrees C) and the seal number. */
  temperatureC?: string;
  sealNo?: string;
  /** Where the accepted goods go. Empty means the company's usual receiving place. */
  locationId?: string;
}

export interface RgnLineForm {
  poLineId: string;
  delivered: string;
  rejected: string;
  rejectReason: string;
  /** Part of what is accepted that is held for inspection instead of going on the shelf, in the unit counted. */
  held?: string;
  /** The batch, for a product followed by batch that goes into a location with bins. Empty for anything else. */
  lotCode?: string;
  madeOn?: string;
  expiresOn?: string;
  supplierLot?: string;
  /** The unit the goods were counted in. Empty means the item's own unit; then every quantity above is in that unit. */
  unitId?: string;
  /** The bin the accepted goods go into, for a place that uses bins. */
  binId?: string;
  /** Received under duty suspension: the goods go into the bonded place. */
  inBond?: boolean;
  /** Excise or duty stamps that came with the goods, as ranges of serial numbers. */
  stamps?: StampRangeForm[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const QTY = /^\d{1,11}(\.\d{1,3})?$/;

export function checkRgnHeader(h: RgnHeaderForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!DATE.test(h.receivedDate)) p.receivedDate = 'Use the date the goods arrived, like 2026-12-31.';
  const temp = (h.temperatureC ?? '').trim();
  if (temp !== '' && (!/^-?\d{1,2}(\.\d)?$/.test(temp) || Number(temp) < -60 || Number(temp) > 60)) p.temperatureC = 'Write the temperature in degrees, like 4 or -18.5.';
  if ((h.sealNo ?? '').trim().length > 40) p.sealNo = 'The seal number is up to 40 characters.';
  if (h.deliveryNoteNo.trim().length < 1 || h.deliveryNoteNo.trim().length > 60) p.deliveryNoteNo = 'Write the number printed on the vendor’s delivery note.';
  return p;
}

/** A line may be left at zero delivered (nothing came of it); otherwise delivered is above zero and rejected is part of it. */
export function checkRgnLine(l: RgnLineForm): Record<string, string> {
  const p: Record<string, string> = {};
  if (!QTY.test(l.delivered.trim())) p.delivered = 'Give the quantity that arrived, like 12 or 2.5.';
  const rejected = l.rejected.trim() === '' ? '0' : l.rejected.trim();
  if (!QTY.test(rejected)) p.rejected = 'Give the quantity you refused, or leave it empty.';
  if (p.delivered === undefined && p.rejected === undefined) {
    if (Number(rejected) > Number(l.delivered)) p.rejected = 'You cannot refuse more than arrived.';
    else if (Number(rejected) > 0 && l.rejectReason.trim() === '') p.rejectReason = 'Say why the goods were refused.';
    const held = (l.held ?? '').trim();
    if (held !== '' && !QTY.test(held)) p.held = 'Give the quantity held for inspection, or leave it empty.';
    else if (held !== '' && Number(held) > Number(l.delivered) - Number(rejected)) p.held = 'You cannot hold more than you accept.';
  }
  const batch = batchShape(l);
  if (batch !== null) p.lotCode = batch;
  return p;
}

const filled = (v: string | undefined): boolean => v !== undefined && v.trim() !== '';

/** The batch of a line as the ledger takes it. */
export const lotInputOf = (l: Pick<RgnLineForm, 'lotCode' | 'madeOn' | 'expiresOn' | 'supplierLot'>): LotInput => ({
  code: l.lotCode ?? '',
  manufacturedOn: l.madeOn ?? '',
  expiresOn: l.expiresOn ?? '',
  supplierLot: l.supplierLot ?? '',
});

/** Whatever is written about a batch must make sense on its own: a number, real dates, the expiry not before the day it was made. */
function batchShape(l: RgnLineForm): string | null {
  if (![l.lotCode, l.madeOn, l.expiresOn, l.supplierLot].some(filled)) return null;
  const checked = checkLot(lotInputOf(l), { tracking: 'lot', shelfLifeDays: null });
  return checked.ok ? null : checked.error;
}

/**
 * Whether the batch written on a line is enough for the product it is for: a product followed by batch needs a number, and one
 * followed by expiry date needs a date, or a day made and a shelf life to work it out from. Null when it is.
 */
export function batchProblem(l: Pick<RgnLineForm, 'lotCode' | 'madeOn' | 'expiresOn' | 'supplierLot'>, product: { tracking: TrackingKind; shelfLifeDays: number | null }): string | null {
  if (product.tracking === 'none') return null;
  if (!filled(l.lotCode)) return 'Write the batch number printed on the goods.';
  const checked = checkLot(lotInputOf(l), product);
  return checked.ok ? null : checked.error;
}

export const acceptedOf = (l: Pick<RgnLineForm, 'delivered' | 'rejected'>): number => Math.round((Number(l.delivered) - Number(l.rejected === '' ? '0' : l.rejected)) * 1000) / 1000;

/** The most that may be accepted on a line: what is still to come, plus the tolerance. Three decimals. */
export function mostAcceptable(ordered: number, received: number, cancelled: number, tolerancePercent: number): number {
  const ceiling = (ordered - cancelled) * (1 + tolerancePercent / 100);
  return Math.max(0, Math.floor((ceiling - received) * 1000 + 1e-6) / 1000);
}

/** Where an order stands after receiving: every line complete, some received, or none. */
export function receiptStatus(lines: readonly { quantity: number; received: number; cancelled: number }[]): 'received' | 'partially_received' | 'none' {
  if (lines.every((l) => l.received + 1e-9 >= l.quantity - l.cancelled)) return 'received';
  return lines.some((l) => l.received > 0) ? 'partially_received' : 'none';
}

/** Does the unit written on an order line match the unit the product is counted in? */
export const sameUnit = (orderUnit: string, product: { code: string; name: string; symbol: string | null }): boolean => {
  const u = orderUnit.trim().toLowerCase();
  return [product.code, product.name, product.symbol ?? ''].some((x) => x.trim().toLowerCase() === u && x.trim() !== '');
};

/** What a count in a case, pack or other unit comes to in the item's own unit, to three decimals. */
export const baseOfCounted = (counted: string, size: number): string => String(Math.round(Number(counted) * size * 1000) / 1000);

/** The other way: what was stored in the item's own unit, shown in the unit it was counted in. */
export const countedOfBase = (base: string, size: number): string => String(Math.round((Number(base) / size) * 1000) / 1000);

/** What a count in another unit comes to, in words: "12 case = 144 bottle". Null when the unit is the item's own. */
export function countedInWords(counted: string, size: number, unitName: string, baseName: string): string | null {
  const n = Number(counted);
  if (size === 1 || counted.trim() === '' || !Number.isFinite(n) || n <= 0) return null;
  return `${counted.trim()} ${unitName} = ${baseOfCounted(counted, size)} ${baseName}`;
}
