/**
 * Stock adjustments: the rules that turn what a person typed into a change of stock, and decide whether a second person must agree.
 * Pure: the service applies them under a lock. Design: docs/architecture/stock-adjustments.md.
 */

export const ADJUST_MODES = ['in', 'out', 'set'] as const;
export type AdjustMode = (typeof ADJUST_MODES)[number];
export const isAdjustMode = (v: unknown): v is AdjustMode => typeof v === 'string' && (ADJUST_MODES as readonly string[]).includes(v);

export const MODE_WORDS: Record<AdjustMode, string> = { in: 'More', out: 'Less', set: 'Set to' };

export const REASON_DIRECTIONS = ['gain', 'loss', 'either'] as const;
export type ReasonDirection = (typeof REASON_DIRECTIONS)[number];
export const isReasonDirection = (v: unknown): v is ReasonDirection => typeof v === 'string' && (REASON_DIRECTIONS as readonly string[]).includes(v);

export const GAIN_COST_RULES = ['item_cost', 'entered', 'entered_or_item'] as const;
export type GainCostRule = (typeof GAIN_COST_RULES)[number];
export const isGainCostRule = (v: unknown): v is GainCostRule => typeof v === 'string' && (GAIN_COST_RULES as readonly string[]).includes(v);

export const ADJUSTMENT_STATES = ['draft', 'requested', 'approved', 'posted', 'cancelled'] as const;
export type AdjustmentState = (typeof ADJUSTMENT_STATES)[number];
export const isAdjustmentState = (v: unknown): v is AdjustmentState => typeof v === 'string' && (ADJUSTMENT_STATES as readonly string[]).includes(v);

export const MAX_ADJUSTMENT_LINES = 500;

export interface AdjustmentReason {
  code: string;
  name: string;
  direction: ReasonDirection;
  requiresNote: boolean;
  requiresApproval: boolean;
  /** A loss of this reason up to this share of what is on hand is expected and does not count toward the value limit. */
  allowancePercent: number;
  asWriteOff: boolean;
  isActive: boolean;
}

export interface AdjustmentPolicy {
  alwaysApprove: boolean;
  /** 0 means no limit. */
  approvalGainValue: number;
  approvalLossValue: number;
  approverMustDiffer: boolean;
  otherUnits: boolean;
  allowSetMode: boolean;
  gainCostRule: GainCostRule;
  requireNote: boolean;
  allowBelowReserved: boolean;
  postWhenReady: boolean;
}

export const DEFAULT_POLICY: AdjustmentPolicy = {
  alwaysApprove: false,
  approvalGainValue: 0,
  approvalLossValue: 0,
  approverMustDiffer: true,
  otherUnits: true,
  allowSetMode: true,
  gainCostRule: 'item_cost',
  requireNote: false,
  allowBelowReserved: false,
  postWhenReady: true,
};

const reason = (code: string, name: string, direction: ReasonDirection, more: Partial<AdjustmentReason> = {}): AdjustmentReason => ({
  code,
  name,
  direction,
  requiresNote: false,
  requiresApproval: false,
  allowancePercent: 0,
  asWriteOff: false,
  isActive: true,
  ...more,
});

/** What a company starts with. Every one can be changed or stopped; no rule depends on a code. */
export const STARTER_REASONS: readonly AdjustmentReason[] = [
  reason('FOUND', 'Found in stock', 'gain'),
  reason('RECOUNT', 'Recount correction', 'either'),
  reason('DECANTED_IN', 'Poured or decanted in', 'gain'),
  reason('DAMAGED', 'Damaged', 'loss', { asWriteOff: true }),
  reason('EXPIRED', 'Expired', 'loss', { asWriteOff: true }),
  reason('SPOILED', 'Spoiled', 'loss', { asWriteOff: true }),
  reason('THEFT', 'Theft', 'loss', { asWriteOff: true, requiresNote: true, requiresApproval: true }),
  reason('LOST', 'Lost', 'loss', { requiresNote: true }),
  reason('SPILLAGE', 'Spillage', 'loss', { asWriteOff: true }),
  reason('EVAPORATION', 'Evaporation', 'loss'),
  reason('LEAKAGE', 'Leakage', 'loss', { asWriteOff: true }),
  reason('DECANTING_LOSS', 'Loss in decanting', 'loss'),
  reason('OWN_USE', 'Own use or sample', 'loss'),
  reason('OTHER', 'Other', 'either', { requiresNote: true }),
];

