import { describe, expect, it } from 'vitest';
import {
  BIN_ROLES,
  BIN_ROLE_DEFAULTS,
  MAX_WIZARD_BINS,
  checkBinSettings,
  checkBinSetup,
  checkBinType,
  checkSegment,
  composeCode,
  parsePattern,
  planLayout,
} from './bins';

const values = (text: string): string[] => {
  const r = parsePattern(text);
  if (!r.ok) throw new Error(r.error);
  return r.values;
};
const refused = (text: string): string => {
  const r = parsePattern(text);
  if (r.ok) throw new Error('expected a refusal');
  return r.error;
};

describe('parsePattern', () => {
  it('reads a lettered range', () => {
    expect(values('A to D')).toEqual(['A', 'B', 'C', 'D']);
    expect(values('a-c')).toEqual(['a', 'b', 'c']);
  });

  it('keeps leading zeros of a numbered range', () => {
    expect(values('01 to 12')).toHaveLength(12);
    expect(values('01 to 12')[0]).toBe('01');
    expect(values('01 to 12')[11]).toBe('12');
    expect(values('08-10')).toEqual(['08', '09', '10']);
    expect(values('1 to 3')).toEqual(['1', '2', '3']);
  });

  it('reads a list and a single word', () => {
    expect(values('Cold, Dry')).toEqual(['Cold', 'Dry']);
    expect(values('DRY')).toEqual(['DRY']);
  });

  it('refuses ranges that count down or mix cases', () => {
    expect(refused('12 to 01')).toContain('counts down');
    expect(refused('D to A')).toContain('counts down');
    expect(refused('A to d')).toContain('capital');
  });

  it('refuses codes with other characters, duplicates, empty input and the system code', () => {
    expect(refused('A/B, C')).toContain('cannot be part');
    expect(refused('A, a')).toContain('twice');
    expect(refused('  ')).toContain('Fill in');
    expect(refused('unassigned')).toContain('cannot be part');
    expect(refused('1 to 5000')).toContain('at most');
  });
});

describe('planLayout', () => {
  const plan = (patterns: string[][], opts: { snake?: boolean } = {}) => {
    const r = planLayout(patterns, '-', opts);
    if (!r.ok) throw new Error(r.error);
    return r.plan;
  };

  it('makes containers before the bins inside them, with composed codes', () => {
    const p = plan([
      ['A', 'B'],
      ['01', '02'],
    ]);
    expect(p.leafCount).toBe(4);
    expect(p.nodes.map((n) => n.fullCode)).toEqual(['A', 'A-01', 'A-02', 'B', 'B-01', 'B-02']);
    expect(p.nodes.filter((n) => n.isLeaf).map((n) => n.pickSequence)).toEqual([1, 2, 3, 4]);
    expect(p.nodes.find((n) => n.fullCode === 'A')?.pickSequence).toBeNull();
    expect(p.nodes.find((n) => n.fullCode === 'B-02')?.path).toBe('B/02');
  });

  it('makes a one-level layout of bins only', () => {
    const p = plan([['S1', 'S2', 'S3']]);
    expect(p.nodes.every((n) => n.isLeaf && n.level === 1)).toBe(true);
  });

  it('walks every second aisle in reverse when asked to snake', () => {
    const p = plan([['DRY'], ['01', '02'], ['A', 'B']], { snake: true });
    const walk = p.nodes.filter((n) => n.isLeaf).map((n) => n.fullCode);
    expect(walk).toEqual(['DRY-01-A', 'DRY-01-B', 'DRY-02-B', 'DRY-02-A']);
  });

  it('uses the separator it is given', () => {
    const r = planLayout([['A'], ['1']], '.');
    expect(r.ok && r.plan.nodes.map((n) => n.fullCode)).toEqual(['A', 'A.1']);
    expect(composeCode(['A', '03', '2'], '/')).toBe('A/03/2');
  });

  it('numbers new bins after existing ones', () => {
    const r = planLayout([['A', 'B']], '-', { firstSequence: 41 });
    expect(r.ok && r.plan.nodes.map((n) => n.pickSequence)).toEqual([41, 42]);
  });

  it('refuses a layout of more bins than one run makes', () => {
    const r = planLayout([values('A to Z'), values('1 to 99'), values('A to Z')], '-');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.error).toContain(String(MAX_WIZARD_BINS));
  });
});

