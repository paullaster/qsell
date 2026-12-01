import { describe, expect, it } from 'vitest';
import {
  countStates,
  fullness,
  groupForMap,
  mapState,
  tileName,
  type MapBinInput,
} from './bins-map';

const bin = (over: Partial<MapBinInput> = {}): MapBinInput => ({
  id: 'x',
  fullCode: 'A-01-1',
  path: 'A/01/1',
  isActive: true,
  blockInbound: false,
  blockOutbound: false,
  blockCount: false,
  capacityWeightKg: null,
  capacityVolumeM3: null,
  capacityPositions: null,
  usedWeightKg: 0,
  usedVolumeM3: 0,
  usedPositions: 0,
  ...over,
});

describe('mapState', () => {
  it('is empty when nothing is in it', () => {
    expect(mapState(bin())).toBe('empty');
    expect(mapState(bin({ capacityPositions: 4 }))).toBe('empty');
  });

  it('is in use when something is in it and it has room or no limit', () => {
    expect(mapState(bin({ usedPositions: 1 }))).toBe('partly');
    expect(mapState(bin({ capacityPositions: 4, usedPositions: 3 }))).toBe('partly');
  });

  it('is full at a limit, by whichever limit is reached first, and never full with no limit', () => {
    expect(mapState(bin({ capacityPositions: 4, usedPositions: 4 }))).toBe('full');
    expect(
      mapState(
        bin({ capacityWeightKg: 100, usedWeightKg: 100, capacityPositions: 10, usedPositions: 1 }),
      ),
    ).toBe('full');
    expect(mapState(bin({ usedWeightKg: 5000 }))).toBe('partly');
  });

  it('puts retired before blocked before how much is in it', () => {
    expect(mapState(bin({ isActive: false, blockInbound: true, usedPositions: 2 }))).toBe(
      'retired',
    );
    expect(mapState(bin({ blockCount: true, usedPositions: 2 }))).toBe('blocked');
    expect(mapState(bin({ blockOutbound: true }))).toBe('blocked');
  });
});

describe('fullness', () => {
  it('is the closest limit, or null with none', () => {
    expect(fullness(bin())).toBeNull();
    expect(
      fullness(
        bin({ capacityWeightKg: 200, usedWeightKg: 50, capacityPositions: 4, usedPositions: 3 }),
      ),
    ).toBe(0.75);
  });
});

describe('groupForMap and tileName', () => {
  it('groups by the container above, in the order given', () => {
    const list = [
      bin({ id: '1', path: 'A/01/1' }),
      bin({ id: '2', path: 'A/01/2' }),
      bin({ id: '3', path: 'A/02/1' }),
      bin({ id: '4', path: 'S1' }),
    ];
    const groups = groupForMap(list);
    expect(groups.map((g) => [g.parent, g.bins.map((b) => b.id)])).toEqual([
      ['A/01', ['1', '2']],
      ['A/02', ['3']],
      ['', ['4']],
    ]);
    expect(list.map((b) => tileName(b))).toEqual(['1', '2', '1', 'S1']);
  });
});

describe('countStates', () => {
  it('counts each state', () => {
    expect(
      countStates([
        bin(),
        bin(),
        bin({ isActive: false }),
        bin({ blockInbound: true }),
        bin({ usedPositions: 1 }),
      ]),
    ).toEqual({ empty: 2, partly: 1, full: 0, blocked: 1, retired: 1 });
  });
});