const round3 = (n: number): number => Math.round(n * 1000) / 1000 + 0;
const round2 = (n: number): number => Math.round(n * 100) / 100 + 0;

/** What was typed in a unit, as the item's base unit. `size` is how many base units one of the unit holds (1 for the base unit). */
export function toBaseQuantity(entered: number, size: number): number {
  return round3(entered * size);
}

/** The signed change a line makes. "Set to" is the target less what is there now. */
export function lineDelta(mode: AdjustMode, base: number, onHandNow: number): number {
  if (mode === 'in') return round3(base);
  if (mode === 'out') return round3(-base);
  return round3(base - onHandNow);
}

/** The value of a change at a cost per base unit, in money (two decimals). */
export function changeValue(delta: number, unitCost: number): number {
  return round2(delta * unitCost);
}

export interface LineCheckInput {
  mode: AdjustMode;
  /** What was typed, in the unit chosen. */
  entered: number;
  /** The unit's size in base units (1 for the base unit), and whether it is the base unit. */
  unitSize: number;
  unitIsBase: boolean;
  /** What is at the place now, and what is promised there. */
  onHand: number;
  reserved: number;
  reason: AdjustmentReason | null;
  note: string;
  unitCost: number | null;
  /** The item is followed by batch, and the line names one. */
  trackedWithoutLot: boolean;
  /** The location refuses negative stock. */
  refusesNegative: boolean;
  name: string;
}

/** Problems with one line, each said so a person can act on it. Empty when the line can go. */
export function lineProblems(input: LineCheckInput, policy: AdjustmentPolicy): string[] {
  const out: string[] = [];
  const who = `"${input.name}"`;
  if (!Number.isFinite(input.entered) || input.entered < 0 || (input.mode !== 'set' && input.entered === 0)) {
    out.push(input.mode === 'set' ? `Write what is really there for ${who}.` : `Write how much for ${who}, more than nothing.`);
    return out;
  }
  if (input.mode === 'set' && !policy.allowSetMode) out.push('Setting a figure is turned off. Use More or Less.');
  if (!input.unitIsBase && !policy.otherUnits) out.push('Quantities are entered in the item’s own unit only.');
  const base = toBaseQuantity(input.entered, input.unitSize);
  const delta = lineDelta(input.mode, base, input.onHand);
  if (delta === 0) out.push(`${who} already holds that much, so nothing changes.`);
  const r = input.reason;
  if (r === null) {
    out.push(`Choose why for ${who}.`);
  } else {
    if (!r.isActive) out.push(`The reason ${r.name} is no longer used.`);
    if (delta > 0 && r.direction === 'loss') out.push(`${r.name} is a reason for a loss, not for more stock.`);
    if (delta < 0 && r.direction === 'gain') out.push(`${r.name} is a reason for more stock, not for a loss.`);
    if ((r.requiresNote || policy.requireNote) && input.note.trim() === '') out.push(`Say more about ${who}: ${r.name} needs a note.`);
  }
  if (delta > 0) {
    if (policy.gainCostRule === 'entered' && (input.unitCost === null || input.unitCost <= 0)) out.push(`Write the cost of ${who}.`);
    if (input.unitCost !== null && (input.unitCost < 0 || !Number.isFinite(input.unitCost))) out.push(`The cost of ${who} cannot be negative.`);
    if (input.trackedWithoutLot) out.push(`${who} is followed by batch. Write the batch of what was found.`);
  }
  if (delta < 0) {
    const after = round3(input.onHand + delta);
    if (after < 0 && input.refusesNegative) out.push(`Only ${String(input.onHand)} of ${who} is there; ${String(-delta)} cannot be taken out.`);
    else if (!policy.allowBelowReserved && after < input.reserved && input.reserved > 0) out.push(`${String(input.reserved)} of ${who} is promised to customers here, so it cannot go below that.`);
  }
  return out;
}