describe('checkBinSetup', () => {
  it('accepts the company’s own level names and defaults the rest', () => {
    const r = checkBinSetup({ levels: ['Zone', 'Aisle', 'Rack', 'Shelf', 'Position'] });
    expect(r.ok && r.setup).toEqual({
      levels: ['Zone', 'Aisle', 'Rack', 'Shelf', 'Position'],
      separator: '-',
      unavailableHandling: 'column',
      picking: 'system',
    });
  });

  it('lets the company choose how unavailable stock is kept and who picks the bin', () => {
    const r = checkBinSetup({
      levels: ['Room', 'Shelf'],
      separator: '.',
      unavailableHandling: 'locations',
      picking: 'manual',
    });
    expect(r.ok && r.setup).toMatchObject({
      separator: '.',
      unavailableHandling: 'locations',
      picking: 'manual',
    });
  });

  it('refuses no levels, six levels, repeated names and unknown choices', () => {
    expect(checkBinSetup({ levels: [] }).ok).toBe(false);
    expect(checkBinSetup({ levels: ['a', 'b', 'c', 'd', 'e', 'f'] }).ok).toBe(false);
    expect(checkBinSetup({ levels: ['Aisle', 'aisle'] }).ok).toBe(false);
    expect(checkBinSetup({ levels: ['Aisle', ' '] }).ok).toBe(false);
    expect(checkBinSetup({ levels: ['A'], separator: '_' }).ok).toBe(false);
    expect(checkBinSetup({ levels: ['A'], unavailableHandling: 'both' }).ok).toBe(false);
    expect(checkBinSetup({ levels: ['A'], picking: 'random' }).ok).toBe(false);
  });
});

describe('checkBinSettings', () => {
  it('defaults to an ambient bin with no limits', () => {
    const r = checkBinSettings({});
    expect(r.ok && r.settings).toEqual({
      storageClass: 'ambient',
      mixing: null,
      ranking: 50,
      pickSequence: null,
      capacityUnits: null,
      capacityWeightKg: null,
      capacityVolumeM3: null,
      capacityPositions: null,
    });
  });

  it('keeps capacities and refuses nonsense', () => {
    const ok = checkBinSettings({
      storageClass: 'chilled',
      ranking: '80',
      capacityWeightKg: '250.5',
      capacityPositions: 4,
    });
    expect(ok.ok && ok.settings).toMatchObject({
      storageClass: 'chilled',
      ranking: 80,
      capacityWeightKg: 250.5,
      capacityPositions: 4,
    });
    expect(checkBinSettings({ storageClass: 'wet' }).ok).toBe(false);
    expect(checkBinSettings({ ranking: 0 }).ok).toBe(false);
    expect(checkBinSettings({ ranking: 101 }).ok).toBe(false);
    expect(checkBinSettings({ capacityUnits: -1 }).ok).toBe(false);
    expect(checkBinSettings({ capacityUnits: 'lots' }).ok).toBe(false);
    expect(checkBinSettings({ capacityPositions: 2.5 }).ok).toBe(false);
    expect(checkBinSettings({ mixing: 'anything' }).ok).toBe(false);
  });
});

describe('checkSegment and checkBinType', () => {
  it('checks one code part', () => {
    expect(checkSegment(' 03 ')).toEqual({ ok: true, segment: '03' });
    expect(checkSegment('A-3').ok).toBe(false);
    expect(checkSegment('UNASSIGNED').ok).toBe(false);
    expect(checkSegment('').ok).toBe(false);
  });

  it('follows the role for anything not given', () => {
    const r = checkBinType({ code: 'cold_store', name: 'Cold store', role: 'storage' });
    expect(r.ok && r.type).toMatchObject({
      code: 'COLD_STORE',
      countsAsAvailable: true,
      allowsPutaway: true,
      defaultMixing: 'any',
    });
    const q = checkBinType({ code: 'HOLD', name: 'Hold', role: 'quarantine', allowsPick: true });
    expect(q.ok && q.type).toMatchObject({ countsAsAvailable: false, allowsPick: true });
  });

  it('refuses a bad code, name, role or flag', () => {
    expect(checkBinType({ code: 'a b', name: 'x', role: 'storage' }).ok).toBe(false);
    expect(checkBinType({ code: 'A', name: '', role: 'storage' }).ok).toBe(false);
    expect(checkBinType({ code: 'A', name: 'x', role: 'pallet' }).ok).toBe(false);
    expect(checkBinType({ code: 'A', name: 'x', role: 'storage', allowsPick: 'yes' }).ok).toBe(
      false,
    );
  });

  it('seeds ten types and never makes stock in quarantine, damaged, returns, receiving or dispatch sellable', () => {
    expect(BIN_ROLES).toHaveLength(10);
    for (const role of ['quarantine', 'damaged', 'returns', 'receiving', 'dispatch'] as const)
      expect(BIN_ROLE_DEFAULTS[role].countsAsAvailable).toBe(false);
    for (const role of ['storage', 'pick_face', 'bulk', 'floor_stack'] as const)
      expect(BIN_ROLE_DEFAULTS[role].countsAsAvailable).toBe(true);
    expect(new Set(BIN_ROLES.map((r) => BIN_ROLE_DEFAULTS[r].code)).size).toBe(10);
  });
});
