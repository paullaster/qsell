import { describe, expect, it } from 'vitest';
import {
  approvalVerdict,
  changeValue,
  DEFAULT_POLICY,
  lineDelta,
  lineProblems,
  parsePasted,
  reasonCodeProblem,
  STARTER_REASONS,
  toBaseQuantity,
  withinAllowance,
  type AdjustmentPolicy,
  type AdjustmentReason,
  type LineCheckInput,
} from './stock-adjustments';

const reasonOf = (code: string): AdjustmentReason => {
  const r = STARTER_REASONS.find((x) => x.code === code);
  if (r === undefined) throw new Error(code);
  return r;
};
const line = (over: Partial<LineCheckInput> = {}): LineCheckInput => ({
  mode: 'out',
  entered: 2,
  unitSize: 1,
  unitIsBase: true,
  onHand: 10,
  reserved: 0,
  reason: reasonOf('DAMAGED'),
  note: '',
  unitCost: null,
  trackedWithoutLot: false,
  refusesNegative: true,
  name: 'Cooking oil',
  ...over,
});
const policy = (over: Partial<AdjustmentPolicy> = {}): AdjustmentPolicy => ({ ...DEFAULT_POLICY, ...over });

describe('units and change', () => {
  it('turns drums and jerrycans into litres, to the thousandth', () => {
    expect(toBaseQuantity(2.5, 200)).toBe(500);
    expect(toBaseQuantity(3, 20)).toBe(60);
    expect(toBaseQuantity(0.1, 3)).toBe(0.3);
  });
  it('signs the change: more, less, and set to what is really there', () => {
    expect(lineDelta('in', 4, 10)).toBe(4);
    expect(lineDelta('out', 4, 10)).toBe(-4);
    expect(lineDelta('set', 7.5, 10)).toBe(-2.5);
    expect(lineDelta('set', 12, 10)).toBe(2);
  });
  it('values a change at its cost, to the cent', () => {
    expect(changeValue(-3, 12.345)).toBe(-37.04);
  });
});

describe('what stops a line', () => {
  it('lets a plain loss go', () => {
    expect(lineProblems(line(), policy())).toEqual([]);
  });
  it('asks for a quantity, and for a figure when setting', () => {
    expect(lineProblems(line({ entered: 0 }), policy())[0]).toContain('how much');
    expect(lineProblems(line({ mode: 'set', entered: Number.NaN }), policy())[0]).toContain('really there');
    expect(lineProblems(line({ mode: 'set', entered: 0, onHand: 3, reason: reasonOf('RECOUNT') }), policy())).toEqual([]);
  });
  it('says nothing changes when the figure is what is already there', () => {
    expect(lineProblems(line({ mode: 'set', entered: 10, reason: reasonOf('RECOUNT') }), policy())[0]).toContain('nothing changes');
  });
  it('refuses a reason that does not fit the direction, and a stopped one', () => {
    expect(lineProblems(line({ mode: 'in', reason: reasonOf('DAMAGED') }), policy()).join()).toContain('not for more stock');
    expect(lineProblems(line({ reason: reasonOf('FOUND') }), policy()).join()).toContain('not for a loss');
    expect(lineProblems(line({ reason: { ...reasonOf('DAMAGED'), isActive: false } }), policy()).join()).toContain('no longer used');
    expect(lineProblems(line({ reason: null }), policy())[0]).toContain('Choose why');
  });
  it('asks for a note where the reason or the company wants one', () => {
    expect(lineProblems(line({ reason: reasonOf('LOST') }), policy()).join()).toContain('needs a note');
    expect(lineProblems(line({ reason: reasonOf('LOST'), note: 'Spilled at the gate' }), policy())).toEqual([]);
    expect(lineProblems(line(), policy({ requireNote: true })).join()).toContain('needs a note');
  });
  it('refuses a loss bigger than what is there, or below what is promised, unless the company allows it', () => {
    expect(lineProblems(line({ entered: 11 }), policy()).join()).toContain('cannot be taken out');
    expect(lineProblems(line({ entered: 11, refusesNegative: false }), policy())).toEqual([]);
    expect(lineProblems(line({ entered: 8, reserved: 5 }), policy()).join()).toContain('promised to customers');
    expect(lineProblems(line({ entered: 8, reserved: 5 }), policy({ allowBelowReserved: true }))).toEqual([]);
  });
  it('asks for the cost of a gain when the company wants it typed, and for a batch on a batch item', () => {
    const gain = line({ mode: 'in', reason: reasonOf('FOUND') });
    expect(lineProblems(gain, policy({ gainCostRule: 'entered' })).join()).toContain('cost');
    expect(lineProblems({ ...gain, unitCost: 12 }, policy({ gainCostRule: 'entered' }))).toEqual([]);
    expect(lineProblems({ ...gain, unitCost: -1 }, policy()).join()).toContain('negative');
    expect(lineProblems({ ...gain, trackedWithoutLot: true }, policy()).join()).toContain('batch');
  });
  it('follows the switches for set-to and for other units', () => {
    expect(lineProblems(line({ mode: 'set', entered: 5, reason: reasonOf('RECOUNT') }), policy({ allowSetMode: false })).join()).toContain('turned off');
    expect(lineProblems(line({ unitIsBase: false, unitSize: 20 }), policy({ otherUnits: false })).join()).toContain('own unit');
  });
});