export interface ApprovalLine {
  delta: number;
  /** Money value of the change (signed). */
  value: number;
  onHand: number;
  reason: AdjustmentReason | null;
}

export interface ApprovalVerdict {
  needed: boolean;
  /** Each cause, in words, so the screen says why. */
  why: string[];
  gainValue: number;
  lossValue: number;
}

/** A loss inside its reason's allowance is expected and is left out of the value that is compared with the limit. */
export function withinAllowance(l: ApprovalLine): boolean {
  if (l.delta >= 0 || l.reason === null || l.reason.allowancePercent <= 0 || l.onHand <= 0) return false;
  return -l.delta <= (l.onHand * l.reason.allowancePercent) / 100 + 1e-9;
}

export function approvalVerdict(lines: readonly ApprovalLine[], policy: AdjustmentPolicy): ApprovalVerdict {
  const gainValue = round2(lines.filter((l) => l.delta > 0).reduce((n, l) => n + l.value, 0));
  const lossValue = round2(lines.filter((l) => l.delta < 0 && !withinAllowance(l)).reduce((n, l) => n + Math.abs(l.value), 0));
  const why: string[] = [];
  if (policy.alwaysApprove) why.push('The company asks for approval on every adjustment.');
  const named = [...new Set(lines.filter((l) => l.reason?.requiresApproval === true).map((l) => l.reason?.name ?? ''))];
  for (const n of named) why.push(`${n} always needs a second person.`);
  if (policy.approvalGainValue > 0 && gainValue > policy.approvalGainValue) why.push(`The stock added is worth ${gainValue.toFixed(2)}, more than ${policy.approvalGainValue.toFixed(2)}.`);
  if (policy.approvalLossValue > 0 && lossValue > policy.approvalLossValue) why.push(`The stock lost is worth ${lossValue.toFixed(2)}, more than ${policy.approvalLossValue.toFixed(2)}.`);
  return { needed: why.length > 0, why, gainValue, lossValue };
}

/** A pasted row: a code (SKU, stock code or barcode), a quantity, and a reason code; "-" before the quantity means less. */
export interface PastedRow {
  line: number;
  code: string;
  mode: AdjustMode;
  quantity: number;
  reasonCode: string;
}

export function parsePasted(text: string): { rows: PastedRow[]; problems: string[] } {
  const rows: PastedRow[] = [];
  const problems: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const row = raw.trim();
    if (row === '') return;
    const parts = row.split(/[\t,;]/).map((p) => p.trim());
    const code = parts[0] ?? '';
    const q = (parts[1] ?? '').replace(/\s/g, '');
    const m = /^(=|-|\+)?(\d+(?:\.\d+)?)$/.exec(q);
    if (code === '' || m === null) {
      problems.push(`Row ${String(i + 1)} could not be read: write the code, then the quantity (with - for less, = for what is really there).`);
      return;
    }
    const signs: Record<string, AdjustMode> = { '-': 'out', '=': 'set' };
    const mode: AdjustMode = signs[m[1] ?? ''] ?? 'in';
    rows.push({ line: i + 1, code, mode, quantity: Number(m[2]), reasonCode: (parts[2] ?? '').toUpperCase() });
  });
  return { rows, problems };
}

/** Reason codes are written in capitals, letters, digits and underscores only. */
export function reasonCodeProblem(code: string): string | null {
  if (!/^[A-Z][A-Z0-9_]{1,29}$/.test(code)) return 'A reason code starts with a letter and has 2 to 30 capital letters, digits or underscores.';
  return null;
}

export const ADJUSTMENT_STATE_WORDS: Record<AdjustmentState, { label: string; tone: 'gray' | 'sky' | 'amber' | 'green' | 'red' }> = {
  draft: { label: 'Draft', tone: 'gray' },
  requested: { label: 'Waiting for approval', tone: 'amber' },
  approved: { label: 'Ready to post', tone: 'sky' },
  posted: { label: 'Posted', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'red' },
};