describe('who must agree', () => {
  const l = (delta: number, value: number, over: Partial<{ onHand: number; reason: AdjustmentReason | null }> = {}) => ({ delta, value, onHand: 100, reason: reasonOf('DAMAGED'), ...over });
  it('needs no one by default', () => {
    expect(approvalVerdict([l(-5, -500)], policy()).needed).toBe(false);
  });
  it('asks for everything when the company says so', () => {
    expect(approvalVerdict([l(-1, -1)], policy({ alwaysApprove: true })).why[0]).toContain('every adjustment');
  });
  it('asks when the loss or the gain is worth more than the limit, never when the limit is 0', () => {
    expect(approvalVerdict([l(-5, -500)], policy({ approvalLossValue: 400 })).needed).toBe(true);
    expect(approvalVerdict([l(-5, -500)], policy({ approvalLossValue: 500 })).needed).toBe(false);
    expect(approvalVerdict([l(5, 500, { reason: reasonOf('FOUND') })], policy({ approvalGainValue: 100 })).why[0]).toContain('added');
    expect(approvalVerdict([l(5, 500, { reason: reasonOf('FOUND') })], policy({ approvalGainValue: 0 })).needed).toBe(false);
  });
  it('asks for a reason that always needs a second person, naming it once', () => {
    const v = approvalVerdict([l(-1, -1, { reason: reasonOf('THEFT') }), l(-1, -1, { reason: reasonOf('THEFT') })], policy());
    expect(v.why).toEqual(['Theft always needs a second person.']);
  });
  it('leaves a loss inside its reason’s allowance out of the value that is compared with the limit', () => {
    const evaporation: AdjustmentReason = { ...reasonOf('EVAPORATION'), allowancePercent: 1 };
    const small = { delta: -1, value: -900, onHand: 100, reason: evaporation };
    const big = { delta: -2, value: -1800, onHand: 100, reason: evaporation };
    expect(withinAllowance(small)).toBe(true);
    expect(withinAllowance(big)).toBe(false);
    expect(approvalVerdict([small], policy({ approvalLossValue: 100 })).needed).toBe(false);
    expect(approvalVerdict([big], policy({ approvalLossValue: 100 })).needed).toBe(true);
    expect(withinAllowance({ ...small, reason: reasonOf('DAMAGED') })).toBe(false);
    expect(withinAllowance({ ...small, onHand: 0 })).toBe(false);
  });
});

describe('pasted rows', () => {
  it('reads a code, a quantity and a reason, with - for less and = for what is really there', () => {
    const { rows, problems } = parsePasted('SKU1, 5, found\nSKU2\t-3\tdamaged\nSKU3, 7\nBAD\n\nSKU4;=12.5;recount\nSKU5, abc');
    expect(rows.map((r) => [r.code, r.mode, r.quantity, r.reasonCode])).toEqual([
      ['SKU1', 'in', 5, 'FOUND'],
      ['SKU2', 'out', 3, 'DAMAGED'],
      ['SKU3', 'in', 7, ''],
      ['SKU4', 'set', 12.5, 'RECOUNT'],
    ]);
    expect(problems).toHaveLength(2);
  });
});

describe('reason codes', () => {
  it('are capitals, digits and underscores', () => {
    expect(reasonCodeProblem('TANK_DIP')).toBeNull();
    expect(reasonCodeProblem('tank dip')).not.toBeNull();
    expect(reasonCodeProblem('A')).not.toBeNull();
  });
  it('start with a list that has no duplicate and covers losses, gains and either', () => {
    const codes = STARTER_REASONS.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(STARTER_REASONS.map((r) => r.direction))).toEqual(new Set(['gain', 'loss', 'either']));
    expect(STARTER_REASONS.every((r) => reasonCodeProblem(r.code) === null)).toBe(true);
  });
});
